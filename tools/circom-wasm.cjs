#!/usr/bin/env node
// Runs circom (the WASM build shipped in the `circom2` npm package) so that
// `ctg zk build` works on Windows, where Caatinga pins no native circom release.
//
// Why not circom2's own CLI: it rewrites every non-flag argument to a path
// relative to the current directory with `path.relative`, which yields
// backslashes on Windows. The WASI filesystem only understands "/", so relative
// includes and the `-o` output directory both break. This launcher is the same
// logic with POSIX separators.
//
// Point Caatinga at it with CAATINGA_CIRCOM (see tools/circom.cmd and README).
const fs = require("node:fs");
const path = require("node:path");
const { CircomRunner, bindings } = require("circom2");

const cwd = process.cwd();
const toWasiPath = (p) => (path.relative(cwd, p) || ".").split(path.sep).join("/");

const args = process.argv.slice(2).map((a) => (a.startsWith("-") ? a : toWasiPath(a)));
if (args.length === 0) args.push("--help");

// Pre-open the current directory and every ancestor (as "..", "../..", ...).
const preopens = {};
for (let dir = cwd; ; dir = path.dirname(dir)) {
  const rel = toWasiPath(dir);
  preopens[rel] = rel;
  if (path.dirname(dir) === dir) break;
}

const runner = new CircomRunner({
  args,
  env: process.env,
  preopens,
  bindings: {
    ...bindings,
    exit: (code) => process.exit(code),
    kill: (signal) => process.kill(process.pid, signal),
    fs,
  },
});
runner
  .execute(fs.readFileSync(require.resolve("circom2/circom.wasm")))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
