// The entrypoint make.fun runs (`node main.ts`). Node.js strips the types of a
// .ts file with its WASM stripper before running it, and that costs real time
// per source byte, so the program itself lives in main.cjs - CommonJS, which
// Node loads without starting the ESM loader - and this file only loads it.
// require() is what a .ts file gets here (no package.json names a module type);
// the dynamic import is the fallback if one ever runs this file as a module.
if (typeof require === 'function') require('./main.cjs');
else import('./main.cjs');
