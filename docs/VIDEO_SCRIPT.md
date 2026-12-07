# Demo video script (≤ 3:00)

The submitted film is [`media/zk-ballot-demo.mp4`](../media/zk-ballot-demo.mp4), rendered from code in [`video/`](../video) (see the README). The plan below is for recording a narrated screen-capture version as well.

Setup before recording: terminal in Git Bash at the repo root, font size large, a browser tab on the [testnet contract](https://stellar.expert/explorer/testnet/contract/CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M). Pre-run `npm run demo` once so the voters are already registered (the recorded run then skips registration). `npm run demo` takes ~2.5 min, so speed up the proving waits (×2–×4) in editing, or narrate over them.

| Time | Show | Say |
|---|---|---|
| 0:00–0:20 | README header | "zk-ballot: anonymous voting on Soroban. A voter proves they're on the eligible list, haven't voted yet, and which option they chose, without revealing who they are. Groth16 on BLS12-381, built and deployed with Caatinga." |
| 0:20–0:50 | `circuits/main.circom`, scroll | "The circuit: Poseidon Merkle membership for 1,024 voters, a per-poll nullifier `H(secret, pollId)` to stop double voting, and a range-checked choice that's bound to the proof. The Poseidon runs over the BLS12-381 field, and the contract builds the same tree on-chain with Soroban's Poseidon host function." |
| 0:50–1:05 | Terminal: `npm run test:contract` (tail: 25 passed) | "25 contract tests with real proofs: valid ballots accepted, and tampered proofs, double votes, non-members and field-aliasing attacks rejected." |
| 1:05–1:15 | `caatinga.artifacts.json` | "Deployed to Stellar testnet; the deployment record keeps the contract ID and WASM hash here." |
| 1:15–2:30 | `npm run demo` | Step 4: "Alice proves off-chain with Groth16. Only the nullifier, root, poll and choice are public." Step 5: "Changing her vote after proving: rejected. Corrupted proof: rejected. Mallory isn't registered, so she proves membership of her own fake tree: rejected, because the contract uses the poll's stored root." "Here the same bad ballot is forced onto the ledger and fails on-chain." Step 6–7: "Alice's real ballot is accepted through a relayer, with no signature from her. Replaying it: rejected. The `nullifier + r` aliasing trick: rejected." Step 9–10: "The generic Soroban verifier entrypoint verifies the last proof; the tally is 0-2-1." |
| 2:30–2:45 | Browser: failed tx on stellar.expert, then contract page | "The failed transaction on testnet, and the verifier's history." |
| 2:45–3:00 | `docs/THREAT_MODEL.md` headings | "The threat model covers what the proof guarantees and what it doesn't: a dev single-party trusted setup, a trusted admin for eligibility, anonymity limited by the voter set and network metadata. Code, scripts and the Caatinga friction log are in the repo." |
