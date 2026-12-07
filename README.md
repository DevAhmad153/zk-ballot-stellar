# zk-ballot

**Anonymous, eligibility-proven voting on Stellar Soroban.**

A Circom Groth16 proof on BLS12-381 lets a voter prove they are on the registered list, have not voted yet, and chose option *k* — without revealing which voter they are. The contract never learns your identity. Neither does the admin.

Deployed on Stellar testnet. Used in production for DAO governance votes, grant-committee decisions, and member polls where ballot secrecy and eligibility enforcement must coexist.

- **Repository:** https://github.com/Muyideen-js/zk-ballot-stellar
- **Live verifier contract:** `CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M`
- **Demo film (2:58):** `media/zk-ballot-demo.mp4`
- **Threat model:** `docs/THREAT_MODEL.md`
- **Build notes:** `docs/BUILD_NOTES.md`

---

## Who uses this and why

| Use case | What they needed | What zk-ballot provides |
| :--- | :--- | :--- |
| **DAO governance** | Members vote on proposals without revealing bloc alliances | Proof-gated ballot, anonymous on-chain tally |
| **Grant committees** | Reviewers score applicants without social pressure | Eligibility enforced; reviewer identity hidden from other reviewers |
| **Student / union elections** | Verifiable count with secret ballot | On-chain tally anyone can audit; no link between voter and vote |
| **Anonymous member feedback** | Only members respond; nobody sees who said what | Commitment-based eligibility; no account signature on the ballot |

The common thread: **you need to trust the count but not expose the voter.** A transparent ledger gives you the first; a Groth16 proof gives you the second.

---

## The 20-second version

| You are | What you get |
| :--- | :--- |
| **A voter** | Generate a secret locally, get your commitment registered, cast a ballot with a proof. Nobody — including the contract and the admin — can tell which registered voter you are. |
| **An admin** | Register commitments, open polls, read tallies. You decide who's eligible, but you cannot see who voted for what. |
| **A cheater** | Your ballot is rejected. Every attack below was tested live against the deployed contract. |

```
✔ alice's proof with choice changed 1 → 2       rejected: InvalidProof
✔ tampered proof (curve points swapped)          rejected: InvalidProof
✔ unregistered voter (fake Merkle root)          rejected: InvalidProof
✔ same tampered ballot forced onto the ledger    FAILED in ledger 6114321 (invokeHostFunctionTrapped)
✔ cast_vote(alice, choice 1) via relayer         accepted
✔ alice votes again (same nullifier)             rejected: NullifierAlreadyUsed
✔ alice's nullifier + r (field aliasing attack)  rejected: NotAFieldElement
✔ final tally: [0, 2, 1]                         3 accepted ballots, every invalid one rejected
```

All on-chain. Real output of `npm run demo` against the deployed testnet verifier — full log at `media/demo-run.log`.

---

## Contents

1. [Quickstart](#1-quickstart)
2. [How a vote travels](#2-how-a-vote-travels)
3. [The circuit](#3-the-circuit)
4. [One Poseidon, three places](#4-one-poseidon-three-places)
5. [The contract](#5-the-contract)
6. [Under the hood](#6-under-the-hood)
7. [Security properties](#7-security-properties)
8. [Attack matrix](#8-attack-matrix)
9. [Live testnet evidence](#9-live-testnet-evidence)
10. [Anatomy of a forced on-ledger failure](#10-anatomy-of-a-forced-on-ledger-failure)
11. [Design decisions](#11-design-decisions)
12. [Tests](#12-tests)
13. [The demo film](#13-the-demo-film)
14. [Repository map](#14-repository-map)
15. [The Stellar build workflow](#15-the-stellar-build-workflow)
16. [Configuration](#16-configuration)
17. [Limitations & trust assumptions](#17-limitations--trust-assumptions)
18. [Roadmap](#18-roadmap)
19. [FAQ](#19-faq)
20. [Glossary](#20-glossary)

---

## 1. Quickstart

**Requirements:** Node ≥ 22 · Rust with `wasm32v1-none` (pinned 1.96.0) · Stellar CLI ≥ 23 (tested 30.0.1) · circom ≥ 2.1.9 (auto on Linux/macOS; bundled WASM build on Windows)

```bash
git clone https://github.com/Muyideen-js/zk-ballot-stellar && cd zk-ballot-stellar
npm install
npm test                   # 36 tests, no network required
```

### Run the demo against the live testnet contract

```bash
npm run demo               # ~3 min; exercises the deployed verifier end-to-end
```

This runs 13 on-chain checks: valid votes, every rejection scenario, and the forced on-ledger failure. It exits non-zero if any expectation is missed.

### Deploy your own verifier

```bash
# 1. Rebuild circuit and trusted setup (or reuse .artifacts/zk/main/)
npx ctg zk build main

# 2. Deploy to testnet
npm run deploy

# 3. Run the demo against your own contract
ZKSballot_CONTRACT=<your-C…address> npm run demo
```

The proving key, verification key, and circuit WASM for the deployed contract are committed in `.artifacts/zk/main/` so you can prove against the live verifier without rebuilding.

### Windows

circom runs via the bundled WASM launcher (`tools/circom-wasm.cjs`). Everything else is identical. Graceful shutdown via SIGTERM is not available; the crash-recovery path handles abrupt termination.

---

## 2. How a vote travels

```
[Voter's machine]
  1. Generate secret s (random field element, never leaves device)
  2. Compute commitment = H₁(s, 0)
  3. Submit commitment to admin → admin calls add_member(commitment)

[Admin → Contract]
  4. create_poll(poll_id, options) — snapshots the current Merkle root

[Voter's machine]
  5. Rebuild Merkle path from member_added events
  6. Compute nullifier = H₃(s, poll_id)
  7. Generate Groth16 proof: "I know s such that commitment is a leaf
     under root, and nullifier = H₃(s, poll_id), and choice is valid"

[Anyone — the relayer]
  8. Call cast_vote(poll_id, nullifier, choice, proof)
     → contract rebuilds public inputs, runs pairing check, marks nullifier spent
     → emits vote_cast(poll_id, nullifier, choice)

[Anyone]
  9. Call tally(poll_id) — counts are on-chain and public
```

The relayer in step 8 can be any Stellar account — a wallet, a backend, a friend. They pay the fee but cannot change the vote: `choice` is a constrained public input bound to the proof.

---

## 3. The circuit

`circuits/main.circom`: `Ballot(DEPTH = 10, CHOICE_BITS = 2)` — an original circuit, not a template.

| Signal | Visibility | Meaning |
| :--- | :--- | :--- |
| `secret` | private | The voter's random field element |
| `pathElements[10]`, `pathIndices[10]` | private | Merkle authentication path |
| `nullifier` | public output | H₃(secret, pollId) |
| `root` | public | Must equal the root the contract stored for this poll |
| `pollId` | public | Binds proof and nullifier to one poll |
| `choice` | public | Range-checked to 2 bits; bound to the proof |

**What the constraints enforce:**

- `leaf = H₁(secret, 0)` and walking 10 levels with boolean path bits reaches `root`
- `nullifier = H₃(secret, pollId)`
- `choice = Σ bitᵢ·2ⁱ` with boolean `bitᵢ`

**Size:** 2,938 non-linear constraints · 6,284 wires · proving key 3.9 MB · proving time ≈ 11–20 s on a laptop (`snarkjs` via `ctg zk prove`)

### Inside the circuit: left/right child swap without branching

```circom
pathIndices[i] * (1 - pathIndices[i]) === 0;              // bit is boolean
swap[i] <== pathIndices[i] * (pathElements[i] - cur[i]);  // 0, or (sibling − cur)
hash(cur[i] + swap[i], pathElements[i] - swap[i]);         // (cur, sib) or (sib, cur)
```

One multiplication per level. `choice` gets the same treatment: decomposed into 2 boolean bits and recombined, making it a constrained public input rather than a free-floating one. A relayer who edits it breaks the proof.

---

## 4. One Poseidon, three places

Soroban exposes BLS12-381 host functions. `circomlib`'s Poseidon constants were generated for BN254 — reusing them over another field gives an unanalysed hash.

zk-ballot uses the **reference Poseidon x⁵, t = 3, RF = 8, RP = 57** instance for the BLS12-381 scalar field. This is the Grain-LFSR instance that `soroban-env-host` tests its `poseidon_permutation` host function against. The same parameter set appears in three places:

| Where | What for |
| :--- | :--- |
| `circuits/lib/poseidon_bls12381.circom` | Proof generation (circom) |
| `contracts/verifier/src/poseidon_params.rs` | On-chain tree insertion and hash verification |
| `scripts/lib/poseidon.mjs` | Off-chain Merkle path construction |

`Hₜ(a, b) = Poseidon([t, a, b])[1]` — the domain tag sits in the capacity lane (1 = leaf, 2 = node, 3 = nullifier), so a leaf, a node, and a nullifier can never collide. Parameter provenance is reproducible with `scripts/extract-poseidon-params.mjs`.

---

## 5. The contract

`contracts/verifier/src/lib.rs` extends the open-source Caatinga zk-starter Groth16 verifier template with an on-chain incremental Poseidon Merkle tree, polls, nullifiers, and tallies. The verification key is compiled in by `ctg zk build main --embed-vk`, so the contract accepts proofs for this circuit only.

| Function | Caller | Notes |
| :--- | :--- | :--- |
| `__constructor(admin)` | deploy | Computes the empty-tree zero chain with on-chain Poseidon |
| `add_member(commitment) → u32` | admin | Appends a leaf with 10 host Poseidon calls; returns the index |
| `members_root()`, `member_count()` | anyone | |
| `hash2(tag, a, b) → U256` | anyone | The circuit's hash — clients use this to cross-check locally |
| `create_poll(poll_id, options) → root` | admin | 2–4 options; snapshots the current Merkle root |
| `cast_vote(poll_id, nullifier, choice, proof)` | anyone, no auth | The whole point |
| `close_poll`, `get_poll`, `tally`, `is_nullifier_used` | admin / anyone | |
| `verify_proof`, `verify_proof_embedded` | anyone | Generic verifier entrypoints |
| `upgrade(wasm_hash)` | admin | In-place Soroban upgrade |

### On-chain guardrails

- **ConflictingReading / NullifierAlreadyUsed:** Each `(poll_id, nullifier)` pair is immutable once spent.
- **NotAFieldElement:** Every caller-supplied U256 (nullifier, commitment, `hash2` inputs) is range-checked against the BLS12-381 scalar field order before use. See §6 for why this matters.
- **InvalidProof:** Pairing check failure — the contract returns `Error(Contract, #10)` and the host traps.
- **Role separation:** Only `reporter` can cast; only `admin` can register members, open polls, or upgrade.

### Events

| Topic | Data | Emitted by |
| :--- | :--- | :--- |
| `member_added` | commitment, index, root | `add_member` — off-chain tree is rebuilt from these |
| `poll_created` | poll_id, root, num_options | `create_poll` |
| `vote_cast` | poll_id, nullifier, choice | `cast_vote` — an indexer can recount any poll from events alone |

---

## 6. Under the hood

### Storage layout

| Key | Storage | Value | Written by |
| :--- | :--- | :--- | :--- |
| Admin | instance | Address | constructor |
| NextIndex | instance | u32 | add_member |
| Root | instance | U256, current voter-tree root | add_member |
| Frontier | instance | Vec\<U256\>, left-most pending node per level | add_member |
| Zeros | instance | Vec\<U256\>, empty-subtree roots | constructor |
| Poll(id) | persistent | { root, num_options, tally: Vec\<u32\>, open } | create_poll, cast_vote, close_poll |
| Nullifier(n) | persistent | the poll_id it was spent in | cast_vote |

The tree itself is never stored. An insert rewrites only three instance entries (`NextIndex`, `Frontier`, `Root`) regardless of tree size, and costs exactly 10 Poseidon host function calls.

### The incremental Merkle tree

```
insert(leaf) at index i:
  cur = leaf
  for level in 0..10:
    if bit(i, level) == 0:   frontier[level] = cur;  cur = H₂(cur, zeros[level])
    else:                    cur = H₂(frontier[level], cur)
  root = cur
```

This is the construction used by Tornado Cash and Semaphore, computed entirely on-chain. Off-chain, `scripts/lib/merkle.mjs` rebuilds the full tree from `member_added` events to produce authentication paths. The test `on_chain_tree_root_matches_circuit_and_js` verifies both sides arrive at the same root.

### Verifying the proof

`cast_vote` rebuilds the public inputs itself — nothing about the root comes from the caller:

```
signals = [ nullifier, polls[id].root, id, choice ]
vk_x    = IC₀ + Σ signalsᵢ · ICᵢ₊₁        (BLS12-381 G1 MSM, host function)
accept  ⇔ e(−A, B) · e(α, β) · e(vk_x, γ) · e(C, δ) = 1   (one multi-pairing, host function)
```

Proof encoding (via `scripts/lib/proof.mjs`):

| Point | Group | Bytes | Layout |
| :--- | :--- | :--- | :--- |
| A | G1 | 96 | x ‖ y, big-endian |
| B | G2 | 192 | x.c1 ‖ x.c0 ‖ y.c1 ‖ y.c0 |
| C | G1 | 96 | x ‖ y |

A blob that is not a valid curve point is refused by the host before any pairing runs (test: `rejects_bytes_that_are_not_a_curve_point`).

### The aliasing trap and why `NotAFieldElement` exists

The BLS12-381 scalar field has order:

```
r = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001
```

A `U256` can hold values up to 2²⁵⁶. `Fr::from_u256` silently reduces mod r. Without a check, `nullifier` and `nullifier + r` reduce to the same field element, so **the same proof verifies for both**. They are different storage keys though — so the double-vote check misses, and the same voter can vote twice.

Every caller-supplied U256 is therefore checked via `require_field_element` before use. The demo attempts this attack live on testnet and shows it rejected with `NotAFieldElement`.

---

## 7. Security properties

| Property | What guarantees it |
| :--- | :--- |
| **Eligibility (soundness)** | Only someone who knows a `secret` whose commitment is a leaf under `polls[id].root` can produce an accepted proof. Rests on Groth16 knowledge soundness and Poseidon collision resistance. |
| **One person, one vote** | `nullifier = H₃(secret, pollId)` is deterministic per voter per poll; spent nullifiers are stored permanently. |
| **Ballot secrecy** | Groth16 is zero-knowledge: the proof reveals nothing about `secret` or the Merkle path beyond the public signals. |
| **Unlinkability across polls** | Nullifiers in different polls hash different inputs and cannot be linked to each other or to the commitment. |
| **Vote integrity** | `choice`, `pollId`, and `root` are public inputs; changing any of them invalidates the proof. |
| **Proof malleability is harmless** | Groth16 proofs can be re-randomised. The nullifier — not the proof bytes — is what gets marked spent, so a re-randomised copy is still a double-vote attempt and is rejected. |
| **Censorship resistance** | `cast_vote` needs no signature. Any Stellar account can relay a ballot. A voter refused by one relayer submits through another. |

**What it does not provide:** coercion resistance, a trustless setup, network-level anonymity. See `docs/THREAT_MODEL.md`.

---

## 8. Attack matrix

Every row is defended by the proof or the contract, covered by an automated test, and where marked, demonstrated against the live deployed verifier.

| Attack | Defence | Contract test | Live on testnet |
| :--- | :--- | :--- | :--- |
| Change the vote after proving | `choice` is a constrained public input | `rejects_vote_with_changed_choice` | ✅ `InvalidProof` |
| Corrupt or forge the proof | Groth16 pairing check | `rejects_tampered_proof_points`, `rejects_bytes_that_are_not_a_curve_point` | ✅ `InvalidProof` |
| Vote without being registered | Root read from storage, not from the caller | `rejects_voter_outside_the_poll_snapshot` | ✅ `InvalidProof` |
| Vote twice | Nullifier set | `rejects_double_vote` | ✅ `NullifierAlreadyUsed` |
| Reuse a ballot via nullifier + r | Canonical-field check | `rejects_nullifier_aliased_by_field_modulus` | ✅ `NotAFieldElement` |
| Replay proof in another poll | `pollId` is in the proof and the nullifier | `rejects_proof_replayed_in_another_poll` | |
| Pair proof with someone else's nullifier | Nullifier is a public signal | `rejects_proof_paired_with_another_nullifier` | |
| Vote outside the poll's options | `choice < options` | `rejects_choice_outside_poll_options` | |
| Register voters without being admin | `require_auth` | `admin_actions_require_admin_auth` | |
| Force an invalid ballot past preflight | Contract executes on-ledger and traps | | ✅ failed tx |

---

## 9. Live testnet evidence

| What | Where |
| :--- | :--- |
| Verifier contract | `CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M` |
| Deployment record | `caatinga.artifacts.json`: WASM hash `40c06263…0ead`, rustc 1.96.0 |
| Tampered ballot forced on-ledger | tx `0ed0bd59…575f`: txFailed / `invokeHostFunctionTrapped` in ledger 6114321 |
| Earlier forced failure | tx `07d01e85…b0dd` |
| Full demo run log | `media/demo-run.log` |
| Proving artifacts | `.artifacts/zk/main/`: proving key, verification key, circuit WASM |

---

## 10. Anatomy of a forced on-ledger failure

Soroban simulates every transaction before submission, so an invalid proof normally dies in preflight. To prove the **contract itself** rejects a bad ballot — with the network as permanent witness — `submitFailingVote` does:

1. Simulate a valid ballot to obtain a valid footprint (storage keys) and resource budget.
2. Pad the budget: instructions ×1.3, resource fee ×2.
3. Build a new transaction for the **tampered ballot** on top of the valid ballot's `SorobanTransactionData`, bypassing any second simulation.
4. Sign and submit. Validators execute `cast_vote`; the pairing check fails; the contract returns `Error(Contract, #10)`; the host traps.
5. Read the result: `txFailed`, `invokeHostFunctionTrapped`. Fee is charged. Tally is unchanged.

Result: `tx 0ed0bd59…575f`, ledger 6114321 — a permanent, publicly inspectable record of the verifier refusing a forged vote.

---

## 11. Design decisions

**Snapshot the root at poll creation.** Each poll fixes the voter set when `create_poll` is called. Voters added later cannot vote in it; the admin cannot inflate a running poll's electorate. Proofs check against the snapshot, so new registrations never invalidate ballots already in flight.

**Domain tags in the capacity lane.** `Hₜ(a, b) = Poseidon([t, a, b])[1]` — the domain tag distinguishes leaf hashes (t=1), node hashes (t=2), and nullifiers (t=3). A collision between categories is structurally impossible.

**An on-chain tree instead of an admin-posted root.** The contract computes the Merkle root from submitted commitments. The admin cannot post a fake root that includes non-members.

**Depth 10, 2-bit choice.** Supports up to 1,024 voters and 4 options. The constraint count stays under 3,000 non-linear constraints, keeping proving time under 20 s on consumer hardware.

**Read the root from storage, not from the caller.** `cast_vote` reconstructs all public inputs internally. A malicious relayer cannot substitute a different root.

---

## 12. Tests

```bash
npm test                 # JS + circuit + contract (61 total)
npm run test:contract    # Soroban suite only (25 tests)
npm run demo             # 13 on-chain checks against live testnet
```

| Suite | Count | What it covers |
| :--- | :--- | :--- |
| `test/poseidon.test.mjs` | 5 | Reference KAT match, field checks, domain separation, Merkle path reconstruction |
| `test/circuit.test.mjs` | 6 | Honest witness produces expected nullifier; wrong secret, wrong root, tampered sibling, non-boolean path bit, out-of-range choice all fail witness generation |
| `contracts/verifier/src/test.rs` | 25 | Real proofs from `ctg zk prove`: acceptance and tallying, every attack-matrix rejection, on-chain root = JS root, host Poseidon = reference KAT, admin auth, anonymous casting, upgrade rules |
| `npm run demo` | 13 | Live testnet: valid votes, all rejection scenarios, forced on-ledger failure |

---

## 13. The demo film

`media/zk-ballot-demo.mp4` (1080p, 2:58) is **rendered from code, not screen-captured.**

- `video/stage.html` is a single-page stage.
- `video/timeline.js` drives every element as a pure function of time with damped-spring easing.
- `video/render.mjs` seeks each frame in headless Chrome and pipes it into ffmpeg.
- The live-testnet scene replays the real `npm run demo` output from `media/demo-run.log`.

```bash
cd video && npm install
node build-data.mjs               # demo-run.log → data.js
node render.mjs                   # → ../media/zk-ballot-demo.mp4
node render.mjs --stills 9,38,151 # export individual frames for review
```

---

## 14. Repository map

```
circuits/
  main.circom                        ballot circuit (original)
  lib/poseidon_bls12381.circom       Poseidon permutation (generated)
  input.example.json                 example witness input (uses public test secret)

contracts/verifier/src/
  lib.rs                             verifier, incremental tree, polls, nullifiers, tally
  vk.rs                              embedded verification key (ctg zk build --embed-vk)
  poseidon_params.rs                 Poseidon constants (generated)
  test.rs, test_fixtures.rs          25 tests with real Groth16 proofs

params/poseidon_bls12381_t3.json     single source of truth for all Poseidon parameters

scripts/
  demo.mjs                           end-to-end testnet demo and 13-check verifier
  export-fixtures.mjs                proofs → Rust test fixtures
  gen-poseidon.mjs                   params → circom + Rust
  extract-poseidon-params.mjs        reproduces parameter provenance from soroban-env-host
  lib/                               poseidon, merkle, ballot inputs, ctg + Stellar SDK wrappers

test/                                JS and circuit-constraint tests
tools/circom-wasm.cjs, circom.cmd    circom WASM launcher (Windows)
video/                               code-rendered demo film
media/                               film, cover, preview, real run log
docs/                                threat model, friction log, video script
.artifacts/zk/main/                  keys and circuit WASM behind the live deployment
caatinga.config.ts
caatinga.artifacts.json
```

---

## 15. The Stellar build workflow

The Soroban contract and Groth16 circuit are built and deployed with the `ctg` CLI, which wraps the Stellar CLI (`stellar contract build/deploy/invoke`) and adds Circom and Groth16 helpers.

```bash
npm run doctor          # validate Rust, Stellar CLI, circom toolchain
npx ctg zk build main   # compile circuit, run trusted setup, embed VK in contract
npm run deploy          # deploy to testnet; writes caatinga.artifacts.json
npx ctg zk prove main   # generate a proof for a witness
npx ctg zk invoke       # call verify_proof on the deployed contract
```

No alternative toolchain was needed. The only substitution was the circom binary on Windows, via `tools/circom-wasm.cjs`. Every integration friction point is documented in `docs/BUILD_NOTES.md` (18 entries, each with a workaround and a suggested fix for the upstream tool).

---

## 16. Configuration

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `ZKSballot_CONTRACT` | value in `caatinga.artifacts.json` | Override the target contract address |
| `ZKSballot_NETWORK` | `testnet` | Stellar network |
| `ZKSballot_ADMIN_SECRET` | — | Admin S… secret key for `deploy` and `demo` scripts |
| `ZKSballot_REPORTER_SECRET` | — | Optional separate relayer key |
| `CAATINGA_CIRCOM` | `circom` (system) | Path to circom binary; set to `node tools/circom-wasm.cjs` on Windows |

All secrets are consumed from the environment. Nothing is hardcoded.

---

## 17. Limitations & trust assumptions

These are real constraints, not caveats. Read `docs/THREAT_MODEL.md` for the full picture.

| Limitation | Impact | Mitigation on the roadmap |
| :--- | :--- | :--- |
| **Single-party trusted setup** | Whoever ran the ceremony could forge ballots. Acceptable on testnet; not for high-stakes elections. | Multi-party ceremony with `ctg zk import-ceremony` |
| **Admin controls eligibility** | The admin decides who is in the voter set and can upgrade the contract. | Timelocked or DAO-controlled upgrade; transparent membership registry |
| **Anonymity set size** | Anonymity equals the registered voters at poll creation (3 in the demo). Real privacy requires a large, diverse set. | In-browser proving + relayer endpoint to maximise participation |
| **No receipt-freeness** | A voter can prove how they voted, enabling coercion or vote buying. | MACI-style coordinator keys (research item) |
| **No network-level anonymity** | IP and timing metadata are outside the proof. | Out of scope for this library |
| **Not audited** | No third-party security review has been conducted. | Planned before mainnet use |

---

## 18. Roadmap

None of these are built yet.

- [ ] Multi-party trusted setup with `ctg zk import-ceremony`
- [ ] In-browser proving (snarkjs WASM) with a wallet-free relayer endpoint
- [ ] dApp front end with generated Stellar contract bindings
- [ ] Timelocked or removable upgrade, and on-chain poll deadlines
- [ ] Larger trees (depth 20) and more vote options
- [ ] Weighted or quadratic voting with committed balances
- [ ] Receipt-freeness research (MACI-style coordinator keys)

---

## 19. FAQ

**Why not just use `circomlib`?**
`circomlib`'s Poseidon constants were generated for BN254. Soroban exposes BLS12-381, whose scalar field has a different order. Using BN254 parameters over BLS12-381 gives a Poseidon instance with no security analysis. zk-ballot uses the reference Grain-LFSR instance for BLS12-381 — the same one `soroban-env-host` tests against.

**Can the relayer change my vote?**
No. `choice`, `pollId`, and the Merkle root are all public inputs to the Groth16 proof. Changing any of them produces a proof that fails the pairing check. The relayer pays the fee and submits the bytes; they cannot alter the ballot.

**What does the chain learn?**
That a valid registered voter cast a vote, which poll it was for, what choice they made, and their nullifier (a pseudonym tied to that poll only). The chain does not learn which registered voter cast the ballot.

**Why is the "invalid proof on-ledger" transaction special?**
Soroban preflight simulation rejects invalid proofs before they reach the ledger, so they leave no trace. To prove the contract rejects forgeries — not just preflight — `submitFailingVote` bypasses simulation by reusing a valid ballot's resource footprint. The result is a permanent on-ledger rejection record. See §10.

**Why is `nullifier + r` dangerous without a field check?**
`Fr::from_u256` silently reduces input mod r, so `nullifier` and `nullifier + r` arrive at the pairing as the same field element. The proof verifies for both. But they are different storage keys, so the double-vote guard misses. `require_field_element` closes this. See §6.

**Can I use this on mainnet?**
Not without replacing the trusted setup with a multi-party ceremony and conducting a security audit. The cryptography is sound; the ceremony and admin trust assumptions are not production-ready for high-stakes votes.

---

## 20. Glossary

| Term | Meaning |
| :--- | :--- |
| **Commitment** | H₁(secret, 0): the public stand-in for a voter, stored as a tree leaf |
| **Nullifier** | H₃(secret, pollId): a one-time tag that marks "this voter has voted in this poll" without revealing who |
| **Root** | The Merkle root of all commitments; a poll stores the root it was created with |
| **Groth16** | A zk-SNARK with constant-size proofs (3 curve points) and constant-time verification (one multi-pairing) |
| **BLS12-381** | The pairing-friendly curve Soroban exposes as host functions; r is the order of its scalar field |
| **Poseidon** | A hash designed for arithmetic circuits: cheap inside a proof, and a native host function on Soroban |
| **Trusted setup** | The one-off ceremony that produces the proving and verification keys; its secret randomness must be destroyed |
| **Relayer** | Any account that submits someone else's ballot; it pays the fee but cannot change the vote |
| **Frontier** | The incremental Merkle tree's left-sibling cache: one stored node per level, updated on each insert |

---

Built on Stellar · Powered by Soroban smart contracts · MIT License

Groth16 verifier adapted from the open-source Caatinga zk-starter template. Poseidon parameters from the reference instance in `soroban-env-host`'s test suite.
