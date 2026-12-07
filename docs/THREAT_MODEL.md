# Threat model

zk-ballot lets a registered voter cast one vote per poll while hiding which registered voter they are. This document states what the proof and the contract guarantee, what they assume, and what they do not protect against.

## Actors and assets

| Actor | Can | Trusted for |
|---|---|---|
| **Voter** | Holds a random secret `s`; registers `commitment = H₁(s, 0)`; proves and submits ballots | Keeping `s` secret |
| **Admin** (deployer) | Registers commitments, opens/closes polls, upgrades the contract | Eligibility (one commitment per real person), not upgrading maliciously |
| **Relayer** / any account | Submits `cast_vote` transactions and pays fees | Nothing: cannot alter or forge ballots; may censor |
| **Setup operator** | Ran `ctg zk build` (Groth16 trusted setup) | Destroying the toxic waste (see below) |
| **Observer** | Reads the whole ledger and RPC traffic it can see | — |

Assets: ballot secrecy (which voter cast which vote), tally integrity (only eligible voters, at most once each, with the choice they proved), and liveness.

## What a valid proof guarantees

With Groth16 soundness, and Poseidon assumed collision-resistant and behaving like a random function, an accepted `cast_vote(poll_id, nullifier, choice, π)` implies:

1. **Membership.** The prover knows `s` such that `H₁(s, 0)` is a leaf of the Merkle tree whose root the contract stored when it created `poll_id`. The root is read from contract storage, never from the caller, so a proof against a self-built tree (the "Mallory" case in the demo) is rejected.
2. **One vote per voter per poll.** `nullifier = H₃(s, poll_id)` is fixed by `s` and the poll. The contract stores every accepted nullifier and refuses it again (`NullifierAlreadyUsed`). Groth16 proofs are malleable (a valid proof can be re-randomized into another valid proof), but the public inputs cannot change, so a re-randomized proof still carries the spent nullifier.
3. **Vote integrity.** `choice` is a constrained public input (2-bit range check in the circuit, `< num_options` in the contract). Changing it, the poll id, the nullifier or any proof point fails the pairing check (`InvalidProof`). A relayer or front-runner can only submit the ballot exactly as the voter made it.
4. **Zero knowledge.** The proof reveals nothing about `s` or the Merkle path beyond the public signals. The contract never learns the leaf index.
5. **Unlinkability.** The nullifier cannot be linked to the commitment, or to the same voter's nullifiers in other polls, without knowing `s` (domain-separated Poseidon outputs, tags 1/2/3 in the capacity lane).

### Public-input aliasing

Soroban's `Bls12381Fr::from(U256)` silently reduces values modulo `r`. Without a check, `nullifier + r` would verify as the same field element but be stored under a different key: a free double vote. `cast_vote` therefore requires `nullifier < r` (`NotAFieldElement`); `add_member` and `hash2` apply the same rule. Root, poll id and choice come from storage or `u32`s and are always canonical. Test: `rejects_nullifier_aliased_by_field_modulus`; demo step 7.

### Hash consistency

The same Poseidon instance runs in three places: the circuit, the JS client, and the contract (Soroban `poseidon_permutation` host function). A mismatch would let the on-chain tree and the proven tree diverge. All three are generated from one parameter file and checked against the reference known-answer vector (`[0,1,2]` → `0x28ce…a78a, 0x51f3…ddc4, 0x3b2b…f79a`). The contract test `on_chain_tree_root_matches_circuit_and_js` and the demo's root comparison check that they agree end to end.

## Assumptions and limitations

### 1. Trusted setup (critical)

`ctg zk build` runs a **single-party development ceremony** (local powers-of-tau plus one Groth16 phase-2 contribution). Whoever ran it could have kept the toxic waste and could **forge proofs for any public inputs**: unlimited votes with fresh nullifiers, for any choice, without being registered. The deployed testnet verifier is a demo and must be treated that way. Production requires a multi-party ceremony (`ctg zk import-ceremony`), where one honest participant is enough. Caatinga blocks mainnet deploys of dev-ceremony verifiers unless forced with `--allow-dev-ceremony`.

### 2. The admin is trusted for eligibility and upgrades

- The proof shows membership in the admin's list, not personhood. Sybil resistance (one commitment per human) depends on the admin's off-chain registration process.
- The admin can register extra commitments it controls (ballot stuffing). This is visible on-chain (`member_added` events, `member_count`) but not attributable to fake identities.
- The admin can `upgrade` the contract (kept from the verifier template) and so change any rule. Production should drop `upgrade` or put it behind a timelock or multisig.
- The admin can close a poll early; there are no on-chain deadlines.

### 3. Anonymity is bounded by the anonymity set and by metadata

- The anonymity set is the set of voters registered when the poll was created (3 in the demo). With small sets, or when everyone votes the same way, the public tally itself leaks individual votes.
- The proof hides the voter, not the transaction. The submitting account, IP address seen by the RPC node, and timing are outside the proof. Submit through a shared relayer (as the demo does), or from a fresh account funded without a link to the voter.
- Registration links a person to a commitment (the admin knows who registered `commitment_i`). Ballots cannot be linked back to commitments.

### 4. Voter key management

- Losing `s` means the voter cannot vote; there is no recovery.
- **Leaking `s` is retroactive.** Anyone who learns `s` can compute `H₃(s, poll_id)` for every past poll and so identify that voter's past ballots, and can vote in any open poll the voter has not voted in yet.
- The demo stores secrets unencrypted in `.ballot/` (gitignored). A real client needs wallet-grade storage.

### 5. No receipt-freeness, no coercion resistance

A voter can prove how they voted (reveal `s`, or the witness), so vote buying and coercion are not prevented. That would need designs like MACI with a coordinator key.

### 6. Liveness and censorship

- Anyone can submit invalid proofs; they cost the submitter fees and change no state. A rejected call is atomic; tests check that the tally and nullifier set are unchanged after rejections.
- A relayer can censor a ballot. The voter can then submit it from any account, at some cost to metadata privacy.
- A front-runner who copies a pending ballot only gets it counted as the voter intended.

### 7. Implementation scope

- The circuit and contract have **not been audited** or formally verified. Coverage: 11 JS/circuit tests (including constraint refusals for wrong secret, wrong root, tampered sibling, non-boolean path bits, out-of-range choice), 25 contract tests with real proofs, and the testnet end-to-end demo.
- Tree depth is fixed at 10 (1,024 voters) and choices at 2 bits (≤ 4 options); changing either needs a new circuit and trusted setup.
- On Windows the circuit was compiled with circom 2.2.3 (WASM build from the `circom2` npm package), which Caatinga does not checksum-verify. On Linux/macOS Caatinga uses its pinned, checksummed circom 2.1.9.
- Persistent entries (polls, nullifiers) are not TTL-extended by the contract. Archived entries are restored, not deleted, so a spent nullifier cannot be reused, but long-running polls should extend TTLs to keep fees predictable.
- Security level: BLS12-381 gives roughly 117–120-bit security against the best known attacks. The Poseidon instance (x⁵, t=3, RF=8, RP=57) is the Poseidon paper's reference instance for a 255-bit field at 128-bit security.

## Out of scope

Key or wallet compromise of the admin or relayer accounts; Stellar consensus or RPC compromise; side channels on the voter's machine during proving; social-layer attacks on registration.
