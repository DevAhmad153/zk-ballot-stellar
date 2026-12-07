# Build notes

Notes from building zk-ballot on Stellar Soroban with the `ctg` CLI (`@caatinga/cli` 3.14.1, which wraps the Stellar CLI and adds Circom/Groth16 helpers) on **Windows 11** (Node 24, Rust 1.96.0, Stellar CLI 30.0.1), testnet at protocol 30. Entries are in the order they happened. Severity: 🔴 blocked progress · 🟠 needed a workaround · 🟡 papercut · 🟢 went well.

## Scaffolding

**1. 🟡 `ctg zk init` cannot initialize the current (empty) folder.**
`ctg zk init --minimal` inside an empty repo fails with `No caatinga.config.ts found in the current directory. Run ctg zk init <projectName>` (and reports `CAATINGA_UNEXPECTED_ERROR` for an expected situation).
*Workaround:* from the parent folder, `ctg zk init <existing-empty-folder-name> --minimal`, which worked.
*Suggestion:* accept `ctg zk init .`, or scaffold into the current folder when it is empty.

**2. 🟡 Generated npm scripts are POSIX-only.**
The minimal template's `"deploy": "ctg deploy verifier --source ${CAATINGA_SOURCE:-alice}"` does not work in `npm run` on Windows (cmd.exe has no `${VAR:-default}`).
*Workaround:* hard-code the identity in `package.json`.
*Suggestion:* let `ctg deploy` read `CAATINGA_SOURCE` itself (as `ctg read` already does) and drop the shell expansion.

## Circuit toolchain (`ctg zk build`)

**3. 🔴 No circom for Windows.**
Caatinga pins checksummed circom 2.1.9 only for `linux-amd64` and `macos-amd64`. On `win32-x64` it looks for `circom` on PATH and otherwise fails with `ZK_UNSUPPORTED_PLATFORM`, suggesting `cargo install --git https://github.com/iden3/circom`. That install is slow and needs GitHub access, which was very slow on this network (~7 KB/s for release assets).
*Workaround:* the npm package `circom2` (circom 2.2.3 compiled to WASM), launched via `CAATINGA_CIRCOM`.
*Suggestion:* pin `circom-windows-amd64.exe` (it exists in the circom 2.1.9 release) with a checksum, or ship a `circom2` WASM fallback for every platform.

**4. 🔴 On Windows, Caatinga wipes `PATH` for subprocesses when run from PowerShell or cmd.**
`resolveSubprocessEnv` copies `process.env` into a plain object, where Windows stores the variable as **`Path`**, then writes a new **`PATH`** key containing only `~/.cargo/bin`. The child process gets the truncated value: `CAATINGA_CIRCOM=...\circom.cmd` failed with `'node' is not recognized`, and `stellar` is found only if it lives in `~/.cargo/bin`. From Git Bash (where the key is `PATH`) everything works.
*Workaround:* run `ctg` from Git Bash; the `tools/circom.cmd` shim falls back to `%npm_node_execpath%`; Stellar CLI copied into `~/.cargo/bin`.
*Suggestion:* look up and replace the PATH key case-insensitively on `win32`.

**5. 🟠 The `circom2` CLI itself breaks on Windows paths.**
It rewrites arguments with `path.relative()`, which yields backslashes, but its WASI filesystem only understands `/`. Relative `include`s fail (`P1014 ... has not been found`) and `-o <dir>` fails (`invalid output path`).
*Workaround:* [`tools/circom-wasm.cjs`](../tools/circom-wasm.cjs), the same launcher with POSIX separators. Caatinga then printed `using circom 2.2.3 from tools/circom.cmd (not checksum-verified by Caatinga)`, a helpful, honest message.

**6. 🟠 First `ctg zk build` on BLS12-381 takes ~13.5 minutes with long silent stretches.**
The dev powers-of-tau (2^14) dominates: `powersoftau prepare phase2` ran ~11 minutes with no progress output. The 2,938-constraint circuit compiled in 1.5 s and the Groth16 setup took about a minute.
*Suggestion:* show elapsed time or a spinner during snarkjs steps; offer to download a published BLS12-381 ptau; say up front that the first run is slow.

**7. 🟢 `--embed-vk` and ceremony guardrails.**
`ctg zk build main --embed-vk` generated a correct `vk.rs` first time, with clear warnings that a new key requires `ctg upgrade`. `ceremony.json` records that the setup is a dev ceremony, and mainnet is blocked for dev-ceremony verifiers. These are good defaults.

**8. 🟢 `ctg zk prove` is fast and predictable.** About 11 s per proof; output paths are printed and stable (`.artifacts/zk/main/proof.json`), which made scripting easy.

## Contract and deployment

**9. 🟠 Public-input aliasing is easy to miss in the starter verifier.**
`Bls12381Fr::from(U256)` reduces modulo `r` silently. The starter's `verify_proof` takes `Vec<Fr>`, so any app that stores a public input (nullifiers!) has to range-check it, or `x + r` gives a second valid ballot.
*Suggestion:* note this in the zk-starter README, or add a `require_canonical` helper next to `verify_proof`.

**10. 🟡 Using Soroban's Poseidon host function needs undocumented setup.**
`poseidon_permutation` is behind the `hazmat-crypto` feature of `soroban-sdk`, and needs the full MDS and round-constant tables passed in. The only BLS12-381 parameters I found were in `soroban-env-host`'s test suite. Caatinga's template pins `curve: "bls12381"` (correct for Soroban), but circomlib's Poseidon targets BN254, so a Caatinga ZK user who wants Merkle trees hits this immediately.
*Suggestion:* a `ctg zk` template or library with BLS12-381 Poseidon in circom + Rust (like `params/` and `circuits/lib/` in this repo) would make membership circuits a one-liner.

**11. 🟢 `ctg build` / `ctg deploy`** worked first time, including constructor args (`deployArgs: { admin: "${source.address}" }`). `caatinga.artifacts.json` records contract ID, WASM hash, rustc version and resolved constructor args: good deployment hygiene.

**12. 🟡 Version warning noise.** Every command prints `Stellar CLI 30.0.1 is newer than the last-tested 28.0.0` twice.

## Invoking

**13. 🟠 `ctg invoke` mistakes numbers for identity aliases.**
`ctg invoke verifier.add_member -- --commitment 4883…9640` (a `U256`) fails with `CAATINGA_ADDRESS_ALIAS_UNRESOLVED: Method arg "commitment" looks like a CLI identity alias`.
*Workaround:* `--no-resolve-aliases`.
*Suggestion:* resolve aliases only for arguments whose contract-spec type is `Address`.

**14. 🟡 `ctg invoke` output is hard to script.**
The return value is printed as `ℹ <json>` among other `ℹ` lines, and the **transaction hash is not printed**, so there is no explorer link for successful writes.
*Suggestion:* `--json` output with `{ result, txHash, ledger }`.

**15. 🟡 `ctg invoke` can't show an on-ledger failure.**
Invalid proofs fail in simulation, so they never reach the ledger. That is the right default, but proving "rejected on-chain" for this challenge needed a separate `@stellar/stellar-sdk` path that reuses a valid ballot's footprint ([`submitFailingVote`](../scripts/lib/chain.mjs)).
*Suggestion:* `ctg invoke --force-submit` for demos and tests.

**16. 🟡 `@caatinga/cli`'s `exports` only defines `import`**, so `require.resolve("@caatinga/cli")` fails when scripts want to call the CLI directly. Used `import.meta.resolve` instead.

**17. 🟢 `ctg zk invoke main --embed-vk`** verified the last proof against the deployed contract with no extra arguments, and `ctg doctor` gave a correct, readable summary (deploy coverage, protocol check for ZK verification: testnet 30 ≥ 27).

## Environment

**18. 🔴 Windows Smart App Control blocked `rustc`, cargo build scripts and the Stellar CLI binary** (Code Integrity events 3077/3033). Contract builds failed with `failed to run custom build command`. It was resolved only by turning Smart App Control off.
*Suggestion for `ctg doctor`:* on Windows, detect Smart App Control (`VerifiedAndReputablePolicyState`) and warn, because the resulting cargo errors don't point at the cause.

## Summary

Once circom ran, the Caatinga ZK path (`zk init → zk build --embed-vk → zk prove → build → deploy → zk invoke`) was coherent, and its safety rails (dev-ceremony tracking, embedded VK warnings, artifact records) are thoughtful. Most of the time went to Windows support (#3–#5) and to building a BLS12-381-compatible hash (#10). Fixing #4 and pinning a Windows circom would remove most of the friction.
