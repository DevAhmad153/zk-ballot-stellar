// Helpers around `ctg zk prove` and Caatinga's BLS12-381 proof serializer.
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { serializeProof } from "@caatinga/zk";
import { CIRCUIT_INPUT, ROOT_DIR, ZK_DIR } from "./ballot.mjs";

/** Writes circuits/input.json and runs `ctg zk prove main` (Caatinga + snarkjs). */
export function proveWithCaatinga(input, { quiet = false } = {}) {
  writeFileSync(CIRCUIT_INPUT, JSON.stringify(input, null, 2) + "\n");
  execSync("npx ctg zk prove main", { cwd: ROOT_DIR, stdio: quiet ? "pipe" : "inherit" });
  return {
    proof: JSON.parse(readFileSync(path.join(ZK_DIR, "proof.json"), "utf8")),
    publicSignals: JSON.parse(readFileSync(path.join(ZK_DIR, "public.json"), "utf8")),
  };
}

const cat = (...parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));

/** snarkjs proof -> the byte layout Soroban's Bls12381G1Affine/G2Affine expect. */
export function proofBytes(snarkjsProof) {
  const s = serializeProof(snarkjsProof);
  return {
    a: cat(s.a.x, s.a.y), // 96 bytes: x || y, big-endian
    b: cat(s.b.x[0], s.b.x[1], s.b.y[0], s.b.y[1]), // 192 bytes: x.c1 || x.c0 || y.c1 || y.c0
    c: cat(s.c.x, s.c.y),
  };
}
