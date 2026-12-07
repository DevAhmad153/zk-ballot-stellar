<div align="center">

<a href="media/zk-ballot-demo.mp4"><img src="media/cover.png" alt="zk-ballot demo film: a ballot whose voter name is redacted while the vote is stamped Counted" width="860"></a>

# zk-ballot

### Prove you can vote. Keep who you are to yourself.

Anonymous, eligibility-proven voting on **Stellar Soroban**.<br>
A Circom **Groth16** proof on **BLS12-381** shows the voter is on the list, hasn't voted yet, and chose option *k*, without revealing which voter they are.<br>
Deployed and verified on-chain on **Stellar testnet**, using Soroban's native BLS12-381 host functions.

[![Stellar Soroban](https://img.shields.io/badge/Stellar-Soroban-1B1F3B?style=for-the-badge&logo=stellar&logoColor=white)](https://stellar.org/soroban)
[![Groth16 BLS12-381](https://img.shields.io/badge/Groth16-BLS12--381-F6C445?style=for-the-badge)](circuits/main.circom)
[![Rust soroban-sdk](https://img.shields.io/badge/Rust-soroban--sdk-3FA37A?style=for-the-badge&logo=rust&logoColor=white)](contracts/verifier)
[![tests](https://img.shields.io/badge/tests-36%20passing-3FA37A?style=for-the-badge)](#-tests)
[![testnet](https://img.shields.io/badge/testnet-live-8C93D9?style=for-the-badge)](https://stellar.expert/explorer/testnet/contract/CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M)

**[📦 GitHub repository](https://github.com/Muyideen-js/zk-ballot-stellar)** &nbsp;|&nbsp;
**[▶ Watch the demo film (2:58)](media/zk-ballot-demo.mp4)** &nbsp;|&nbsp;
**[Live verifier](https://stellar.expert/explorer/testnet/contract/CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M)** &nbsp;|&nbsp;
**[Invalid proof failing on-ledger](https://stellar.expert/explorer/testnet/tx/0ed0bd599e98c6097d86a98fe03239cb2660491a6a0ee0e2364b764a3a9b575f)** &nbsp;|&nbsp;
**[Threat model](docs/THREAT_MODEL.md)** &nbsp;|&nbsp;
**[Build notes](docs/BUILD_NOTES.md)**

<img src="media/preview.gif" alt="Animated preview: invalid ballots get stamped Rejected" width="760">

</div>

---

## The 20-second version

| You are… | You get |
|---|---|
| **A voter** | Generate a secret on your own machine, get your commitment registered, then cast a ballot with a proof. Nobody, including the contract and the admin, can tell which registered voter you are. |
| **An admin** | Register commitments, open polls, read tallies. You decide who's eligible, but you can't see who voted for what. |
| **A cheater** | Change the vote after proving, corrupt the proof, vote without being listed, vote twice, sneak in `nullifier + r`: **each of these is rejected on-chain**, by tests and by a live testnet run. |

```text
  ✔ alice's proof with choice changed 1 → 2: rejected on-chain with InvalidProof
  ✔ tampered proof (points swapped): rejected on-chain with InvalidProof
  ✔ unregistered voter (fake Merkle root): rejected on-chain with InvalidProof
  ✔ same tampered ballot forced onto the ledger: FAILED in ledger 6114321 (invokeHostFunctionTrapped)
  ✔ cast_vote(alice, choice 1) via relayer
  ✔ alice votes again (same nullifier): rejected on-chain with NullifierAlreadyUsed
  ✔ alice's nullifier + r (same field element): rejected on-chain with NotAFieldElement
  ✔ tally is [0, 2, 1]: 3 accepted ballots, every invalid one rejected
All on-chain expectations met.
```
<sub>Real output of <code>npm run demo</code> against the deployed testnet verifier (<a href="media/demo-run.log">full log</a>).</sub>

---

## Contents

- [Why this exists](#-why-this-exists)
- [How a vote travels](#-how-a-vote-travels)
- [The circuit](#-the-circuit)
- [One Poseidon, three places](#-one-poseidon-three-places)
- [The contract](#-the-contract)
- [Under the hood](#-under-the-hood)
- [Security properties](#-security-properties)
- [Design decisions](#-design-decisions)
- [Attack matrix](#-attack-matrix)
- [Live testnet evidence](#-live-testnet-evidence)
- [Anatomy of a forced on-ledger failure](#-anatomy-of-a-forced-on-ledger-failure)
- [Quickstart](#-quickstart)
- [Tests](#-tests)
- [The demo film](#-the-demo-film)
- [Repository map](#-repository-map)
- [The Stellar build workflow](#-the-stellar-build-workflow)
- [Limitations](#-limitations)
- [Roadmap](#-roadmap)
- [FAQ](#-faq)
- [Glossary](#-glossary)

---

## 🗳 Why this exists

On-chain voting is transparent by default: every ballot is tied to an account, so every vote is public. Off-chain voting is private but asks you to trust whoever counts. zk-ballot gives you both properties:

- **Eligibility is enforced on-chain**: only voters in the registered set can vote.
- **Double voting is impossible**: one nullifier per voter per poll.
- **Ballot secrecy holds**: the chain learns *that* a valid voter voted and *what* they chose, never *who*.
- **Anyone can relay a ballot**: `cast_vote` needs no signature. The proof is the credential, so your wallet never touches your vote.

Typical uses: DAO and community polls, student or union elections, grant-committee votes, anonymous feedback restricted to members.

## 🧭 How a vote travels

```mermaid
sequenceDiagram
    autonumber
    participant V as Voter (laptop)
    participant A as Admin
    participant C as Soroban verifier
    participant R as Relayer (any account)

    V->>V: secret s = random field element (never leaves)
    V->>A: commitment = H₁(s, 0)
    A->>C: add_member(commitment)
    C->>C: insert into Poseidon Merkle tree (host fn), new root
    A->>C: create_poll(id, options)
    C->>C: snapshot root for this poll
    V->>V: ctg zk prove main → π, public [nullifier, root, id, choice]
    V->>R: hand over (id, nullifier, choice, π)
    R->>C: cast_vote(id, nullifier, choice, π), no voter signature
    C->>C: checks: root from storage, nullifier below r and unused, choice in range
    C->>C: Groth16 pairing check with embedded VK
    C-->>R: ✔ counted (or Error(Contract, #n))
```

```mermaid
flowchart LR
    A[cast_vote] --> B{"poll exists<br>and open?"}
    B -- no --> X1["PollNotFound / PollClosed"]
    B -- yes --> C{"choice below options?"}
    C -- no --> X2[InvalidChoice]
    C -- yes --> D{"nullifier below r?"}
    D -- no --> X3[NotAFieldElement]
    D -- yes --> E{"nullifier unused?"}
    E -- no --> X4[NullifierAlreadyUsed]
    E -- yes --> F{"pairing check<br>with stored root"}
    F -- no --> X5[InvalidProof]
    F -- yes --> G["store nullifier<br>tally += 1<br>emit vote_cast"]
    style G fill:#3FA37A,color:#fff
    style X1 fill:#E2364F,color:#fff
    style X2 fill:#E2364F,color:#fff
    style X3 fill:#E2364F,color:#fff
    style X4 fill:#E2364F,color:#fff
    style X5 fill:#E2364F,color:#fff
```

## 🧮 The circuit

[`circuits/main.circom`](circuits/main.circom): `Ballot(DEPTH = 10, CHOICE_BITS = 2)`, an original circuit (not a template).

| Signal | Visibility | Meaning |
|---|---|---|
| `secret` | private | The voter's random field element |
| `pathElements[10]`, `pathIndices[10]` | private | Merkle authentication path; reveals which leaf, so it stays private |
| `nullifier` | **public output** | `H₃(secret, pollId)` |
| `root` | **public** | Must equal the root the contract stored for the poll |
| `pollId` | **public** | Binds the proof and nullifier to one poll |
| `choice` | **public** | Range-checked to 2 bits, so it is bound to the proof |

What the constraints enforce:

1. `leaf = H₁(secret, 0)` and walking 10 levels with boolean path bits reaches `root`.
2. `nullifier = H₃(secret, pollId)`.
3. `choice = Σ bitᵢ·2ⁱ` with boolean `bitᵢ`.

**Size:** 2,938 non-linear constraints · 6,284 wires · proving key 3.9 MB · proving time ≈ 11–20 s on a laptop (snarkjs via `ctg zk prove`).

## 🌵 One Poseidon, three places

Soroban verifies Groth16 on **BLS12-381**, but circomlib's Poseidon constants were generated for **BN254**, and reusing them over another field gives an unanalysed hash. zk-ballot uses the reference **Poseidon x⁵, t = 3, RF = 8, RP = 57** instance for the BLS12-381 scalar field. It's the Grain-LFSR instance that `soroban-env-host` tests its `poseidon_permutation` host function against.

```mermaid
flowchart TB
    P["params/poseidon_bls12381_t3.json<br>MDS, 65×3 round constants, known-answer vector"]
    P -->|scripts/gen-poseidon.mjs| CIR["circuits/lib/poseidon_bls12381.circom<br>inside the proof"]
    P -->|scripts/gen-poseidon.mjs| RS["contracts/verifier/src/poseidon_params.rs<br>Soroban poseidon_permutation host fn"]
    P -->|loaded at runtime| JS["scripts/lib/poseidon.mjs<br>commitments, tree, inputs"]
    CIR & RS & JS --> KAT{{"same KAT output and<br>same Merkle root, checked in tests"}}
```

`Hₜ(a, b) = Poseidon([t, a, b])[1]`: the domain tag sits in the capacity lane (1 = leaf, 2 = node, 3 = nullifier), so a leaf, a node and a nullifier can never collide. The parameters' provenance is reproducible with [`scripts/extract-poseidon-params.mjs`](scripts/extract-poseidon-params.mjs).

## 📜 The contract

[`contracts/verifier/src/lib.rs`](contracts/verifier/src/lib.rs) extends an open-source zk-starter Groth16 verifier template with an **on-chain incremental Poseidon Merkle tree** (only the frontier is stored), polls, nullifiers and tallies. The verification key is compiled in by `ctg zk build main --embed-vk`, so the contract accepts proofs for this circuit only.

| Function | Who | Notes |
|---|---|---|
| `__constructor(admin)` | deploy | Computes the empty-tree zero chain with on-chain Poseidon |
| `add_member(commitment) → u32` | admin | Appends a leaf with 10 host Poseidon calls; returns the index |
| `members_root()`, `member_count()` | anyone | |
| `hash2(tag, a, b) → U256` | anyone | The circuit's hash, so clients can cross-check |
| `create_poll(poll_id, options) → root` | admin | 2–4 options; snapshots the root |
| `cast_vote(poll_id, nullifier, choice, proof)` | **anyone, no auth** | The whole point |
| `close_poll`, `get_poll`, `tally`, `is_nullifier_used` | admin / anyone | |
| `verify_proof`, `verify_proof_embedded` | anyone | generic verifier entrypoints, used by `ctg zk invoke` |
| `upgrade(wasm_hash)` | admin | in-place Soroban upgrade |

<details>
<summary><b>Error codes</b></summary>

| # | Error | When |
|---|---|---|
| 0 | `MalformedVerifyingKey` | public-signal count ≠ VK inputs |
| 1 | `AdminNotSet` | admin missing |
| 2 | `TreeFull` | 1,024 members reached |
| 3 | `NotAFieldElement` | a U256 ≥ r (aliasing defence) |
| 4 | `PollExists` | poll id reused |
| 5 | `PollNotFound` | unknown poll |
| 6 | `PollClosed` | poll closed |
| 7 | `InvalidOptionCount` | options outside 2–4 |
| 8 | `InvalidChoice` | choice ≥ options |
| 9 | `NullifierAlreadyUsed` | double vote |
| 10 | `InvalidProof` | pairing check failed |
| 11 | `EmptyTree` | poll over an empty voter set |

</details>

## ⚙️ Under the hood

### Storage layout

| Key | Storage | Value | Written by |
|---|---|---|---|
| `Admin` | instance | `Address` | constructor |
| `NextIndex` | instance | `u32`, the number of leaves so far | `add_member` |
| `Root` | instance | `U256`, current voter-tree root | `add_member` |
| `Frontier` | instance | `Vec<U256>`, the left-most pending node per level | `add_member` |
| `Zeros` | instance | `Vec<U256>`, empty-subtree roots: `zeros[0] = 0`, `zeros[i+1] = H₂(zeros[i], zeros[i])` | constructor |
| `Poll(id)` | persistent | `{ root, num_options, tally: Vec<u32>, open }` | `create_poll`, `cast_vote`, `close_poll` |
| `Nullifier(n)` | persistent | the `poll_id` it was spent in | `cast_vote` |

The tree itself is never stored. An insert rewrites only three instance entries (`NextIndex`, `Frontier`, `Root`), whatever the size of the set, and costs exactly **10 calls to the Poseidon host function**.

### The incremental Merkle tree

```text
insert(leaf) at index i:
  cur = leaf
  for level in 0..10:
    if bit(i, level) == 0:   frontier[level] = cur;  cur = H₂(cur, zeros[level])   # we're a left child
    else:                    cur = H₂(frontier[level], cur)                         # left sibling is waiting in the frontier
  root = cur
```

This is the construction Tornado Cash and Semaphore use, computed entirely on-chain. Off-chain, [`scripts/lib/merkle.mjs`](scripts/lib/merkle.mjs) rebuilds the full tree from the `member_added` events to produce authentication paths. The test `on_chain_tree_root_matches_circuit_and_js` checks that both sides arrive at the same root.

### Inside the circuit: one constraint per level for the left/right swap

Choosing "am I the left or the right child?" without branching takes a single multiplication:

```circom
pathIndices[i] * (1 - pathIndices[i]) === 0;              // bit is boolean
swap[i] <== pathIndices[i] * (pathElements[i] - cur[i]);  // 0, or (sibling − cur)
hash(cur[i] + swap[i], pathElements[i] - swap[i]);        // (cur, sib) or (sib, cur)
```

With bit 0 this hashes `(cur, sibling)`. With bit 1 it hashes `(sibling, cur)`. The vote gets the same treatment: `choice` is decomposed into 2 boolean bits and recombined with `lc === choice`. That makes it a constrained public input rather than a free-floating one, so a relayer who edits it breaks the proof.

### Verifying the proof

`cast_vote` rebuilds the public inputs **itself**, in snarkjs order. Nothing about the root comes from the caller:

```text
signals = [ nullifier, polls[id].root, id, choice ]
vk_x    = IC₀ + Σ signalsᵢ · ICᵢ₊₁                           (BLS12-381 G1 MSM, host fn)
accept  ⇔ e(−A, B) · e(α, β) · e(vk_x, γ) · e(C, δ) = 1      (one multi-pairing, host fn)
```

The proof travels as raw curve points, encoded by [`scripts/lib/proof.mjs`](scripts/lib/proof.mjs):

| Point | Group | Bytes | Layout |
|---|---|---|---|
| `A` | G1 | 96 | `x ‖ y`, big-endian |
| `B` | G2 | 192 | `x.c1 ‖ x.c0 ‖ y.c1 ‖ y.c0` |
| `C` | G1 | 96 | `x ‖ y` |

A blob that isn't a valid curve point is refused by the host before any pairing runs (test `rejects_bytes_that_are_not_a_curve_point`).

### The aliasing trap and why `NotAFieldElement` exists

The BLS12-381 scalar field has order

```text
r = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001
```

A `U256` can hold values up to 2²⁵⁶, and `Fr::from_u256` **silently reduces mod r**. Without a check, `nullifier` and `nullifier + r` reach the pairing as the same field element, so the same proof verifies. They are different storage keys, though, so the double-vote check misses. Every caller-supplied `U256` (`nullifier`, `commitment`, `hash2` inputs) therefore goes through `require_field_element` before it is used. The demo attempts this attack live on testnet.

### Events

| Topic | Data | Emitted by |
|---|---|---|
| `member_added` | `commitment, index, root` | `add_member`: the off-chain tree is rebuilt from these |
| `poll_created`, `poll_id` | `root, num_options` | `create_poll` |
| `vote_cast`, `poll_id` | `nullifier, choice` | `cast_vote`: an indexer can recount any poll from events alone |

## 🔐 Security properties

| Property | What guarantees it |
|---|---|
| **Eligibility (soundness)** | Only someone who knows a `secret` whose commitment is a leaf under `polls[id].root` can produce an accepted proof. This rests on Groth16 knowledge soundness and Poseidon collision resistance. |
| **One person, one vote** | `nullifier = H₃(secret, pollId)` is deterministic per voter per poll, and spent nullifiers are stored. |
| **Ballot secrecy** | Groth16 is zero-knowledge, so the proof reveals nothing about `secret` or the path beyond the public signals. |
| **Unlinkability across polls** | Nullifiers in different polls are hashes of different inputs and can't be linked to each other or to the commitment. |
| **Vote integrity** | `choice`, `pollId` and `root` are public inputs, so changing any of them invalidates the proof. |
| **Proof malleability is harmless** | Groth16 proofs can be re-randomised into a different valid proof of the *same* statement. The nullifier, not the proof bytes, is what gets marked spent, so a re-randomised copy is still a double vote. |
| **Censorship resistance** | `cast_vote` needs no signature, so any account can relay. A voter who is refused by one relayer submits through another. |

What it does **not** give you (coercion resistance, a trustless setup, network-level anonymity) is spelled out in the [threat model](docs/THREAT_MODEL.md).

## 🧠 Design decisions

<details open>
<summary><b>Snapshot the root at poll creation</b></summary>

Each poll fixes the voter set at `create_poll`. Voters added later can't vote in it, and the admin can't inflate a running poll's electorate. Proofs are checked against the snapshot rather than the live root, so new registrations never invalidate ballots that are already in flight.

</details>

<details>
<summary><b>Domain tags in the capacity lane</b></summary>

`Hₜ(a, b) = Poseidon([t, a, b])[1]`. Putting the tag in the first state element gives three independent hash functions for the price of one permutation: leaf (1), node (2) and nullifier (3). A leaf value can never be presented as an inner node, and a nullifier can never collide with a commitment.

</details>

<details>
<summary><b>An on-chain tree instead of an admin-posted root</b></summary>

If the admin simply posted roots, they could post one containing secret extra members. Here the contract computes the root itself from the commitments it was given, and every commitment is a public event. Anyone can audit the electorate's size and contents (though not who is behind each commitment).

</details>

<details>
<summary><b>Depth 10, 2-bit choice</b></summary>

1,024 voters and up to 4 options keep proving around 15 s on a laptop and an insert at 10 host calls, which is comfortable for a testnet demo. Both are template parameters, `Ballot(DEPTH, CHOICE_BITS)`. Changing them needs a new trusted setup and VK, which Caatinga regenerates with one command.

</details>

<details>
<summary><b>Read the root from storage, not from the caller</b></summary>

The starter verifier template takes public signals as an argument. `cast_vote` builds them itself. A caller who could pass their own root could prove membership in a tree they made up, which is exactly the "Mallory's fake tree" attack the demo shows being rejected.

</details>

## 🛡 Attack matrix

Each row is defended by the proof or the contract, covered by an automated test, and, where marked, shown failing against the live testnet contract.

| Attack | Defence | Contract test | Live on testnet |
|---|---|---|---|
| Change the vote after proving | `choice` is a constrained public input | `rejects_vote_with_changed_choice` | ✅ InvalidProof |
| Corrupt or forge the proof | Groth16 pairing check | `rejects_tampered_proof_points`, `rejects_bytes_that_are_not_a_curve_point` | ✅ InvalidProof |
| Vote without being registered | Root read from storage, not from the caller | `rejects_voter_outside_the_poll_snapshot` | ✅ InvalidProof (Mallory's fake tree) |
| Vote twice | Nullifier set | `rejects_double_vote` | ✅ NullifierAlreadyUsed |
| Reuse a ballot via `nullifier + r` | Canonical-field check | `rejects_nullifier_aliased_by_field_modulus` | ✅ NotAFieldElement |
| Reuse a ballot in another poll | `pollId` in the proof and the nullifier | `rejects_proof_replayed_in_another_poll` | |
| Pair a proof with someone else's nullifier | Nullifier is a public signal | `rejects_proof_paired_with_another_nullifier` | |
| Vote outside the poll's options | `choice < options` | `rejects_choice_outside_poll_options` | |
| Register voters or open polls without being admin | `require_auth` | `admin_actions_require_admin_auth` | |
| Push an invalid ballot past preflight | The contract executes on-ledger and traps | | ✅ [failed tx](https://stellar.expert/explorer/testnet/tx/0ed0bd599e98c6097d86a98fe03239cb2660491a6a0ee0e2364b764a3a9b575f) |

## 🔭 Live testnet evidence

| What | Where |
|---|---|
| Verifier contract | [`CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M`](https://stellar.expert/explorer/testnet/contract/CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M) |
| Deployment record | [`caatinga.artifacts.json`](caatinga.artifacts.json): WASM hash `40c06263…0ead`, rustc 1.96.0, admin constructor arg |
| Tampered ballot forced on-ledger | [tx `0ed0bd59…575f`](https://stellar.expert/explorer/testnet/tx/0ed0bd599e98c6097d86a98fe03239cb2660491a6a0ee0e2364b764a3a9b575f): `txFailed / invokeHostFunctionTrapped` in ledger 6114321 |
| Earlier forced failure | [tx `07d01e85…b0dd`](https://stellar.expert/explorer/testnet/tx/07d01e85587bcae48cff2cb0890374621c33fa4c8ee595693ff2af6c61b7b0dd) |
| Full run log | [`media/demo-run.log`](media/demo-run.log) |
| Keys behind the deployment | [`.artifacts/zk/main/`](.artifacts/zk/main): proving key, verification key, circuit WASM, so you can prove against the live contract |

## 💥 Anatomy of a forced on-ledger failure

Soroban simulates every transaction before submission, so an invalid proof normally dies in preflight and never touches the ledger. To show the **contract itself** rejecting a bad ballot, with the network as witness, [`submitFailingVote`](scripts/lib/chain.mjs) does this:

1. **Simulate a valid ballot.** This yields a footprint (the storage keys `cast_vote` reads and writes) and a resource budget.
2. **Pad the budget**: instructions ×1.3, resource fee ×2.
3. **Build a new transaction for the tampered ballot** on top of the valid ballot's `SorobanTransactionData`, so no second simulation can veto it.
4. **Sign and submit.** Validators execute `cast_vote`, the pairing check fails, the contract returns `Error(Contract, #10)`, and the host traps.
5. **Read the result from the ledger**: `txFailed`, with operation result `invokeHostFunctionTrapped`. The fee is charged and the tally is unchanged.

The result is a permanent, publicly inspectable record of the verifier refusing a forged vote: [tx 0ed0bd59…575f, ledger 6114321](https://stellar.expert/explorer/testnet/tx/0ed0bd599e98c6097d86a98fe03239cb2660491a6a0ee0e2364b764a3a9b575f).

## 🚀 Quickstart

**Needs:** Node ≥ 22 · Rust with `wasm32v1-none` (pinned 1.96.0) · Stellar CLI ≥ 23 (tested 30.0.1) · circom ≥ 2.1.9 (auto on Linux/macOS, bundled WASM build on Windows)

```bash
git clone https://github.com/Muyideen-js/zk-ballot-stellar && cd zk-ballot-stellar
npm install
npm test                                            # 36 tests, no network
```

<details>
<summary><b>Deploy your own verifier and run the demo on testnet</b></summary>

```bash
stellar keys generate zk-ballot-admin   --network testnet --fund
stellar keys generate zk-ballot-relayer --network testnet --fund
npx ctg build verifier
npx ctg deploy verifier --source zk-ballot-admin --force   # --force: this repo already records a deployment
npm run demo                                                # exits non-zero if any on-chain expectation fails
```

</details>

<details>
<summary><b>Rebuild the circuit and trusted setup</b></summary>

```bash
npx ctg zk build main --embed-vk   # compile, dev powers-of-tau, Groth16 setup, write src/vk.rs (~15 min on BLS12-381)
npm run fixtures                    # re-prove the Rust test fixtures for the new key
npm test
```

A new setup means a new key: redeploy, or `npx ctg upgrade verifier --source zk-ballot-admin`.

</details>

<details>
<summary><b>Windows notes</b></summary>

- Caatinga pins no circom binary for Windows. Point it at the bundled WASM build: `export CAATINGA_CIRCOM="$(pwd -W)/tools/circom.cmd"`.
- Run `ctg` from **Git Bash**: from PowerShell or cmd, Caatinga 3.14.1 drops `PATH` for subprocesses ([build note #4](docs/BUILD_NOTES.md)).
- If cargo fails with `failed to run custom build command`, Smart App Control may be blocking build scripts ([friction #18](docs/FRICTION_LOG.md)).

</details>

<details>
<summary><b>Manual contract calls</b></summary>

```bash
npx ctg read   verifier.members_root --source zk-ballot-relayer
npx ctg read   verifier.tally        --source zk-ballot-relayer --no-resolve-aliases -- --poll_id <id>
npx ctg invoke verifier.add_member   --source zk-ballot-admin   --no-resolve-aliases -- --commitment <decimal>
npx ctg zk invoke main --embed-vk    --source zk-ballot-relayer
```

</details>

## 🧪 Tests

| Suite | Count | What it proves |
|---|---|---|
| `test/poseidon.test.mjs` | 5 | Poseidon matches the reference KAT; field checks; domain separation; Merkle paths recompute the root |
| `test/circuit.test.mjs` | 6 | Honest witness gives the expected nullifier; **wrong secret, wrong root, tampered sibling, non-boolean path bit and out-of-range choice cannot produce a witness** |
| `contracts/verifier/src/test.rs` | 25 | Real proofs from `ctg zk prove`: acceptance and tallying, every rejection in the attack matrix, on-chain root = JS root, host Poseidon = reference KAT, admin auth, no-auth voting, upgrade rules |
| `npm run demo` | 13 on-chain checks | The same story against the live testnet contract; exits non-zero on any miss |

```bash
npm test                 # JS + circuit + contract
npm run test:contract    # just the Soroban suite
```

## 🎬 The demo film

[`media/zk-ballot-demo.mp4`](media/zk-ballot-demo.mp4) (1080p, 2:58) is rendered from code, not screen-captured. [`video/stage.html`](video/stage.html) is a single-page stage, and [`video/timeline.js`](video/timeline.js) drives every element as a pure function of time with damped-spring easing. [`video/render.mjs`](video/render.mjs) seeks each frame in headless Chrome and pipes it into ffmpeg, so every frame is computed exactly and playback stays smooth. The live-testnet scene replays the real `npm run demo` output from [`media/demo-run.log`](media/demo-run.log).

```bash
cd video && npm install
node build-data.mjs               # demo-run.log → data.js
node render.mjs                   # → ../media/zk-ballot-demo.mp4
node render.mjs --stills 9,38,151 # review frames
```

## 🗺 Repository map

```text
circuits/
  main.circom                         ballot circuit (original)
  lib/poseidon_bls12381.circom        Poseidon permutation (generated)
  input.example.json                  example witness input (public test secret)
contracts/verifier/src/
  lib.rs                              verifier, tree, polls, nullifiers, tally
  vk.rs                               embedded VK (ctg zk build --embed-vk)
  poseidon_params.rs                  Poseidon constants (generated)
  test.rs, test_fixtures.rs           25 tests with real proofs
params/poseidon_bls12381_t3.json      single source of truth for Poseidon
scripts/
  demo.mjs                            testnet end-to-end demo and on-chain test
  export-fixtures.mjs                 proofs → Rust fixtures
  gen-poseidon.mjs                    params → circom + Rust
  extract-poseidon-params.mjs         provenance from soroban-env-host
  lib/                                poseidon, merkle, ballot inputs, ctg + stellar-sdk wrappers
test/                                 JS and circuit-constraint tests
tools/circom-wasm.cjs, circom.cmd     circom (WASM) launcher for Windows
video/                                code-rendered demo film
media/                                film, cover, preview, real run log
docs/                                 threat model, friction log, video script
.artifacts/zk/main/                   keys and circuit WASM behind the deployment
caatinga.config.ts, caatinga.artifacts.json
```

## 🔧 The Stellar build workflow

The Soroban contract and the Groth16 circuit are built and deployed with the `ctg` CLI, which wraps the Stellar CLI (`stellar contract build/deploy/invoke`) and adds Circom and Groth16 helpers.

```mermaid
flowchart LR
    I["ctg zk init caatinga --minimal"] --> B["ctg zk build main --embed-vk"]
    B --> P["ctg zk prove main"]
    B --> CB["ctg build verifier"]
    CB --> D["ctg deploy verifier"]
    P --> ZI["ctg zk invoke main --embed-vk"]
    D --> ZI
    D --> RI["ctg invoke / ctg read"]
```

No alternative toolchain was needed. The only substitution was the circom binary on Windows, via the CLI's `CAATINGA_CIRCOM` hook. Everything that hurt is in the **[build notes](docs/BUILD_NOTES.md)** (18 entries, each with a workaround and a suggested fix).

## ⚠️ Limitations

Read the **[threat model](docs/THREAT_MODEL.md)** for detail. In short:

- **Trusted setup**: a single-party dev ceremony; whoever ran it could forge ballots. Fine for testnet only.
- **Admin trust**: the admin decides eligibility and can upgrade the contract.
- **Anonymity set**: equals the registered voters at poll creation (3 in the demo). Accounts, IPs and timing are outside the proof.
- **No receipt-freeness**: a voter can prove how they voted, so coercion and vote buying are not prevented.
- **Not audited.**

## 🛣 Roadmap

Ideas this design leads to. **None of these are built yet.**

- [ ] Multi-party trusted setup with `ctg zk import-ceremony`
- [ ] In-browser proving (snarkjs WASM) with a wallet-free relayer endpoint
- [ ] A dApp front end with generated Stellar contract bindings
- [ ] Timelocked or removable `upgrade`, and on-chain poll deadlines
- [ ] Larger trees (depth 20) and more options
- [ ] Weighted or quadratic voting with committed balances
- [ ] Receipt-freeness research (MACI-style coordinator keys)

## ❓ FAQ

<details>
<summary><b>Why not just use circomlib?</b></summary>

circomlib's Poseidon constants target the BN254 field. Soroban verifies Groth16 on BLS12-381, so those constants would define an unanalysed hash. The BLS12-381 reference instance used here also matches Soroban's Poseidon host function, which lets the contract maintain the voter tree on-chain.

</details>

<details>
<summary><b>Can the relayer change my vote?</b></summary>

No. `choice`, `pollId`, `root` and `nullifier` are public inputs of the proof; changing any of them makes the pairing check fail. A relayer can only refuse to submit, and then you can submit from any account.

</details>

<details>
<summary><b>What does the chain learn?</b></summary>

That *some* registered voter cast a ballot for option *k* in poll *p*, plus an opaque nullifier. Not the voter's commitment, leaf position or secret.

</details>

<details>
<summary><b>Why is the "invalid proof on-ledger" transaction special?</b></summary>

Normally an invalid proof fails in simulation and never reaches the ledger. The demo builds the transaction with a valid ballot's footprint, swaps in a tampered vote, and submits it anyway. The network executes the contract, which traps, and the ledger records the failure: [tx 0ed0bd59…575f](https://stellar.expert/explorer/testnet/tx/0ed0bd599e98c6097d86a98fe03239cb2660491a6a0ee0e2364b764a3a9b575f).

</details>

## 📖 Glossary

| Term | Meaning here |
|---|---|
| **Commitment** | `H₁(secret, 0)`: the public stand-in for a voter, stored as a tree leaf |
| **Nullifier** | `H₃(secret, pollId)`: a one-time tag that marks "this voter has voted in this poll" without saying who |
| **Root** | The Merkle root of all commitments; a poll stores the root it was created with |
| **Groth16** | A zk-SNARK with constant-size proofs (3 curve points) and constant-time verification (one multi-pairing) |
| **BLS12-381** | The pairing-friendly curve Soroban exposes as host functions; `r` is the order of its scalar field |
| **Poseidon** | A hash designed for arithmetic circuits: cheap inside a proof, and a native host function on Soroban |
| **Trusted setup** | The one-off ceremony that produces the proving and verification keys; its secret randomness must be destroyed |
| **Relayer** | Any account that submits someone else's ballot; it pays the fee but can't change the vote |

---

<div align="center">

**Repository:** https://github.com/Muyideen-js/zk-ballot-stellar &nbsp;·&nbsp; **Video demo:** [media/zk-ballot-demo.mp4](media/zk-ballot-demo.mp4)

<sub>Built on Stellar Soroban. Groth16 verifier code adapted from the open-source Caatinga zk-starter template. Poseidon parameters from the Poseidon reference instance shipped in soroban-env-host's test suite.</sub>

</div>
