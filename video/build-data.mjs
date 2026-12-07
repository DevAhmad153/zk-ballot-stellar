// Turns media/demo-run.log (a real `npm run demo` run on testnet) into data.js
// for the stage page. The film replays this exact output.
import { readFileSync, writeFileSync } from "node:fs";

const log = readFileSync(new URL("../media/demo-run.log", import.meta.url), "utf8").split(/\r?\n/);
const contractId = /verifier (C[A-Z0-9]{55})/.exec(log[0])[1];
const fail = log.find((l) => l.includes("FAILED in ledger"));
const failTx = /tx\/([0-9a-f]{64})/.exec(fail)[1];
const failLedger = /ledger (\d+)/.exec(fail)[1];
const pollId = /create_poll\((\d+)/.exec(log.join("\n"))[1];

const lines = [];
for (const raw of log.slice(3)) {
  // Drop explorer URLs from terminal lines: the film shows them as captions.
  const text = raw.replace(/\s+https:\/\/stellar\.expert\S+/, "")
    .replace("off-chain with Caatinga (`ctg zk prove main`)", "off-chain (Groth16 prover)")
    .replace("Caatinga's generic verifier call on the last proof (`ctg zk invoke main --embed-vk`)", "Generic Soroban verifier call on the last proof (`verify_proof_embedded`)");
  let cls = "";
  let event = null;
  if (text.startsWith("▶")) cls = "hd";
  else if (text.includes("✔") && text.includes("rejected on-chain")) { cls = "no"; event = "reject"; }
  else if (text.includes("FAILED in ledger")) { cls = "no"; event = "reject"; }
  else if (text.includes("✔")) cls = "ok";
  else if (text.trim().startsWith("All on-chain")) cls = "ok";
  else cls = "dim";
  const vote = /cast_vote\(\w+, choice (\d)\)/.exec(text);
  if (vote && cls === "ok") event = `vote:${vote[1]}`;
  lines.push({ text, cls, event });
}
while (lines.length && !lines.at(-1).text.trim()) lines.pop();

const data = { contractId, failTx, failLedger, pollId, lines, recordedAt: "6 December 2026" };
writeFileSync(new URL("./data.js", import.meta.url), `window.DATA = ${JSON.stringify(data, null, 1)};\n`);
console.log(`data.js: ${lines.length} lines, ${lines.filter((l) => l.event === "reject").length} rejections, votes ${lines.filter((l) => l.event?.startsWith("vote")).map((l) => l.event)}`);
