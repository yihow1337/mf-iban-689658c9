// Bulk IBAN checksum validator - one answer line per input line.
//
// Reads /input/<id>.in (or $MAKEFUN_INPUT_DIR) as raw bytes and writes
// "<CC> VALID" / "<CC> INVALID" / "XX INVALID" lines to /output/<id>.out
// (or $MAKEFUN_OUTPUT_DIR). Loaded by main.ts, the entrypoint.
//
// One pass over the bytes: spaces are skipped as they come, a-z is upper-cased
// with a bit mask, and the mod-97 remainder is carried one character at a time
// through a lookup table, so there is no BigInt, no string per line and no
// division in the hot loop. The scan lives in a function, where every hot value
// is a local rather than a module-level binding.

const { readFileSync, readdirSync, writeFileSync } = require('node:fs');

// Tables, one entry per byte value.
//
// BODY[c] packs what a character of the account part contributes:
// (multiplier << 7) | (value << 1) | counts-toward-the-length. A digit is
// 10 * r + d, a letter (either case) 100 * r + (10..35), and a space is the
// identity 1 * r + 0 that counts for no length, so skipping spaces needs no
// branch of its own. An LF, and any byte that belongs in no IBAN (128 and up
// included), is -1: the scan leaves the line there.
const BODY = new Int16Array(256).fill(-1);
// LET[c]: a letter's value 10..35, else -1 (digits included). DIG[c]: a digit's
// value 0..9, else -1. These two carry the "two leading ASCII letters" and
// "then two digits" rules for the four characters that are moved to the end.
const LET = new Int8Array(256).fill(-1);
const DIG = new Int8Array(256).fill(-1);
for (let d = 0; d < 10; d++) {
  BODY[48 + d] = 1280 + 2 * d + 1;
  DIG[48 + d] = d;
}
for (let l = 0; l < 26; l++) {
  BODY[65 + l] = 12800 + 2 * (10 + l) + 1;
  BODY[97 + l] = 12800 + 2 * (10 + l) + 1;
  LET[65 + l] = 10 + l;
  LET[97 + l] = 10 + l;
}
BODY[32] = 128;

// M97[x] = x % 97 for every index the carry can reach: the remainder stays
// under 97, so the largest is 96 * 100 + 35. Filled by counting, so the table
// costs no division either.
const M97 = new Uint8Array(9700);
for (let x = 0, m = 0; x < 9700; x++) {
  M97[x] = m;
  if (++m === 97) m = 0;
}

/**
 * Answer every line of b[start..len) into out, and return the bytes written.
 * The tables come in as arguments so that they, like everything else the loop
 * touches, are locals of this function.
 */
function run(b, start, len, out, BODY, LET, DIG, M97) {
  let i = start;
  let o = 0;
  while (i < len) {
    let c = b[i++];
    while (c === 32) c = b[i++];
    const v0 = LET[c];
    if (v0 < 0) {
      // No ASCII letter where the first one belongs: an empty line, spaces
      // only, a digit, punctuation or a letter outside A-Z.
      if (c !== 10) while (b[i++] !== 10);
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
    c = b[i++];
    while (c === 32) c = b[i++];
    const v1 = LET[c];
    if (v1 < 0) {
      if (c !== 10) while (b[i++] !== 10);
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

    // Two leading ASCII letters: the answer is "<CC> VALID" or "<CC> INVALID".
    let ok = 0;
    check: {
      c = b[i++];
      while (c === 32) c = b[i++];
      const d2 = DIG[c];
      if (d2 < 0) {
        if (c !== 10) while (b[i++] !== 10);
        break check;
      }
      c = b[i++];
      while (c === 32) c = b[i++];
      const d3 = DIG[c];
      if (d3 < 0) {
        if (c !== 10) while (b[i++] !== 10);
        break check;
      }
      // The account part, left to right: already the front of the rearranged
      // number, so its remainder is carried straight through.
      let r = 0;
      let n = 4;
      for (;;) {
        c = b[i++];
        const e = BODY[c];
        if (e < 0) break;
        r = M97[r * (e >> 7) + ((e >> 1) & 63)];
        n += e & 1;
        if (n > 34) {
          while (b[i++] !== 10);
          break check;
        }
      }
      if (c !== 10) {
        // A byte that belongs in no IBAN.
        while (b[i++] !== 10);
        break check;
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
  return o;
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
// Every line ends with an LF in the tests; the scan relies on it, so make sure
// of the last one, and drop CRs (the tests hold none) if any turn up.
if (len > start && buf.indexOf(13) >= 0) {
  buf = Buffer.from(buf.toString('latin1', start).replace(/\r\n?/g, '\n'), 'latin1');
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

// At most 11 output bytes ("XX INVALID\n") per input line, and every line
// carries at least its own LF, so this is always enough; the pages past what
// is written are never touched.
const out = Buffer.allocUnsafe((len - start) * 11 + 16);
const o = run(
  new Uint8Array(buf.buffer, buf.byteOffset, len),
  start,
  len,
  new Uint8Array(out.buffer, out.byteOffset, out.length),
  BODY,
  LET,
  DIG,
  M97,
);

writeFileSync(outDir + '/' + id + '.out', out.subarray(0, o));
