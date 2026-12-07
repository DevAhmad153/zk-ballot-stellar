#!/usr/bin/env node
// End-to-end testnet demo (and on-chain test): registers voters, opens a poll,
// casts anonymous ballots, and shows that invalid proofs are rejected by the
// deployed verifier. Exits non-zero if any expectation fails.
//
//   npm run demo                 # uses identities zk-ballot-admin / zk-ballot-relayer
//   ADMIN=me RELAYER=other npm run demo
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { R } from "./lib/poseidon.mjs";
import { rootOf } from "./lib/merkle.mjs";
import { buildBallotInput, loadOrCreateVoter, STATE_DIR } from "./lib/ballot.mjs";
import { proofBytes, proveWithCaatinga } from "./lib/proof.mjs";
import {
  contractId,
  ctg,
  invoke,
  lastValue,
  NETWORK,
  read,
  submitFailingVote,
  txHash,
} from "./lib/chain.mjs";

const ADMIN = process.env.ADMIN ?? "zk-ballot-admin";
const RELAYER = process.env.RELAYER ?? "zk-ballot-relayer";
const EXPLORER = `https://stellar.expert/explorer/${NETWORK}`;

const c = { dim: "\x1b[2m", green: "\x1b[32m", red: "\x1b[31m", bold: "\x1b[1m", cyan: "\x1b[36m", off: "\x1b[0m" };
let failures = 0;
const step = (t) => console.log(`\n${c.bold}${c.cyan}▶ ${t}${c.off}`);
const info = (t) => console.log(`  ${c.dim}${t}${c.off}`);
const pass = (t) => console.log(`  ${c.green}✔ ${t}${c.off}`);
const fail = (t) => {
  failures++;
  console.log(`  ${c.red}✖ ${t}${c.off}`);
};
const short = (v) => {
  const s = String(v);
  return s.length > 20 ? `${s.slice(0, 8)}…${s.slice(-8)}` : s;
};

function expectOk(label, res) {
  if (res.ok) {
    const h = txHash(res.output);
    pass(`${label}${h ? `  ${c.dim}${EXPLORER}/tx/${h}${c.off}` : ""}`);
  } else {
    fail(`${label} failed:\n${res.output}`);
  }
  return res;
}

function expectRejected(label, res, expected) {
  if (res.ok) return fail(`${label}: ACCEPTED, expected rejection (${expected})`);
  if (res.contractError === expected) return pass(`${label}: rejected on-chain with ${expected}`);
  fail(`${label}: rejected with ${res.contractError ?? "unknown error"}, expected ${expected}\n${res.output}`);
}

function ballotArgs(pollId, publicSignals, proof, overrides = {}) {
  const p = proofBytes(proof);
  return {
    poll_id: pollId,
    nullifier: publicSignals[0],
    choice: Number(publicSignals[3]),
    proof: { a: p.a.toString("hex"), b: p.b.toString("hex"), c: p.c.toString("hex") },
    ...overrides,
  };
}

const castVote = (args) => invoke("cast_vote", args, RELAYER);

// ----------------------------------------------------------------------------

const id = contractId();
console.log(`${c.bold}zk-ballot demo${c.off} on ${NETWORK}  verifier ${id}`);
console.log(`${c.dim}${EXPLORER}/contract/${id}${c.off}`);

step("1. Voter identities (secrets stay in .ballot/, only commitments go on-chain)");
const voters = ["alice", "bob", "carol"].map(loadOrCreateVoter);
const mallory = loadOrCreateVoter("mallory"); // never registered
for (const v of [...voters, mallory]) info(`${v.name.padEnd(8)} commitment ${short(v.commitment)}`);

step("2. Admin registers eligible voters in the on-chain Poseidon Merkle tree");
mkdirSync(STATE_DIR, { recursive: true });
const membersFile = path.join(STATE_DIR, `members-${id}.json`);
const members = existsSync(membersFile) ? JSON.parse(readFileSync(membersFile, "utf8")).map(BigInt) : [];
for (const v of voters) {
  if (members.includes(v.commitment)) {
    info(`${v.name} already registered`);
    continue;
  }
  const res = expectOk(`add_member(${v.name})`, invoke("add_member", { commitment: v.commitment.toString() }, ADMIN));
  if (!res.ok) process.exit(1);
  members.push(v.commitment);
  writeFileSync(membersFile, JSON.stringify(members.map(String), null, 2));
}
const onChainRoot = lastValue(read("members_root", {}, RELAYER).output);
const localRoot = rootOf(members);
if (String(onChainRoot) === String(localRoot)) pass(`on-chain root == local Poseidon root (${short(localRoot)})`);
else fail(`root mismatch: chain ${onChainRoot} vs local ${localRoot}`);

step("3. Admin opens a poll (3 options); the contract snapshots the voter root");
const pollId = Math.floor(Date.now() / 1000) % 2 ** 31;
expectOk(`create_poll(${pollId}, 3)`, invoke("create_poll", { poll_id: pollId, num_options: 3 }, ADMIN));

step("4. Alice proves eligibility off-chain (Groth16 prover)");
const alice = voters[0];
const aliceBallot = buildBallotInput({ secret: alice.secret, members, pollId, choice: 1 });
const t0 = Date.now();
const aliceProof = proveWithCaatinga(aliceBallot.input, { quiet: true });
pass(`proof generated in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
info(`public signals: nullifier=${short(aliceProof.publicSignals[0])} root=${short(aliceProof.publicSignals[1])} poll=${pollId} choice=1`);
info("private: secret, Merkle path (which leaf she is) — never leave this machine");
const aliceArgs = ballotArgs(pollId, aliceProof.publicSignals, aliceProof.proof);

step("5. Invalid proofs are rejected by the verifier on testnet");
{
  // a) Changing the vote after proving: the choice is a public input of the proof.
  expectRejected("alice's proof with choice changed 1 → 2", castVote({ ...aliceArgs, choice: 2 }), "InvalidProof");

  // b) Corrupted proof: A and C swapped.
  const swapped = { ...aliceArgs, proof: { ...aliceArgs.proof, a: aliceArgs.proof.c, c: aliceArgs.proof.a } };
  expectRejected("tampered proof (points swapped)", castVote(swapped), "InvalidProof");

  // c) Mallory is not registered. She builds a tree that includes herself and
  //    proves membership of *that* root; the contract checks the poll's root.
  const fakeMembers = [...members, mallory.commitment];
  const mBallot = buildBallotInput({ secret: mallory.secret, members: fakeMembers, pollId, choice: 0 });
  const mProof = proveWithCaatinga(mBallot.input, { quiet: true });
  info(`mallory's proof is valid for her fake root ${short(mProof.publicSignals[1])}`);
  expectRejected("unregistered voter (fake Merkle root)", castVote(ballotArgs(pollId, mProof.publicSignals, mProof.proof)), "InvalidProof");

  // d) Same tampered ballot as (a), but forced past preflight so the failure is
  //    recorded on the ledger with a transaction hash.
  const forced = await submitFailingVote({ source: RELAYER, goodArgs: aliceArgs, badArgs: { ...aliceArgs, choice: 2 } });
  if (forced.status === "FAILED")
    pass(`same tampered ballot forced onto the ledger: FAILED in ledger ${forced.ledger} (${forced.resultCode})  ${c.dim}${EXPLORER}/tx/${forced.hash}${c.off}`);
  else fail(`forced submission ended with status ${forced.status} (${forced.hash})`);
}

step("6. Valid ballot is accepted");
expectOk("cast_vote(alice, choice 1) via relayer", castVote(aliceArgs));

step("7. Double voting and field aliasing are rejected");
expectRejected("alice votes again (same nullifier)", castVote(aliceArgs), "NullifierAlreadyUsed");
expectRejected(
  "alice's nullifier + r (same field element)",
  castVote({ ...aliceArgs, nullifier: (BigInt(aliceArgs.nullifier) + R).toString() }),
  "NotAFieldElement",
);

step("8. Bob and Carol vote");
for (const [voter, choice] of [
  [voters[1], 2],
  [voters[2], 1],
]) {
  const b = buildBallotInput({ secret: voter.secret, members, pollId, choice });
  const p = proveWithCaatinga(b.input, { quiet: true });
  expectOk(`cast_vote(${voter.name}, choice ${choice})`, castVote(ballotArgs(pollId, p.publicSignals, p.proof)));
}

step("9. Generic Soroban verifier call on the last proof (`verify_proof_embedded`)");
const zk = ctg(["zk", "invoke", "main", "--embed-vk", "--network", NETWORK, "--source", RELAYER]);
if (zk.ok) pass("verify_proof_embedded returned true");
else fail(`ctg zk invoke failed:\n${zk.output}`);

step("10. Tally");
const tally = lastValue(read("tally", { poll_id: pollId }, RELAYER).output);
info(`poll ${pollId}: ${JSON.stringify(tally)}`);
if (JSON.stringify(tally) === JSON.stringify([0, 2, 1])) pass("tally is [0, 2, 1]: 3 accepted ballots, every invalid one rejected");
else fail(`unexpected tally ${JSON.stringify(tally)}`);

console.log(failures ? `\n${c.red}${failures} expectation(s) failed${c.off}` : `\n${c.green}${c.bold}All on-chain expectations met.${c.off}`);
process.exit(failures ? 1 : 0);
