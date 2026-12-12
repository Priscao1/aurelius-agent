#!/usr/bin/env node
import { parseArgs } from "node:util";
import { NET, ENV, PERSONA, POLICY, txUrl, addrUrl } from "../src/config.mjs";

const { positionals, values: o } = parseArgs({
  allowPositionals: true,
  options: {
    token: { type: "string", default: "USDC" },
    memo: { type: "string", default: "" },
    body: { type: "string" },
    rate: { type: "string" },
    tag: { type: "string", default: "starred" },
    yes: { type: "boolean", short: "y", default: false },
    "export-key": { type: "boolean", default: false },
  },
});
const [cmd, ...args] = positionals;
const j = (x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
const need = (v, usage) => { if (v === undefined) { console.error(`usage: aurelius ${usage}`); process.exit(1); } return v; };

const commands = {
  async whoami() {
    const { account } = await import("../src/wallet.mjs");
    const { loadState } = await import("../src/state.mjs");
    const a = account().address;
    console.log(`${PERSONA.name} ${PERSONA.epithet} — "${PERSONA.motto}"`);
    console.log(`network : ${NET.name} (${NET.caip2})`);
    console.log(`wallet  : ${a}  ${addrUrl(a)}`);
    console.log(`state   : ${j(loadState())}`);
  },

  async balance() {
    const { balances } = await import("../src/wallet.mjs");
    console.log(j(await balances()));
  },

  async check() {
    const { account, publicClient, balances } = await import("../src/wallet.mjs");
    const a = account().address;
    const chainId = await publicClient.getChainId();
    const code = await publicClient.getCode({ address: NET.identityRegistry });
    const b = await balances();
    console.log(`✔ key loaded → ${a}`);
    console.log(`${chainId === NET.chain.id ? "✔" : "✘"} RPC chainId ${chainId} (${NET.name})`);
    console.log(`${code ? "✔" : "✘"} ERC-8004 IdentityRegistry at ${NET.identityRegistry}`);
    console.log(`${Number(b.CELO) > 0 || ENV.payGasInUsdc ? "✔" : "!"} gas: ${b.CELO} CELO${NET.name === "testnet" ? "  (faucet: https://faucet.celo.org/celo-sepolia)" : ""}`);
    console.log(`  USDC: ${b.USDC}${NET.name === "testnet" ? "  (faucet: https://faucet.circle.com → Celo Sepolia)" : ""}`);
    console.log(`${ENV.x402ApiKey ? "✔" : "!"} X402_API_KEY ${ENV.x402ApiKey ? "set" : "missing (only needed to sell)"}`);
    console.log(`${ENV.publicUrl ? "✔" : "!"} AGENT_PUBLIC_URL ${ENV.publicUrl || "not set (registration will list no web/A2A endpoint)"}`);
    console.log(`policy: max $${POLICY.maxPerPaymentUsd}/payment, $${POLICY.dailyCapUsd}/day`);
  },

  async card() {
    const { account } = await import("../src/wallet.mjs");
    const { registrationFile, agentCard } = await import("../src/identity.mjs");
    const { loadState } = await import("../src/state.mjs");
    const { agentId } = loadState();
    const a = account().address;
    const file = registrationFile({ agentId, wallet: a });
    console.log("── ERC-8004 registration file ──\n" + j({ ...file, image: file.image.slice(0, 48) + "…" }));
    console.log("── A2A agent card ──\n" + j(agentCard({ address: a, agentId })));
  },

  async register() {
    const { loadState, saveState } = await import("../src/state.mjs");
    const s = loadState();
    if (s.agentId && !o.yes) return console.log(`Already registered on ${NET.name} as agent #${s.agentId}. Use update-uri, or --yes to mint another.`);
    const { register, updateUri } = await import("../src/erc8004.mjs");
    console.log(`Registering ${PERSONA.name} in the ERC-8004 IdentityRegistry on ${NET.name}…`);
    const { agentId, hash } = await register();
    saveState({ agentId: agentId.toString(), registerTx: hash });
    console.log(`✔ agent #${agentId}  ${txUrl(hash)}`);
    const u = await updateUri(agentId);
    console.log(`✔ registration file now carries its agentId  ${txUrl(u.hash)}`);
    console.log(`View: https://www.8004scan.io/agents/${NET.name === "mainnet" ? "celo" : "celo-sepolia"}/${agentId}`);
  },

  async "update-uri"() {
    const { loadState } = await import("../src/state.mjs");
    const { updateUri } = await import("../src/erc8004.mjs");
    const id = need(args[0] ?? loadState().agentId, "update-uri [agentId]");
    const { hash } = await updateUri(id);
    console.log(`✔ agentURI updated  ${txUrl(hash)}`);
  },

  async resolve() {
    const { resolveAgent } = await import("../src/erc8004.mjs");
    const r = await resolveAgent(need(args[0], "resolve <agentId>"));
    if (r.file?.image?.startsWith("data:")) r.file.image = r.file.image.slice(0, 40) + "…";
    delete r.uri;
    console.log(j(r));
  },

  async reputation() {
    const { reputationSummary } = await import("../src/erc8004.mjs");
    const { loadState } = await import("../src/state.mjs");
    console.log(j(await reputationSummary(need(args[0] ?? loadState().agentId, "reputation [agentId]"))));
  },

  async pay() {
    const { pay } = await import("../src/pay.mjs");
    const to = need(args[0], "pay <0xAddress|agent:ID> <amount> [--token USDC|USDT] [--memo text] [--yes]");
    const amount = need(args[1], "pay <to> <amount>");
    const r = await pay({ to, amount, tokenSymbol: o.token, memo: o.memo, yes: o.yes });
    console.log(`✔ paid ${amount} ${o.token} → ${r.to}  ${r.url}`);
  },

  async quote() {
    const { quote } = await import("../src/buyer.mjs");
    console.log(j(await quote(need(args[0], "quote <url>"))));
  },

  async buy() {
    const { buy } = await import("../src/buyer.mjs");
    const url = need(args[0], "buy <url> [--body '{json}'] [--yes]");
    const r = await buy(url, { method: o.body ? "POST" : "GET", body: o.body && JSON.parse(o.body), yes: o.yes });
    console.log(j(r));
  },

  /** Full agent-to-agent flow: resolve agent → read its catalog → buy a service → rate it. */
  async hire() {
    const usage = "hire <agentId> <serviceId> [--body '{json}'] [--rate 0-100] [--yes]";
    const id = need(args[0], usage), serviceId = need(args[1], usage);
    const { resolveAgent, giveFeedback } = await import("../src/erc8004.mjs");
    const { buy } = await import("../src/buyer.mjs");
    const agent = await resolveAgent(id);
    const base = agent.web ?? agent.a2a?.replace(/\/\.well-known\/agent\.json$/, "");
    if (!base) throw new Error(`Agent #${id} publishes no web/A2A endpoint.`);
    console.log(`Hiring ${agent.file?.name ?? `agent #${id}`} at ${base}`);
    const catalog = await fetch(`${base}/catalog`).then((r) => r.json());
    const svc = catalog.services?.find((s) => s.id === serviceId);
    if (!svc) throw new Error(`No service "${serviceId}". Offered: ${catalog.services?.map((s) => s.id).join(", ")}`);
    const r = await buy(base + svc.path, { method: svc.method, body: o.body && JSON.parse(o.body), yes: o.yes, counterparty: id });
    console.log(j(r));
    if (o.rate !== undefined) {
      const f = await giveFeedback(id, o.rate, { tag1: o.tag, tag2: serviceId, endpoint: base + svc.path });
      console.log(`✔ rated agent #${id}: ${o.rate}/100  ${txUrl(f.hash)}`);
    }
  },

  async feedback() {
    const { giveFeedback } = await import("../src/erc8004.mjs");
    const usage = "feedback <agentId> <score 0-100> [--tag starred] [--memo note]";
    const { hash } = await giveFeedback(need(args[0], usage), need(args[1], usage), { tag1: o.tag, note: o.memo });
    console.log(`✔ feedback recorded  ${txUrl(hash)}`);
  },

  async "self-register"() {
    const { selfRegister } = await import("../src/self.mjs");
    await selfRegister({ exportKey: o["export-key"] });
  },

  async serve() {
    const { startServer } = await import("../src/server.mjs");
    startServer();
  },

  async ledger() {
    const { ledger } = await import("../src/policy.mjs");
    console.table(ledger().map(({ at, kind, direction, status, usd, token, to, tx }) => ({ at, kind, direction, status, usd, token, to, tx })));
  },
};

const help = `${PERSONA.name} ${PERSONA.epithet} — agent CLI (${NET.name})
  check                         sanity-check key, RPC, registry, balances
  whoami | balance | card       identity, balances, registration file + A2A card
  register                      mint ERC-8004 identity (then stamps agentId into its URI)
  update-uri [agentId]          refresh on-chain registration file
  self-register [--export-key]  Self Agent ID proof-of-human (scan passport in Self app)
  resolve <agentId>             look up another agent (wallet, endpoints)
  reputation [agentId]          on-chain reputation summary
  pay <0x..|agent:ID> <amt>     direct USDC/USDT payment (--token, --memo, --yes)
  quote <url> | buy <url>       x402: price check / pay for a service (--body for POST)
  hire <agentId> <serviceId>    resolve → catalog → buy → optional --rate 0-100
  feedback <agentId> <score>    leave reputation for an agent
  serve                         sell Aurelius's own services over x402
  ledger                        every exchange Aurelius has made`;

if (!cmd || !commands[cmd]) { console.log(help); process.exit(cmd ? 1 : 0); }
commands[cmd]().catch((e) => { console.error(`✘ ${e.shortMessage || e.message}`); process.exit(1); });
