#!/usr/bin/env node
// Extracts the Poseidon x^5 / t=3 parameters for the BLS12-381 scalar field from
// the soroban-env-host test suite (the "hadeshash" reference instance, generated
// with the Grain LFSR from the original Poseidon paper) into params/*.json.
//
// The JSON is committed, so you only need this script to audit where the
// constants came from:
//   node scripts/extract-poseidon-params.mjs <path to soroban-env-host-<ver>/src>
//
// It looks for test/poseidon/poseidon_instance_hadeshash_bls12.rs below that path.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hostSrc = process.argv[2];
if (!hostSrc) {
  console.error("usage: node scripts/extract-poseidon-params.mjs <soroban-env-host/src>");
  process.exit(1);
}
const file = path.join(hostSrc, "test", "poseidon", "poseidon_instance_hadeshash_bls12.rs");
const src = readFileSync(file, "utf8");

function grabMatrix(name) {
  const start = src.indexOf(`pub static ref ${name}:`);
  if (start < 0) throw new Error(`${name} not found in ${file}`);
  const end = src.indexOf("];", start);
  const body = src.slice(start, end);
  const rows = body.split(/vec!\[/).slice(2); // first split is the decl, second the outer vec
  return rows
    .map((row) => [...row.matchAll(/from_hex\("0x([0-9a-f]+)"\)/g)].map((m) => BigInt("0x" + m[1]).toString()))
    .filter((r) => r.length > 0);
}

const mds = grabMatrix("MDS3");
const rc = grabMatrix("RC3");
if (mds.length !== 3 || mds.some((r) => r.length !== 3)) throw new Error("MDS3 is not 3x3");
if (rc.length !== 65 || rc.some((r) => r.length !== 3)) throw new Error(`RC3 is ${rc.length}x?, expected 65x3`);

const out = {
  description:
    "Poseidon permutation, x^5 S-box, t=3, RF=8, RP=57 over the BLS12-381 scalar field (hadeshash reference instance poseidonperm_x5_255_3).",
  source: `${path.basename(path.resolve(hostSrc, ".."))}/src/test/poseidon/poseidon_instance_hadeshash_bls12.rs`,
  field: "BLS12_381",
  modulus: "52435875175126190479447740508185965837690552500527637822603658699938581184513",
  t: 3,
  alpha: 5,
  roundsF: 8,
  roundsP: 57,
  mds,
  roundConstants: rc,
  knownAnswer: {
    input: ["0", "1", "2"],
    output: [
      BigInt("0x28ce19420fc246a05553ad1e8c98f5c9d67166be2c18e9e4cb4b4e317dd2a78a").toString(),
      BigInt("0x51f3e312c95343a896cfd8945ea82ba956c1118ce9b9859b6ea56637b4b1ddc4").toString(),
      BigInt("0x3b2b69139b235626a0bfb56c9527ae66a7bf486ad8c11c14d1da0c69bbe0f79a").toString(),
    ],
  },
};
const dest = path.join(root, "params", "poseidon_bls12381_t3.json");
writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${path.relative(root, dest)} (${rc.length} rounds)`);
