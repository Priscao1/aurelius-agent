import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { formatUnits, getAddress } from "viem";
import { NET, POLICY, txUrl } from "./config.mjs";
import { account } from "./wallet.mjs";
import { guard, record } from "./policy.mjs";

const decodeHeader = (v) => (v ? JSON.parse(Buffer.from(v, "base64").toString("utf8")) : null);

let _payFetch;
function payFetch() {
  if (_payFetch) return _payFetch;
  const client = new x402Client();
  client.setSpendControls({
    allowedAssets: Object.values(NET.tokens).map((t) => ({
      network: NET.caip2, asset: getAddress(t.address),
      maxAmountPerPayment: String(Math.round(POLICY.maxPerPaymentUsd * 10 ** t.decimals)),
    })),
    maxAmountPerPayment: `$${POLICY.maxPerPaymentUsd}`,
  });
  client.register("eip155:*", new ExactEvmScheme(account(), { rpcUrl: NET.rpc }));
  _payFetch = wrapFetchWithPayment(fetch, client);
  return _payFetch;
}

/** Ask a service for its price without paying. */
export async function quote(url, init = {}) {
  const res = await fetch(url, init);
  if (res.status !== 402) return { free: true, status: res.status };
  const req = decodeHeader(res.headers.get("payment-required"));
  const offer = req?.accepts?.find((a) => a.network === NET.caip2) ?? req?.accepts?.[0];
  if (!offer) throw new Error("402 without readable payment requirements.");
  const known = Object.entries(NET.tokens).find(([, t]) => t.address.toLowerCase() === offer.asset.toLowerCase());
  if (!known) throw new Error(`Seller wants unknown asset ${offer.asset} on ${offer.network}.`);
  const [symbol, t] = known;
  return { free: false, offer, symbol, usd: Number(formatUnits(BigInt(offer.amount), t.decimals)), payTo: offer.payTo, description: req.resource?.description };
}

/** Buy an x402 service: quote → policy check → sign & pay → record. */
export async function buy(url, { method = "GET", body, yes = false, counterparty } = {}) {
  const init = { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined };
  const q = await quote(url, init);
  if (q.free) {
    const res = await fetch(url, init);
    return { paid: false, status: res.status, data: await res.json().catch(() => res.text()) };
  }
  if (q.offer.network !== NET.caip2) throw new Error(`Seller is on ${q.offer.network}, agent is on ${NET.caip2}.`);
  console.log(`Quote: $${q.usd} ${q.symbol} → ${q.payTo}${q.description ? ` (${q.description})` : ""}`);
  await guard({ usd: q.usd, tokenSymbol: q.symbol, to: q.payTo, yes });

  const res = await payFetch()(url, init);
  const settle = decodeHeader(res.headers.get("payment-response") || res.headers.get("x-payment-response"));
  const ok = res.ok && settle?.success !== false;
  const tx = settle?.transaction;
  record({ kind: "x402-buy", direction: "out", status: ok ? "ok" : "failed", url, to: q.payTo, token: q.symbol, usd: q.usd, tx, counterparty });
  const data = await res.json().catch(() => null);
  if (!ok) throw new Error(`Purchase failed (${res.status}): ${JSON.stringify(data ?? settle)}`);
  return { paid: true, usd: q.usd, tx, url: tx ? txUrl(tx) : undefined, data };
}
