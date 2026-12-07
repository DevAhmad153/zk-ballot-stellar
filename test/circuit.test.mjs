// Constraint-level tests for circuits/main.circom, run against the witness
// calculator that `ctg zk build main` compiled into .artifacts/zk/main/main_js/.
// A witness that violates any constraint cannot be computed, so no proof exists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ZK_DIR, buildBallotInput } from "../scripts/lib/ballot.mjs";
import { commitment, nullifier, R } from "../scripts/lib/poseidon.mjs";

const require = createRequire(import.meta.url);
const jsDir = path.join(ZK_DIR, "main_js");
const built = existsSync(path.join(jsDir, "main.wasm"));
const skip = built ? false : "run `npm run zk:build` first";

// circom emits witness_calculator.js as CommonJS, but this package is
// "type": "module", so evaluate it explicitly as a CommonJS module.
function loadWitnessBuilder() {
  const module = { exports: {} };
  new Function("module", "exports", "require", readFileSync(path.join(jsDir, "witness_calculator.js"), "utf8"))(
    module,
    module.exports,
    require,
  );
  return module.exports;
}

async function witness(input) {
  const builder = loadWitnessBuilder();
  const wc = await builder(readFileSync(path.join(jsDir, "main.wasm")));
  return wc.calculateWitness(input, true);
}

const secrets = [11n, 22n, 33n, 44n];
const members = secrets.map(commitment);
const honest = () => buildBallotInput({ secret: secrets[2], members, pollId: 42, choice: 3 }).input;

test("honest ballot produces a witness with the expected nullifier", { skip }, async () => {
  const w = await witness(honest());
  // witness[0] is the constant 1; public output `nullifier` comes first.
  assert.equal(w[1], nullifier(secrets[2], 42));
});

test("wrong secret is not a member", { skip }, async () => {
  await assert.rejects(witness({ ...honest(), secret: "12345" }));
});

test("wrong root is refused", { skip }, async () => {
  const input = honest();
  await assert.rejects(witness({ ...input, root: (BigInt(input.root) + 1n).toString() }));
});

test("tampered Merkle sibling is refused", { skip }, async () => {
  const input = honest();
  const pathElements = [...input.pathElements];
  pathElements[3] = "7";
  await assert.rejects(witness({ ...input, pathElements }));
});

test("path bits must be 0 or 1", { skip }, async () => {
  const input = honest();
  const pathIndices = [...input.pathIndices];
  pathIndices[0] = "2";
  await assert.rejects(witness({ ...input, pathIndices }));
});

test("choice must fit in 2 bits", { skip }, async () => {
  await assert.rejects(witness({ ...honest(), choice: "4" }));
  await assert.rejects(witness({ ...honest(), choice: (R - 1n).toString() }));
});
