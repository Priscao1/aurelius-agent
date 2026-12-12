import { appendFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { ROOT, POLICY, NET } from "./config.mjs";

const LEDGER = join(ROOT, "data", "ledger.jsonl");

export function record(entry) {
  mkdirSync(join(ROOT, "data"), { recursive: true });
  appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), network: NET.name, ...entry }) + "\n");
}

export function ledger() {
  if (!existsSync(LEDGER)) return [];
  return readFileSync(LEDGER, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function spentTodayUsd() {
  const today = new Date().toISOString().slice(0, 10);
  return ledger()
    .filter((e) => e.direction === "out" && e.status === "ok" && e.network === NET.name && e.at.startsWith(today))
    .reduce((s, e) => s + Number(e.usd || 0), 0);
}

/** Throws if a payment would break the policy; asks for confirmation above the threshold. */
export async function guard({ usd, tokenSymbol, to, yes = false }) {
  if (!POLICY.allowedTokens.includes(tokenSymbol)) throw new Error(`Policy: token ${tokenSymbol} not allowed.`);
  if (to && POLICY.blockedAddresses.map((a) => a.toLowerCase()).includes(to.toLowerCase()))
    throw new Error(`Policy: ${to} is blocked.`);
  if (usd > POLICY.maxPerPaymentUsd) throw new Error(`Policy: $${usd} exceeds max per payment ($${POLICY.maxPerPaymentUsd}).`);
  const spent = spentTodayUsd();
  if (spent + usd > POLICY.dailyCapUsd)
    throw new Error(`Policy: daily cap $${POLICY.dailyCapUsd} would be exceeded (spent today $${spent.toFixed(4)}).`);
  if (usd > POLICY.requireConfirmAboveUsd && !yes) {
    if (!process.stdin.isTTY) throw new Error(`Payment of $${usd} needs confirmation; rerun with --yes.`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ans = await rl.question(`Aurelius will pay $${usd} ${tokenSymbol}${to ? ` to ${to}` : ""} on ${NET.name}. Proceed? (y/N) `);
    rl.close();
    if (!/^y(es)?$/i.test(ans.trim())) throw new Error("Cancelled by owner.");
  }
}
