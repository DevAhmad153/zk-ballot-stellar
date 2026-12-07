window.DATA = {
 "contractId": "CBJ7BFGQOZVIYSZSFWDAEG6QPXR2SYJUXUUTR3D7WRVFRTOQUNTF5Q3M",
 "failTx": "0ed0bd599e98c6097d86a98fe03239cb2660491a6a0ee0e2364b764a3a9b575f",
 "failLedger": "6114321",
 "pollId": "1796595037",
 "lines": [
  {
   "text": "▶ 1. Voter identities (secrets stay in .ballot/, only commitments go on-chain)",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  alice    commitment 48832722…54419640",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  bob      commitment 24600690…75533241",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  carol    commitment 47950742…57048354",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  mallory  commitment 12333636…94672397",
   "cls": "dim",
   "event": null
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 2. Admin registers eligible voters in the on-chain Poseidon Merkle tree",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  alice already registered",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  bob already registered",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  carol already registered",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  ✔ on-chain root == local Poseidon root (31504291…97173876)",
   "cls": "ok",
   "event": null
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 3. Admin opens a poll (3 options); the contract snapshots the voter root",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  ✔ create_poll(1796595037, 3)",
   "cls": "ok",
   "event": null
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 4. Alice proves eligibility off-chain (Groth16 prover)",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  ✔ proof generated in 21.5s",
   "cls": "ok",
   "event": null
  },
  {
   "text": "  public signals: nullifier=43975039…51399003 root=31504291…97173876 poll=1796595037 choice=1",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  private: secret, Merkle path (which leaf she is) — never leave this machine",
   "cls": "dim",
   "event": null
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 5. Invalid proofs are rejected by the verifier on testnet",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  ✔ alice's proof with choice changed 1 → 2: rejected on-chain with InvalidProof",
   "cls": "no",
   "event": "reject"
  },
  {
   "text": "  ✔ tampered proof (points swapped): rejected on-chain with InvalidProof",
   "cls": "no",
   "event": "reject"
  },
  {
   "text": "  mallory's proof is valid for her fake root 48192415…80203563",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  ✔ unregistered voter (fake Merkle root): rejected on-chain with InvalidProof",
   "cls": "no",
   "event": "reject"
  },
  {
   "text": "  ✔ same tampered ballot forced onto the ledger: FAILED in ledger 6114321 (invokeHostFunctionTrapped)",
   "cls": "no",
   "event": "reject"
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 6. Valid ballot is accepted",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  ✔ cast_vote(alice, choice 1) via relayer",
   "cls": "ok",
   "event": "vote:1"
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 7. Double voting and field aliasing are rejected",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  ✔ alice votes again (same nullifier): rejected on-chain with NullifierAlreadyUsed",
   "cls": "no",
   "event": "reject"
  },
  {
   "text": "  ✔ alice's nullifier + r (same field element): rejected on-chain with NotAFieldElement",
   "cls": "no",
   "event": "reject"
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 8. Bob and Carol vote",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  ✔ cast_vote(bob, choice 2)",
   "cls": "ok",
   "event": "vote:2"
  },
  {
   "text": "  ✔ cast_vote(carol, choice 1)",
   "cls": "ok",
   "event": "vote:1"
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 9. Generic Soroban verifier call on the last proof (`verify_proof_embedded`)",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  ✔ verify_proof_embedded returned true",
   "cls": "ok",
   "event": null
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "▶ 10. Tally",
   "cls": "hd",
   "event": null
  },
  {
   "text": "  poll 1796595037: [0,2,1]",
   "cls": "dim",
   "event": null
  },
  {
   "text": "  ✔ tally is [0, 2, 1]: 3 accepted ballots, every invalid one rejected",
   "cls": "ok",
   "event": null
  },
  {
   "text": "",
   "cls": "dim",
   "event": null
  },
  {
   "text": "All on-chain expectations met.",
   "cls": "ok",
   "event": null
  }
 ],
 "recordedAt": "6 December 2026"
};
