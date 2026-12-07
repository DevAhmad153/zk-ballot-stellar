// Thin wrappers around the Caatinga CLI (`ctg invoke` / `ctg read`) plus one
// stellar-sdk path used to land a deliberately failing transaction on-ledger.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as sdk from "@stellar/stellar-sdk";
import { ROOT_DIR } from "./ballot.mjs";

// The package's main entry is the CLI itself (dist/index.js).
const CTG = fileURLToPath(import.meta.resolve("@caatinga/cli"));
export const NETWORK = process.env.CAATINGA_NETWORK ?? "testnet";

export const ERRORS = {
  0: "MalformedVerifyingKey",
  1: "AdminNotSet",
  2: "TreeFull",
  3: "NotAFieldElement",
  4: "PollExists",
  5: "PollNotFound",
  6: "PollClosed",
  7: "InvalidOptionCount",
  8: "InvalidChoice",
  9: "NullifierAlreadyUsed",
  10: "InvalidProof",
  11: "EmptyTree",
};

export function networkConfig() {
  // caatinga.config.ts is TypeScript; the two values we need are simple literals.
  const src = readFileSync(path.join(ROOT_DIR, "caatinga.config.ts"), "utf8");
  const block = src.slice(src.indexOf(`${NETWORK}:`));
  return {
    rpcUrl: /rpcUrl:\s*"([^"]+)"/.exec(block)[1],
    passphrase: /networkPassphrase:\s*"([^"]+)"/.exec(block)[1],
  };
}

export function contractId(name = "verifier") {
  const artifacts = JSON.parse(readFileSync(path.join(ROOT_DIR, "caatinga.artifacts.json"), "utf8"));
  const id = artifacts.networks?.[NETWORK]?.contracts?.[name]?.contractId;
  if (!id) throw new Error(`"${name}" is not deployed on ${NETWORK}: run \`npm run deploy\` first`);
  return id;
}

/** Runs the Caatinga CLI without a shell (no quoting issues on Windows). */
export function ctg(args) {
  try {
    const stdout = execFileSync(process.execPath, [CTG, ...args], {
      cwd: ROOT_DIR,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, stdout, output: stdout };
  } catch (err) {
    const output = `${err.stdout ?? ""}\n${err.stderr ?? ""}`;
    const code = /Error\(Contract, #(\d+)\)/.exec(output)?.[1];
    return { ok: false, output, contractError: code === undefined ? undefined : ERRORS[code] ?? `#${code}` };
  }
}

/** Flattens {name: value} into Stellar CLI `--name value` arguments. */
export function fnArgs(obj) {
  return Object.entries(obj).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)]);
}

export const invoke = (method, args, source) =>
  ctg(["invoke", `verifier.${method}`, "--network", NETWORK, "--source", source, "--no-resolve-aliases", "--", ...fnArgs(args)]);

export const read = (method, args = {}, source) =>
  ctg(["read", `verifier.${method}`, "--network", NETWORK, "--source", source, "--no-resolve-aliases", "--", ...fnArgs(args)]);

/** Last JSON-looking line of a CLI result (the contract's return value; ctg prefixes it with "ℹ"). */
export function lastValue(output) {
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.replace(/^ℹ\s*/, "").trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i]);
    } catch {
      /* keep looking */
    }
  }
  return undefined;
}

/** `ctg invoke` 3.14.1 does not print the transaction hash; kept for when it does. */
export function txHash(output) {
  return /\b([0-9a-f]{64})\b/.exec(output)?.[1];
}

export function identitySecret(alias) {
  return execFileSync("stellar", ["keys", "secret", alias], { encoding: "utf8" }).trim();
}

// ------------------------------------------------- forced on-ledger failure

const scU256 = (v) => sdk.nativeToScVal(BigInt(v), { type: "u256" });
const scU32 = (v) => sdk.nativeToScVal(Number(v), { type: "u32" });
const scProof = (p) =>
  sdk.xdr.ScVal.scvMap(
    ["a", "b", "c"].map(
      (k) =>
        new sdk.xdr.ScMapEntry({
          key: sdk.xdr.ScVal.scvSymbol(k),
          val: sdk.xdr.ScVal.scvBytes(Buffer.from(p[k], "hex")),
        }),
    ),
  );

/**
 * Submits `cast_vote(badArgs)` to the ledger even though preflight would refuse
 * it: the footprint and resources are taken from simulating `goodArgs` (a valid
 * ballot touching the same storage keys). The network then executes the
 * contract, which rejects the proof, and the transaction is recorded as failed.
 */
export async function submitFailingVote({ source, goodArgs, badArgs }) {
  const { rpcUrl, passphrase } = networkConfig();
  const server = new sdk.rpc.Server(rpcUrl);
  const keypair = sdk.Keypair.fromSecret(identitySecret(source));
  const contract = new sdk.Contract(contractId());
  const op = (a) => contract.call("cast_vote", scU32(a.poll_id), scU256(a.nullifier), scU32(a.choice), scProof(a.proof));

  const account = await server.getAccount(keypair.publicKey());
  const simTx = new sdk.TransactionBuilder(account, { fee: "100", networkPassphrase: passphrase })
    .addOperation(op(goodArgs))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(simTx);
  if (sdk.rpc.Api.isSimulationError(sim)) throw new Error(`simulation of the valid ballot failed: ${sim.error}`);

  const data = sim.transactionData.build();
  const res = data.resources();
  res.instructions(Math.ceil(res.instructions() * 1.3));
  const resourceFee = BigInt(sim.minResourceFee) * 2n;
  data.resourceFee(new sdk.xdr.Int64(resourceFee));

  const fresh = await server.getAccount(keypair.publicKey());
  const tx = new sdk.TransactionBuilder(fresh, {
    fee: (resourceFee + 100n).toString(),
    networkPassphrase: passphrase,
  })
    .addOperation(op(badArgs))
    .setSorobanData(data)
    .setTimeout(60)
    .build();
  tx.sign(keypair);

  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") return { hash: sent.hash, status: "REJECTED_BY_RPC" };
  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  let resultCode;
  try {
    resultCode = final.resultXdr.result().results()[0].tr().invokeHostFunctionResult().switch().name;
  } catch {
    /* not an InvokeHostFunction result */
  }
  return { hash: sent.hash, status: final.status, ledger: final.ledger, resultCode };
}
