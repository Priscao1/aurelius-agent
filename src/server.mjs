import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { getAddress, parseUnits } from "viem";
import { ROOT, NET, ENV, PERSONA, POLICY, token } from "./config.mjs";
import { account, publicClient } from "./wallet.mjs";
import { agentCard } from "./identity.mjs";
import { loadState } from "./state.mjs";
import { record } from "./policy.mjs";

/** Aurelius's own paid services (the "sell" side of agent-to-agent commerce). */
export function startServer() {
  if (!ENV.x402ApiKey) throw new Error("X402_API_KEY is required to sell services. Get one at https://x402.celo.org (testnet credits are free).");
  const me = account();
  const usdc = token("USDC");
  const { agentId } = loadState();

  const facilitator = new HTTPFacilitatorClient({
    url: NET.facilitator,
    createAuthHeaders: async () => {
      const h = { "X-API-Key": ENV.x402ApiKey };
      return { verify: h, settle: h, supported: h };
    },
  });
  const resourceServer = new x402ResourceServer(facilitator);
  resourceServer.register("eip155:*", new ExactEvmScheme());

  const price = (usd) => ({
    amount: parseUnits(String(usd), usdc.decimals).toString(),
    asset: getAddress(usdc.address),
    extra: usdc.eip712,
  });
  const catalog = {
    "GET /services/pulse": { skill: "pulse", usd: POLICY.sellPrices.pulse, description: "Celo Pulse — live network snapshot" },
    "POST /services/seal": { skill: "seal", usd: POLICY.sellPrices.seal, description: "Notary Seal — Aurelius signs your statement" },
  };
  const routes = Object.fromEntries(Object.entries(catalog).map(([route, s]) => [route, {
    accepts: [{ scheme: "exact", network: NET.caip2, payTo: me.address, price: price(s.usd) }],
    description: s.description,
    mimeType: "application/json",
  }]));

  const app = new Hono();

  // Free discovery endpoints (other agents read these before buying)
  app.get("/", (c) => c.json({ agent: `${PERSONA.name} ${PERSONA.epithet}`, motto: PERSONA.motto, network: NET.caip2, address: me.address, agentId, catalog: "/catalog", card: "/.well-known/agent.json" }));
  app.get("/.well-known/agent.json", (c) => c.json(agentCard({ address: me.address, agentId })));
  app.get("/sigil.svg", (c) => c.body(readFileSync(join(ROOT, "identity", "sigil.svg")), 200, { "content-type": "image/svg+xml" }));
  app.get("/catalog", (c) => c.json({
    seller: PERSONA.name, payTo: me.address, network: NET.caip2, asset: usdc.symbol,
    services: Object.entries(catalog).map(([route, s]) => {
      const [method, path] = route.split(" ");
      return { id: s.skill, method, path, priceUsd: s.usd, description: s.description };
    }),
  }));

  app.use(paymentMiddleware(routes, resourceServer));

  // Paid services
  app.get("/services/pulse", async (c) => {
    const [block, gasPrice] = await Promise.all([publicClient.getBlock(), publicClient.getGasPrice()]);
    record({ kind: "x402-sell", direction: "in", status: "ok", service: "pulse", usd: Number(POLICY.sellPrices.pulse) });
    return c.json({ by: PERSONA.name, network: NET.caip2, block: Number(block.number), timestamp: Number(block.timestamp), gasPriceWei: gasPrice.toString(), txCount: block.transactions.length });
  });
  app.post("/services/seal", async (c) => {
    const { statement } = await c.req.json().catch(() => ({}));
    if (!statement || typeof statement !== "string" || statement.length > 2000) return c.json({ error: "Send JSON { statement: string (≤2000 chars) }" }, 400);
    const sealedAt = new Date().toISOString();
    const message = `${PERSONA.name} seals, at ${sealedAt} on ${NET.caip2}${agentId ? ` (ERC-8004 agent #${agentId})` : ""}:\n${statement}`;
    const signature = await me.signMessage({ message });
    record({ kind: "x402-sell", direction: "in", status: "ok", service: "seal", usd: Number(POLICY.sellPrices.seal) });
    return c.json({ by: PERSONA.name, signer: me.address, message, signature, verify: "viem.verifyMessage({ address: signer, message, signature })" });
  });

  serve({ fetch: app.fetch, port: ENV.port }, (info) => {
    console.log(`${PERSONA.name} is open for business on http://localhost:${info.port}  (${NET.name}, payTo ${me.address})`);
    console.log(`  catalog: /catalog   card: /.well-known/agent.json`);
  });
}
