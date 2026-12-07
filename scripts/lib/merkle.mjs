// Fixed-depth, append-only Poseidon Merkle tree. The contract keeps the same
// tree on-chain (only its frontier), so a root computed here must equal
// `members_root()` read from the deployed verifier.
import { node } from "./poseidon.mjs";

export const DEPTH = 10; // 1024 members; must match circuits/main.circom and the contract.

/** zeros[i] = root of an empty subtree of height i (empty leaf = 0). */
export const ZEROS = (() => {
  const z = [0n];
  for (let i = 0; i < DEPTH; i++) z.push(node(z[i], z[i]));
  return z;
})();

export function rootOf(leaves) {
  if (leaves.length > 2 ** DEPTH) throw new Error("tree is full");
  let level = leaves.map(BigInt);
  for (let h = 0; h < DEPTH; h++) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(node(level[i], i + 1 < level.length ? level[i + 1] : ZEROS[h]));
    }
    level = next.length ? next : [ZEROS[h + 1]];
  }
  return level[0] ?? ZEROS[DEPTH];
}

/** Authentication path for leaves[index]: siblings bottom-up and the side bits. */
export function pathOf(leaves, index) {
  if (index < 0 || index >= leaves.length) throw new Error(`leaf ${index} not in tree`);
  const pathElements = [];
  const pathIndices = [];
  let level = leaves.map(BigInt);
  let idx = index;
  for (let h = 0; h < DEPTH; h++) {
    const sibling = idx ^ 1;
    pathElements.push(sibling < level.length ? level[sibling] : ZEROS[h]);
    pathIndices.push(idx & 1);
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(node(level[i], i + 1 < level.length ? level[i + 1] : ZEROS[h]));
    }
    level = next;
    idx >>= 1;
  }
  return { pathElements, pathIndices, root: level[0] };
}
