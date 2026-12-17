// Bulk IBAN checksum validator - one answer line per input line.
//
// Reads /input/<id>.in (or $MAKEFUN_INPUT_DIR) as raw bytes and writes
// "<CC> VALID" / "<CC> INVALID" / "XX INVALID" lines to /output/<id>.out
// (or $MAKEFUN_OUTPUT_DIR).
//
// One pass over the bytes: spaces are skipped as they come, a-z is upper-cased
// with a bit mask, and the mod-97 remainder is carried in a table lookup per
// character, so no BigInt, no string per line and no division in the hot loop.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

// E[byte]: (multiplier << 6) | value. Digits 0-9 -> 640 + d (one decimal
// digit), letters A-Z/a-z -> 6400 + (10..35) (two decimal digits). Anything
// else, byte 128 and up included, is -1: not an IBAN character.
const E = new Int16Array(256).fill(-1);
for (let d = 0; d < 10; d++) E[48 + d] = 640 + d;
for (let l = 0; l < 26; l++) {
  E[65 + l] = 6410 + l;
  E[97 + l] = 6410 + l;
}

// M97[x] = x % 97 for every index the carry can reach (r < 97, so the largest
// index is 96 * 100 + 35). Filled by counting, so the table itself costs no
// division either.
const M97 = new Uint8Array(9700);
for (let x = 0, m = 0; x < 9700; x++) {
  M97[x] = m;
  if (++m === 97) m = 0;
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

let id = '';
const names = readdirSync(inDir);
for (let k = 0; k < names.length; k++) {
  const nm = names[k];
  if (nm.length > 3 && nm.endsWith('.in')) {
    id = nm.slice(0, nm.length - 3);
    break;
  }
}

let buf = readFileSync(inDir + '/' + id + '.in');
let len = buf.length;
let start = 0;
// A leading byte-order mark is not part of the first line.
if (len >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) start = 3;
// Every line ends with an LF in the tests; guarantee it so the scanners below
// never run off the end, and drop CRs (the tests hold none) if any turn up.
if (len > start && buf.indexOf(13) >= 0) {
  const s = buf.toString('latin1', start).replace(/\r\n?/g, '\n');
  buf = Buffer.from(s, 'latin1');
  start = 0;
  len = buf.length;
}
if (len > start && buf[len - 1] !== 10) {
  const b2 = Buffer.allocUnsafe(len + 1);
  buf.copy(b2);
  b2[len] = 10;
  buf = b2;
  len += 1;
}

// At most 11 output bytes ("XX INVALID\n") per input line, and a line costs at
// least its own LF, so this is always enough; the pages past what is written
// are never touched.
const out = Buffer.allocUnsafe((len - start) * 11 + 16);

let i = start;
let o = 0;

while (i < len) {
  let c = buf[i++];
  while (c === 32) c = buf[i++];
  let e = E[c];
  if (e < 6400) {
    // No ASCII letter where the first one belongs (empty line, spaces only, a
    // digit, punctuation or a letter outside A-Z).
    if (c !== 10) while (buf[i++] !== 10);
    out[o] = 88;
    out[o + 1] = 88;
    out[o + 2] = 32;
    out[o + 3] = 73;
    out[o + 4] = 78;
    out[o + 5] = 86;
    out[o + 6] = 65;
    out[o + 7] = 76;
    out[o + 8] = 73;
    out[o + 9] = 68;
    out[o + 10] = 10;
    o += 11;
    continue;
  }
  const u0 = c & 0xdf;
  const v0 = e - 6400;
  c = buf[i++];
  while (c === 32) c = buf[i++];
  e = E[c];
  if (e < 6400) {
    if (c !== 10) while (buf[i++] !== 10);
    out[o] = 88;
    out[o + 1] = 88;
    out[o + 2] = 32;
    out[o + 3] = 73;
    out[o + 4] = 78;
    out[o + 5] = 86;
    out[o + 6] = 65;
    out[o + 7] = 76;
    out[o + 8] = 73;
    out[o + 9] = 68;
    out[o + 10] = 10;
    o += 11;
    continue;
  }
  const u1 = c & 0xdf;
  const v1 = e - 6400;

  // Two ASCII letters lead, so the answer is "<CC> VALID" or "<CC> INVALID".
  let ok = 0;
  check: {
    c = buf[i++];
    while (c === 32) c = buf[i++];
    const d2 = E[c] - 640;
    if (d2 < 0 || d2 > 9) {
      if (c !== 10) while (buf[i++] !== 10);
      break check;
    }
    c = buf[i++];
    while (c === 32) c = buf[i++];
    const d3 = E[c] - 640;
    if (d3 < 0 || d3 > 9) {
      if (c !== 10) while (buf[i++] !== 10);
      break check;
    }
    // The account part, left to right: already the rearranged number's front.
    let r = 0;
    let n = 4;
    for (;;) {
      c = buf[i++];
      if (c === 32) continue;
      if (c === 10) break;
      const ec = E[c];
      if (ec < 0) {
        while (buf[i++] !== 10);
        break check;
      }
      r = M97[r * (ec >> 6) + (ec & 63)];
      if (++n > 34) {
        while (buf[i++] !== 10);
        break check;
      }
    }
    if (n < 15) break check;
    // Then the four characters moved to the end: CC and the check digits.
    r = M97[r * 100 + v0];
    r = M97[r * 100 + v1];
    r = M97[r * 10 + d2];
    if (M97[r * 10 + d3] === 1) ok = 1;
  }

  out[o] = u0;
  out[o + 1] = u1;
  out[o + 2] = 32;
  if (ok === 1) {
    out[o + 3] = 86;
    out[o + 4] = 65;
    out[o + 5] = 76;
    out[o + 6] = 73;
    out[o + 7] = 68;
    out[o + 8] = 10;
    o += 9;
  } else {
    out[o + 3] = 73;
    out[o + 4] = 78;
    out[o + 5] = 86;
    out[o + 6] = 65;
    out[o + 7] = 76;
    out[o + 8] = 73;
    out[o + 9] = 68;
    out[o + 10] = 10;
    o += 11;
  }
}

writeFileSync(outDir + '/' + id + '.out', out.subarray(0, o));
