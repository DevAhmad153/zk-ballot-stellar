#![cfg(test)]
extern crate std;

use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    Address, Bytes, BytesN, Env, IntoVal, Symbol, Vec, U256,
};

use crate::{
    test_fixtures as fx, DataKey, Groth16Error, Groth16Verifier, Groth16VerifierClient, Poseidon,
    Proof, VerificationKey, TAG_NODE,
};
use soroban_sdk::crypto::bls12_381::{
    Bls12381Fr as Fr, Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine,
};

// ------------------------------------------------------------------ helpers

fn u256(env: &Env, be: &[u8; 32]) -> U256 {
    U256::from_be_bytes(env, &Bytes::from_array(env, be))
}

fn proof(env: &Env, a: &[u8; 96], b: &[u8; 192], c: &[u8; 96]) -> Proof {
    Proof {
        a: G1Affine::from_array(env, a),
        b: G2Affine::from_array(env, b),
        c: G1Affine::from_array(env, c),
    }
}

fn alice_proof(env: &Env) -> Proof {
    proof(env, &fx::ALICE_PROOF_A, &fx::ALICE_PROOF_B, &fx::ALICE_PROOF_C)
}

fn bob_proof(env: &Env) -> Proof {
    proof(env, &fx::BOB_PROOF_A, &fx::BOB_PROOF_B, &fx::BOB_PROOF_C)
}

/// Deploys the verifier, registers the five fixture voters and opens poll 7.
fn setup(env: &Env, num_options: u32) -> Groth16VerifierClient<'_> {
    env.mock_all_auths();
    let admin = Address::generate(env);
    let client = Groth16VerifierClient::new(env, &env.register(Groth16Verifier {}, (admin,)));
    for m in fx::MEMBERS.iter() {
        client.add_member(&u256(env, m));
    }
    client.create_poll(&fx::POLL_ID, &num_options);
    client
}

/// The contract call failed with exactly `expected` (and so changed no state).
fn assert_rejected<T>(res: Result<T, Result<Groth16Error, soroban_sdk::InvokeError>>, expected: Groth16Error) {
    assert_eq!(res.err(), Some(Ok(expected)));
}

// --------------------------------------------- hash and tree consistency

#[test]
fn host_poseidon_matches_reference_known_answer() {
    // hadeshash poseidonperm_x5_255_3: permute([0, 1, 2])[1]
    let env = Env::default();
    let out = Poseidon::new(&env).hash2(0, &U256::from_u32(&env, 1), &U256::from_u32(&env, 2));
    let expected = u256(
        &env,
        &[
            0x51, 0xf3, 0xe3, 0x12, 0xc9, 0x53, 0x43, 0xa8, 0x96, 0xcf, 0xd8, 0x94, 0x5e, 0xa8,
            0x2b, 0xa9, 0x56, 0xc1, 0x11, 0x8c, 0xe9, 0xb9, 0x85, 0x9b, 0x6e, 0xa5, 0x66, 0x37,
            0xb4, 0xb1, 0xdd, 0xc4,
        ],
    );
    assert_eq!(out, expected);
}

#[test]
fn on_chain_tree_root_matches_circuit_and_js() {
    // ROOT was computed by scripts/lib/merkle.mjs and used as a public input of
    // the fixture proofs, so equality here means JS, circuit and contract agree.
    let env = Env::default();
    let client = setup(&env, 3);
    assert_eq!(client.members_root(), u256(&env, &fx::ROOT));
    assert_eq!(client.member_count(), fx::MEMBERS.len() as u32);
    assert_eq!(client.get_poll(&fx::POLL_ID).root, u256(&env, &fx::ROOT));
}

#[test]
fn empty_tree_root_is_zero_chain() {
    let env = Env::default();
    let client = Groth16VerifierClient::new(
        &env,
        &env.register(Groth16Verifier {}, (Address::generate(&env),)),
    );
    let h = Poseidon::new(&env);
    let mut z = U256::from_u32(&env, 0);
    for _ in 0..crate::TREE_DEPTH {
        z = h.hash2(TAG_NODE, &z, &z);
    }
    assert_eq!(client.members_root(), z);
}

// ------------------------------------------------------------- happy path

#[test]
fn valid_votes_are_accepted_and_tallied() {
    let env = Env::default();
    let client = setup(&env, 3);

    client.cast_vote(&fx::POLL_ID, &u256(&env, &fx::ALICE_NULLIFIER), &fx::ALICE_CHOICE, &alice_proof(&env));
    client.cast_vote(&fx::POLL_ID, &u256(&env, &fx::BOB_NULLIFIER), &fx::BOB_CHOICE, &bob_proof(&env));

    assert_eq!(client.tally(&fx::POLL_ID), Vec::from_array(&env, [1u32, 0, 1]));
    assert!(client.is_nullifier_used(&u256(&env, &fx::ALICE_NULLIFIER)));
    assert!(client.is_nullifier_used(&u256(&env, &fx::BOB_NULLIFIER)));
}

#[test]
fn members_added_after_poll_do_not_invalidate_its_proofs() {
    let env = Env::default();
    let client = setup(&env, 3);
    client.add_member(&U256::from_u32(&env, 999));
    assert_ne!(client.members_root(), u256(&env, &fx::ROOT));
    client.cast_vote(&fx::POLL_ID, &u256(&env, &fx::ALICE_NULLIFIER), &fx::ALICE_CHOICE, &alice_proof(&env));
}

#[test]
fn embedded_verifier_returns_true_for_valid_signals() {
    let env = Env::default();
    let client = setup(&env, 3);
    let signals = Vec::from_array(
        &env,
        [
            Fr::from_u256(u256(&env, &fx::ALICE_NULLIFIER)),
            Fr::from_u256(u256(&env, &fx::ROOT)),
            Fr::from_u256(U256::from_u32(&env, fx::POLL_ID)),
            Fr::from_u256(U256::from_u32(&env, fx::ALICE_CHOICE)),
        ],
    );
    assert!(client.verify_proof_embedded(&alice_proof(&env), &signals));
}

// ------------------------------------------------- invalid proofs rejected

#[test]
fn rejects_vote_with_changed_choice() {
    // Alice's proof is bound to choice 2; claiming choice 1 must fail.
    let env = Env::default();
    let client = setup(&env, 3);
    let res = client.try_cast_vote(&fx::POLL_ID, &u256(&env, &fx::ALICE_NULLIFIER), &1, &alice_proof(&env));
    assert_rejected(res, Groth16Error::InvalidProof);
    assert_eq!(client.tally(&fx::POLL_ID), Vec::from_array(&env, [0u32, 0, 0]));
    assert!(!client.is_nullifier_used(&u256(&env, &fx::ALICE_NULLIFIER)));
}

#[test]
fn rejects_proof_paired_with_another_nullifier() {
    let env = Env::default();
    let client = setup(&env, 3);
    let res = client.try_cast_vote(&fx::POLL_ID, &u256(&env, &fx::BOB_NULLIFIER), &fx::ALICE_CHOICE, &alice_proof(&env));
    assert_rejected(res, Groth16Error::InvalidProof);
}

#[test]
fn rejects_tampered_proof_points() {
    let env = Env::default();
    let client = setup(&env, 3);
    let n = u256(&env, &fx::ALICE_NULLIFIER);

    // A and C swapped: both still valid curve points, but not a proof.
    let swapped = proof(&env, &fx::ALICE_PROOF_C, &fx::ALICE_PROOF_B, &fx::ALICE_PROOF_A);
    assert_rejected(client.try_cast_vote(&fx::POLL_ID, &n, &fx::ALICE_CHOICE, &swapped), Groth16Error::InvalidProof);

    // Mixing pieces of two valid proofs.
    let mixed = proof(&env, &fx::ALICE_PROOF_A, &fx::BOB_PROOF_B, &fx::ALICE_PROOF_C);
    assert_rejected(client.try_cast_vote(&fx::POLL_ID, &n, &fx::ALICE_CHOICE, &mixed), Groth16Error::InvalidProof);

    // Negated A (-A is on the curve): pairing check fails.
    let mut neg = alice_proof(&env);
    neg.a = -neg.a;
    assert_rejected(client.try_cast_vote(&fx::POLL_ID, &n, &fx::ALICE_CHOICE, &neg), Groth16Error::InvalidProof);
}

#[test]
fn rejects_bytes_that_are_not_a_curve_point() {
    let env = Env::default();
    let client = setup(&env, 3);
    let mut a = fx::ALICE_PROOF_A;
    a[95] ^= 1; // flip one bit of y: off the curve, the host refuses it
    let bad = proof(&env, &a, &fx::ALICE_PROOF_B, &fx::ALICE_PROOF_C);
    let res = client.try_cast_vote(&fx::POLL_ID, &u256(&env, &fx::ALICE_NULLIFIER), &fx::ALICE_CHOICE, &bad);
    assert!(res.is_err());
    assert_eq!(client.tally(&fx::POLL_ID), Vec::from_array(&env, [0u32, 0, 0]));
}

#[test]
fn rejects_double_vote() {
    let env = Env::default();
    let client = setup(&env, 3);
    let n = u256(&env, &fx::ALICE_NULLIFIER);
    client.cast_vote(&fx::POLL_ID, &n, &fx::ALICE_CHOICE, &alice_proof(&env));
    let res = client.try_cast_vote(&fx::POLL_ID, &n, &fx::ALICE_CHOICE, &alice_proof(&env));
    assert_rejected(res, Groth16Error::NullifierAlreadyUsed);
    assert_eq!(client.tally(&fx::POLL_ID), Vec::from_array(&env, [0u32, 0, 1]));
}

#[test]
fn rejects_nullifier_aliased_by_field_modulus() {
    // nullifier + r reduces to the same field element: without the range check
    // it would verify again under a fresh storage key (double vote).
    let env = Env::default();
    let client = setup(&env, 3);
    let n = u256(&env, &fx::ALICE_NULLIFIER);
    client.cast_vote(&fx::POLL_ID, &n, &fx::ALICE_CHOICE, &alice_proof(&env));
    let r = U256::from_be_bytes(&env, &Bytes::from_array(&env, &crate::FR_MODULUS_BE));
    let aliased = n.add(&r);
    let res = client.try_cast_vote(&fx::POLL_ID, &aliased, &fx::ALICE_CHOICE, &alice_proof(&env));
    assert_rejected(res, Groth16Error::NotAFieldElement);
}

#[test]
fn rejects_proof_replayed_in_another_poll() {
    // The nullifier and the proof are bound to poll 7.
    let env = Env::default();
    let client = setup(&env, 3);
    client.create_poll(&8, &3);
    let res = client.try_cast_vote(&8, &u256(&env, &fx::ALICE_NULLIFIER), &fx::ALICE_CHOICE, &alice_proof(&env));
    assert_rejected(res, Groth16Error::InvalidProof);
}

#[test]
fn rejects_voter_outside_the_poll_snapshot() {
    // A poll over a different voter set has a different root: the fixture
    // proofs (made for the 5-member root) must not verify against it.
    let env = Env::default();
    env.mock_all_auths();
    let client = Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (Address::generate(&env),)));
    for m in fx::MEMBERS.iter().take(4) {
        client.add_member(&u256(&env, m));
    }
    client.create_poll(&fx::POLL_ID, &3);
    let res = client.try_cast_vote(&fx::POLL_ID, &u256(&env, &fx::ALICE_NULLIFIER), &fx::ALICE_CHOICE, &alice_proof(&env));
    assert_rejected(res, Groth16Error::InvalidProof);
}

#[test]
fn embedded_verifier_returns_false_for_wrong_signals() {
    let env = Env::default();
    let client = setup(&env, 3);
    let signals = Vec::from_array(
        &env,
        [
            Fr::from_u256(u256(&env, &fx::ALICE_NULLIFIER)),
            Fr::from_u256(u256(&env, &fx::ROOT)),
            Fr::from_u256(U256::from_u32(&env, fx::POLL_ID)),
            Fr::from_u256(U256::from_u32(&env, 0)),
        ],
    );
    assert!(!client.verify_proof_embedded(&alice_proof(&env), &signals));
}

#[test]
fn generic_verify_proof_matches_embedded_key() {
    let env = Env::default();
    let client = setup(&env, 3);
    let (alpha, beta, gamma, delta, ic) = crate::vk::embedded_vk(&env);
    let vk = VerificationKey { alpha, beta, gamma, delta, ic };
    let good = Vec::from_array(
        &env,
        [
            Fr::from_u256(u256(&env, &fx::BOB_NULLIFIER)),
            Fr::from_u256(u256(&env, &fx::ROOT)),
            Fr::from_u256(U256::from_u32(&env, fx::POLL_ID)),
            Fr::from_u256(U256::from_u32(&env, fx::BOB_CHOICE)),
        ],
    );
    assert!(client.verify_proof(&vk, &bob_proof(&env), &good));
    let short = Vec::from_array(&env, [Fr::from_u256(U256::from_u32(&env, 1))]);
    assert_rejected(client.try_verify_proof(&vk, &bob_proof(&env), &short), Groth16Error::MalformedVerifyingKey);
}

// ------------------------------------------------------ poll rules

#[test]
fn rejects_choice_outside_poll_options() {
    // Alice voted option 2 but the poll only has options 0 and 1.
    let env = Env::default();
    let client = setup(&env, 2);
    let res = client.try_cast_vote(&fx::POLL_ID, &u256(&env, &fx::ALICE_NULLIFIER), &fx::ALICE_CHOICE, &alice_proof(&env));
    assert_rejected(res, Groth16Error::InvalidChoice);
}

#[test]
fn rejects_votes_on_closed_or_unknown_polls() {
    let env = Env::default();
    let client = setup(&env, 3);
    let n = u256(&env, &fx::ALICE_NULLIFIER);
    assert_rejected(client.try_cast_vote(&99, &n, &0, &alice_proof(&env)), Groth16Error::PollNotFound);
    client.close_poll(&fx::POLL_ID);
    assert_rejected(client.try_cast_vote(&fx::POLL_ID, &n, &fx::ALICE_CHOICE, &alice_proof(&env)), Groth16Error::PollClosed);
}

#[test]
fn poll_creation_rules() {
    let env = Env::default();
    let client = setup(&env, 3);
    assert_rejected(client.try_create_poll(&fx::POLL_ID, &3), Groth16Error::PollExists);
    assert_rejected(client.try_create_poll(&50, &1), Groth16Error::InvalidOptionCount);
    assert_rejected(client.try_create_poll(&51, &5), Groth16Error::InvalidOptionCount);

    let empty = Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (Address::generate(&env),)));
    assert_rejected(empty.try_create_poll(&1, &2), Groth16Error::EmptyTree);
}

#[test]
fn rejects_commitment_outside_field() {
    let env = Env::default();
    let client = setup(&env, 3);
    let r = U256::from_be_bytes(&env, &Bytes::from_array(&env, &crate::FR_MODULUS_BE));
    assert_rejected(client.try_add_member(&r), Groth16Error::NotAFieldElement);
}

// --------------------------------------------------- admin-only actions

#[test]
fn admin_actions_require_admin_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let attacker = Address::generate(&env);
    let id = env.register(Groth16Verifier {}, (admin.clone(),));
    let client = Groth16VerifierClient::new(&env, &id);
    let c = U256::from_u32(&env, 5);

    // No auth at all.
    assert!(client.try_add_member(&c).is_err());
    // Someone else's auth.
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "add_member",
            args: (c.clone(),).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_add_member(&c).is_err());

    // The admin.
    env.mock_all_auths();
    client.add_member(&c);
    assert_eq!(
        env.auths(),
        std::vec![(
            admin,
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    id.clone(),
                    Symbol::new(&env, "add_member"),
                    (c,).into_val(&env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
}

#[test]
fn voting_needs_no_account_signature() {
    // The proof is the credential: cast_vote must not require any auth, so a
    // relayer can submit it without linking a voter account to the ballot.
    let env = Env::default();
    let client = setup(&env, 3);
    env.set_auths(&[]);
    client.cast_vote(&fx::POLL_ID, &u256(&env, &fx::ALICE_NULLIFIER), &fx::ALICE_CHOICE, &alice_proof(&env));
    assert!(env.auths().is_empty());
}

// ------------------------------------- upgrade (from Caatinga zk-starter)

// Smallest WASM module the host accepts as a contract: only the
// `contractenvmetav0` custom section declaring interface version 22.0.
const MINIMAL_CONTRACT_WASM: [u8; 40] = [
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // magic + version
    0x00, 0x1e, // custom section, 30 bytes
    0x11, b'c', b'o', b'n', b't', b'r', b'a', b'c', b't', b'e', b'n', b'v', b'm', b'e', b't', b'a',
    b'v', b'0', // name
    0x00, 0x00, 0x00, 0x00, // SC_ENV_META_KIND_INTERFACE_VERSION
    0x00, 0x00, 0x00, 0x16, // protocol 22
    0x00, 0x00, 0x00, 0x00, // pre-release 0
];

#[test]
fn constructor_stores_admin() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let client = Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (admin.clone(),)));
    assert_eq!(client.admin(), admin);
}

#[test]
fn upgrade_rejects_non_admin() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let attacker = Address::generate(&env);
    let contract_id = env.register(Groth16Verifier {}, (admin,));
    let client = Groth16VerifierClient::new(&env, &contract_id);
    let new_wasm_hash: BytesN<32> = env
        .deployer()
        .upload_contract_wasm(Bytes::from_array(&env, &MINIMAL_CONTRACT_WASM));
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "upgrade",
            args: (new_wasm_hash.clone(),).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_upgrade(&new_wasm_hash).is_err());
}

#[test]
fn admin_and_upgrade_return_admin_not_set_without_an_admin() {
    let env = Env::default();
    let contract_id = env.register(Groth16Verifier {}, (Address::generate(&env),));
    let client = Groth16VerifierClient::new(&env, &contract_id);
    env.as_contract(&contract_id, || env.storage().instance().remove(&DataKey::Admin));
    let new_wasm_hash = env
        .deployer()
        .upload_contract_wasm(Bytes::from_array(&env, &MINIMAL_CONTRACT_WASM));
    env.mock_all_auths();
    assert_eq!(client.try_admin(), Err(Ok(Groth16Error::AdminNotSet)));
    assert_eq!(client.try_upgrade(&new_wasm_hash), Err(Ok(Groth16Error::AdminNotSet)));
}
