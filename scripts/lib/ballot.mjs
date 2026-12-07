// Voter identities and circuit inputs for the ballot circuit.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { R, commitment, nullifier } from "./poseidon.mjs";
import { pathOf, rootOf } from "./merkle.mjs";

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** Local, gitignored state: voter secrets never leave this folder. */
export const STATE_DIR = path.join(ROOT_DIR, ".ballot");
export const CIRCUIT_INPUT = path.join(ROOT_DIR, "circuits", "input.json");
export const ZK_DIR = path.join(ROOT_DIR, ".artifacts", "zk", "main");

/** Uniform field element: 64 random bytes reduced mod r (bias < 2^-250). */
export function randomSecret() {
  return BigInt("0x" + randomBytes(64).toString("hex")) % R;
}

const voterFile = (name) => path.join(STATE_DIR, "voters", `${name}.json`);

export function loadOrCreateVoter(name) {
  const file = voterFile(name);
  if (existsSync(file)) return readVoter(name);
  mkdirSync(path.dirname(file), { recursive: true });
  const secret = randomSecret();
  const voter = { name, secret: secret.toString(), commitment: commitment(secret).toString() };
  writeFileSync(file, JSON.stringify(voter, null, 2) + "\n");
  return { name, secret, commitment: BigInt(voter.commitment) };
}

export function readVoter(name) {
  const v = JSON.parse(readFileSync(voterFile(name), "utf8"));
  return { name: v.name, secret: BigInt(v.secret), commitment: BigInt(v.commitment) };
}

/**
 * Builds the private + public inputs for circuits/main.circom.
 * `members` is the ordered list of registered commitments (the voter tree).
 */
export function buildBallotInput({ secret, members, pollId, choice }) {
  const leaf = commitment(secret);
  const index = members.findIndex((m) => BigInt(m) === leaf);
  if (index < 0) throw new Error("this voter's commitment is not in the member list");
  const { pathElements, pathIndices, root } = pathOf(members, index);
  return {
    input: {
      secret: secret.toString(),
      pathElements: pathElements.map(String),
      pathIndices: pathIndices.map(String),
      root: root.toString(),
      pollId: String(pollId),
      choice: String(choice),
    },
    expectedPublic: [nullifier(secret, pollId), root, BigInt(pollId), BigInt(choice)].map(String),
    leafIndex: index,
  };
}

export { rootOf, commitment, nullifier };
