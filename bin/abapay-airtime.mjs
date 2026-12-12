#!/usr/bin/env node
// Buy MTN airtime from AbaPay over x402 on Celo, with every request signed by Aurelius's Self Agent ID key.
// usage: node bin/abapay-airtime.mjs <number> [--naira 100] [--token USDC] [--cap 0.20] [--probe]
//   --probe  send only the unpaid first request and print the 402 quote (no money moves)
import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { keccak256, toBytes, toHex, erc20Abi, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT, NET } from "../src/config.mjs";
import { account, publicClient } from "../src/wallet.mjs";
import { record } from "../src/policy.mjs";

const URL_ = "https://agents.abapays.com/api/pay/x402";
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const number = args.find((a) => /^\+?\d{10,14}$/.test(a));
if (!number) { console.error("usage: node bin/abapay-airtime.mjs <nigerian number> [--naira 100] [--token USDC] [--cap 0.20] [--probe]"); process.exit(1); }
const naira = Number(opt("naira", "100"));
const tokenSym = opt("token", "USDC");
const capUsd = Number(opt("cap", "0.20"));
const probe = args.includes("--probe");
if (NET.name !== "mainnet") throw new Error("AbaPay x402 is Celo mainnet only");

const payer = account();
let selfPk = readFileSync(join(ROOT, `self-agent.${NET.name}.key`), "utf8").trim();
if (!selfPk.startsWith("0x")) selfPk = `0x${selfPk}`;
const selfAgent = privateKeyToAccount(selfPk);

const body = JSON.stringify({
  serviceID: "mtn", serviceCategory: "AIRTIME", network: "MTN", billersCode: number,
  nairaAmount: naira, token: tokenSym, blockchain: "CELO", wallet_address: payer.address,
});

// Fresh Self Agent ID signature per request: keccak256(ts + METHOD + path + keccak256(body)), EIP-191.
async function selfHeaders() {
  const ts = String(Date.now());
  const digest = keccak256(toBytes(ts + "POST" + new URL(URL_).pathname + keccak256(toBytes(body))));
  return {
    "x-self-agent-address": selfAgent.address,
    "x-self-agent-timestamp": ts,
    "x-self-agent-signature": await selfAgent.signMessage({ message: { raw: digest } }),
  };
}

async function post(extra = {}) {
  const res = await fetch(URL_, {
    method: "POST",
    headers: { "content-type": "application/json", "x-agent-name": "Aurelius", "x-agent-id": "10075", ...(await selfHeaders()), ...extra },
    body,
  });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

// 1) unpaid request → 402 quote
const first = await post();
console.log(`first request → HTTP ${first.res.status}  self-agent header: ${first.res.headers.get("x-abapay-self-agent")}`);
if (first.res.status !== 402) { console.log(JSON.stringify(first.json, null, 2)); process.exit(1); }
const req = first.json.accepts?.[0];
if (!req) { console.log(JSON.stringify(first.json, null, 2)); throw new Error("402 had no accepts[0]"); }
const rawAmount = BigInt(req.maxAmountRequired ?? req.amount ?? req.price ?? 0);
if (!rawAmount) { console.log(JSON.stringify(first.json, null, 2)); throw new Error("could not find the price in the 402 response"); }
if (req.network !== "eip155:42220" && req.network !== "celo") throw new Error(`unexpected network ${req.network}`);
const decimals = await publicClient.readContract({ address: req.asset, abi: erc20Abi, functionName: "decimals" });
const symbol = await publicClient.readContract({ address: req.asset, abi: erc20Abi, functionName: "symbol" });
const usd = Number(formatUnits(rawAmount, decimals));
const bal = await publicClient.readContract({ address: req.asset, abi: erc20Abi, functionName: "balanceOf", args: [payer.address] });
console.log(`quote: ${formatUnits(rawAmount, decimals)} ${symbol} (${req.asset}) → ${req.payTo}   balance ${formatUnits(bal, decimals)} ${symbol}`);
if (probe) { console.log(JSON.stringify(first.json, null, 2)); process.exit(0); }
if (usd > capUsd) throw new Error(`price $${usd} exceeds the $${capUsd} cap — not paying`);
if (bal < rawAmount) throw new Error(`insufficient ${symbol}: need ${formatUnits(rawAmount, decimals)}, have ${formatUnits(bal, decimals)}`);

// 2) EIP-3009 transferWithAuthorization, signed by the paying wallet
const now = Math.floor(Date.now() / 1000);
const authorization = {
  from: payer.address, to: req.payTo, value: rawAmount.toString(),
  validAfter: String(now - 60), validBefore: String(now + Math.min(Number(req.maxTimeoutSeconds || 600), 600)),
  nonce: toHex(randomBytes(32)),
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
const version = first.json.x402Version ?? 1;
const payment = version >= 2
  ? { x402Version: version, resource: { url: req.resource || URL_, description: req.description, mimeType: req.mimeType }, accepted: req, payload: { signature, authorization } }
  : { x402Version: version, scheme: req.scheme || "exact", network: req.network, payload: { signature, authorization } };

// 3) paid retry, same body, fresh Self signature
const paid = await post({ "x-payment": Buffer.from(JSON.stringify(payment)).toString("base64") });
const j = paid.json;
console.log(`paid request → HTTP ${paid.res.status}  self-agent header: ${paid.res.headers.get("x-abapay-self-agent")}`);
console.log(JSON.stringify(j, null, 2));
record({ kind: "x402-buy", direction: "out", status: j.status || String(paid.res.status), usd, token: symbol, to: req.payTo, tx: j.tx_hash, memo: `AbaPay MTN airtime ₦${naira}`, self_agent: j.self_agent?.status });
console.log(`\ntx_hash: ${j.tx_hash ?? "(none)"}   self_agent.status: ${j.self_agent?.status ?? "(none)"}`);
if (j.tx_hash) console.log(`${NET.explorer}/tx/${j.tx_hash}`);
