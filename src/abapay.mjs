// AbaPay over x402 on Celo, every request signed with Aurelius's Self Agent ID key.
// Docs: https://docs.abapays.com/protocols/x402.md, /start-here/self-agent-id.md
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { keccak256, toBytes, toHex, erc20Abi, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT, NET } from "./config.mjs";
import { account, publicClient } from "./wallet.mjs";

export const ABAPAY_X402 = "https://agents.abapays.com/api/pay/x402";

let _self;
export function selfAgent() {
  if (_self) return _self;
  let pk = readFileSync(join(ROOT, `self-agent.${NET.name}.key`), "utf8").trim();
  if (!pk.startsWith("0x")) pk = `0x${pk}`;
  return (_self = privateKeyToAccount(pk));
}

/** Fresh Self Agent ID headers: EIP-191 over keccak256(ts + METHOD + path + keccak256(body)). */
export async function selfHeaders(url, body, method = "POST") {
  const ts = String(Date.now());
  const u = new URL(url);
  const digest = keccak256(toBytes(ts + method + u.pathname + u.search + keccak256(toBytes(body))));
  const a = selfAgent();
  return { "x-self-agent-address": a.address, "x-self-agent-timestamp": ts, "x-self-agent-signature": await a.signMessage({ message: { raw: digest } }) };
}

async function post(body, extra = {}) {
  const res = await fetch(ABAPAY_X402, {
    method: "POST",
    headers: { "content-type": "application/json", "x-agent-name": "Aurelius", "x-agent-id": "10075", ...(await selfHeaders(ABAPAY_X402, body)), ...extra },
    body,
  });
  return { res, json: await res.json().catch(() => ({})) };
}

/** Unpaid request → parsed 402 quote (no money moves). */
export async function quote(fields) {
  const payer = account();
  const body = JSON.stringify({ blockchain: "CELO", wallet_address: payer.address, ...fields });
  const first = await post(body);
  const out = { body, status: first.res.status, selfHeader: first.res.headers.get("x-abapay-self-agent"), raw: first.json };
  const req = first.json.accepts?.[0];
  if (first.res.status !== 402 || !req) return out;
  const rawAmount = BigInt(req.maxAmountRequired ?? req.amount ?? 0);
  const [decimals, symbol, balance] = await Promise.all([
    publicClient.readContract({ address: req.asset, abi: erc20Abi, functionName: "decimals" }),
    publicClient.readContract({ address: req.asset, abi: erc20Abi, functionName: "symbol" }),
    publicClient.readContract({ address: req.asset, abi: erc20Abi, functionName: "balanceOf", args: [payer.address] }),
  ]);
  return { ...out, req, rawAmount, decimals, symbol, balance, usd: Number(formatUnits(rawAmount, decimals)), x402Version: first.json.x402Version ?? 1 };
}

/** Sign EIP-3009 for exactly the quoted amount and retry the same body with a fresh Self signature. */
export async function pay(q, { capUsd }) {
  const { req, rawAmount, balance, usd, body } = q;
  if (!(usd > 0)) throw new Error("no price in quote");
  if (usd > capUsd) throw new Error(`price $${usd} exceeds cap $${capUsd} — not paying`);
  if (balance < rawAmount) throw new Error(`insufficient ${q.symbol}: need ${formatUnits(rawAmount, q.decimals)}, have ${formatUnits(balance, q.decimals)}`);
  if (req.network !== "eip155:42220") throw new Error(`unexpected network ${req.network}`);
  const payer = account();
  const now = Math.floor(Date.now() / 1000);
  const authorization = {
    from: payer.address, to: req.payTo, value: rawAmount.toString(),
    validAfter: String(now - 60), validBefore: String(now + 600), nonce: toHex(randomBytes(32)),
  };
  const signature = await payer.signTypedData({
    domain: { name: req.extra?.name, version: req.extra?.version || "1", chainId: 42220, verifyingContract: req.asset },
    types: { TransferWithAuthorization: [
      { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
    ] },
    primaryType: "TransferWithAuthorization",
    message: { ...authorization, value: rawAmount, validAfter: BigInt(authorization.validAfter), validBefore: BigInt(authorization.validBefore) },
  });
  const payment = q.x402Version >= 2
    ? { x402Version: q.x402Version, resource: { url: req.resource || ABAPAY_X402, description: req.description, mimeType: req.mimeType }, accepted: req, payload: { signature, authorization } }
    : { x402Version: q.x402Version, scheme: req.scheme || "exact", network: req.network, payload: { signature, authorization } };
  const paid = await post(body, { "x-payment": Buffer.from(JSON.stringify(payment)).toString("base64") });
  return { status: paid.res.status, selfHeader: paid.res.headers.get("x-abapay-self-agent"), json: paid.json };
}

/** Payout status for a bank transfer (signed GET). */
export async function payoutStatus(txHash) {
  const url = `https://agents.abapays.com/api/agent/payout?tx=${txHash}`;
  const res = await fetch(url, { headers: await selfHeaders(url, "", "GET") });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
