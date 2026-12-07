// Poseidon (x^5, t=3, RF=8, RP=57) over the BLS12-381 scalar field.
//
// This is the same permutation as:
//   * circuits/lib/poseidon_bls12381.circom   (inside the proof)
//   * env.crypto_hazmat().poseidon_permutation  (Soroban host function, on-chain)
// All three read their constants from params/poseidon_bls12381_t3.json.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const paramsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "params",
  "poseidon_bls12381_t3.json",
);
export const PARAMS = JSON.parse(readFileSync(paramsPath, "utf8"));

/** BLS12-381 scalar field modulus r. */
export const R = BigInt(PARAMS.modulus);
const MDS = PARAMS.mds.map((row) => row.map(BigInt));
const RC = PARAMS.roundConstants.map((row) => row.map(BigInt));
const HALF_F = PARAMS.roundsF / 2;

export const mod = (x) => ((x % R) + R) % R;
const pow5 = (x) => {
  const x2 = (x * x) % R;
  return (((x2 * x2) % R) * x) % R;
};

/** Raw permutation on a 3-element state. Inputs must already be field elements. */
export function permute(state) {
  if (state.length !== 3) throw new Error("Poseidon t=3 needs exactly 3 inputs");
  let s = state.map((x) => {
    const v = BigInt(x);
    if (v < 0n || v >= R) throw new Error(`not a field element: ${v}`);
    return v;
  });
  const rounds = PARAMS.roundsF + PARAMS.roundsP;
  for (let r = 0; r < rounds; r++) {
    s = s.map((x, i) => (x + RC[r][i]) % R);
    const full = r < HALF_F || r >= HALF_F + PARAMS.roundsP;
    s = full ? s.map(pow5) : [pow5(s[0]), s[1], s[2]];
    s = MDS.map((row) => row.reduce((acc, m, j) => (acc + m * s[j]) % R, 0n));
  }
  return s;
}

// Domain tags live in the capacity element (state[0]); the two inputs fill the
// rate (state[1], state[2]); the digest is the first rate element (state[1]).
// Distinct tags keep a leaf, an inner node and a nullifier from ever colliding
// across roles even when the inputs are equal.
export const TAG = Object.freeze({ LEAF: 1n, NODE: 2n, NULLIFIER: 3n });

export function hash2(tag, a, b) {
  return permute([tag, BigInt(a), BigInt(b)])[1];
}

/** Public identity commitment registered on-chain: H_leaf(secret, 0). */
export const commitment = (secret) => hash2(TAG.LEAF, secret, 0n);
/** One-per-poll tag revealed with a vote: H_nullifier(secret, pollId). */
export const nullifier = (secret, pollId) => hash2(TAG.NULLIFIER, secret, BigInt(pollId));
/** Merkle inner node. */
export const node = (left, right) => hash2(TAG.NODE, left, right);
