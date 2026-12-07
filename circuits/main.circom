pragma circom 2.1.6;

include "lib/poseidon_bls12381.circom";

// Anonymous ballot.
//
// Proves, without revealing which registered voter is casting the vote:
//   1. the prover knows `secret` whose commitment H_leaf(secret, 0) is a leaf of
//      the eligible-voter Merkle tree with root `root`;
//   2. `nullifier` = H_nullifier(secret, pollId), so the same voter always gets
//      the same nullifier in a poll (double votes are detectable) but nullifiers
//      in different polls cannot be linked to each other or to the commitment;
//   3. `choice` fits in CHOICE_BITS bits, and it is bound to this proof: changing
//      it invalidates the proof.
//
// Public signals, in snarkjs order: [nullifier, root, pollId, choice].
// Private: secret, pathElements[DEPTH], pathIndices[DEPTH].

template Ballot(DEPTH, CHOICE_BITS) {
    // private
    signal input secret;
    signal input pathElements[DEPTH];
    signal input pathIndices[DEPTH];
    // public
    signal input root;
    signal input pollId;
    signal input choice;
    signal output nullifier;

    // Leaf = identity commitment registered on-chain.
    component leaf = PoseidonHash2(1);
    leaf.a <== secret;
    leaf.b <== 0;

    // Walk up the tree. pathIndices[i] = 1 means the current node is the right child.
    component hashers[DEPTH];
    signal cur[DEPTH + 1];
    signal swap[DEPTH];
    cur[0] <== leaf.out;
    for (var i = 0; i < DEPTH; i++) {
        pathIndices[i] * (1 - pathIndices[i]) === 0;
        // swap = idx * (sibling - cur): left = cur + swap, right = sibling - swap
        swap[i] <== pathIndices[i] * (pathElements[i] - cur[i]);
        hashers[i] = PoseidonHash2(2);
        hashers[i].a <== cur[i] + swap[i];
        hashers[i].b <== pathElements[i] - swap[i];
        cur[i + 1] <== hashers[i].out;
    }
    root === cur[DEPTH];

    // Per-poll nullifier.
    component nf = PoseidonHash2(3);
    nf.a <== secret;
    nf.b <== pollId;
    nullifier <== nf.out;

    // Range-check the vote so it is constrained (and therefore bound to the proof).
    signal bits[CHOICE_BITS];
    var lc = 0;
    for (var i = 0; i < CHOICE_BITS; i++) {
        bits[i] <-- (choice >> i) & 1;
        bits[i] * (1 - bits[i]) === 0;
        lc += bits[i] * (1 << i);
    }
    lc === choice;
}

// 2^10 = 1024 voters, up to 2^2 = 4 options per poll.
component main {public [root, pollId, choice]} = Ballot(10, 2);
