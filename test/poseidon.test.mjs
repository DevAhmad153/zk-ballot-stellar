import { test } from "node:test";
import assert from "node:assert/strict";
import { PARAMS, permute, R, commitment, nullifier, node } from "../scripts/lib/poseidon.mjs";
import { DEPTH, ZEROS, rootOf, pathOf } from "../scripts/lib/merkle.mjs";

test("Poseidon matches the hadeshash BLS12-381 known-answer vector", () => {
  const out = permute(PARAMS.knownAnswer.input.map(BigInt));
  assert.deepEqual(out.map(String), PARAMS.knownAnswer.output);
});

test("permute rejects values outside the field", () => {
  assert.throws(() => permute([R, 0n, 0n]), /not a field element/);
});

test("domain tags separate commitment and nullifier", () => {
  assert.notEqual(commitment(7n), nullifier(7n, 0n));
  assert.notEqual(nullifier(7n, 1n), nullifier(7n, 2n));
});

test("empty tree root is the zero chain", () => {
  assert.equal(rootOf([]), ZEROS[DEPTH]);
});

test("authentication paths recompute the root", () => {
  const leaves = [11n, 22n, 33n, 44n, 55n].map(commitment);
  const root = rootOf(leaves);
  for (let i = 0; i < leaves.length; i++) {
    const { pathElements, pathIndices, root: r } = pathOf(leaves, i);
    assert.equal(r, root);
    let cur = leaves[i];
    for (let h = 0; h < DEPTH; h++) {
      cur = pathIndices[h] ? node(pathElements[h], cur) : node(cur, pathElements[h]);
    }
    assert.equal(cur, root);
  }
});
