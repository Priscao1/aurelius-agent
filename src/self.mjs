import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, NET } from "./config.mjs";
import { account } from "./wallet.mjs";
import { saveState } from "./state.mjs";

// Self Agent ID — proof-of-human binding (soulbound NFT on Celo). Spec: https://app.ai.self.xyz/api/agent/bootstrap
const API = "https://agent-api.self.xyz";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { token, body, method = body ? "POST" : "GET" } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`Self ${path} → ${res.status}: ${data.error || JSON.stringify(data)}`), { status: res.status });
  return data;
}

/**
 * "linked" mode: the human owner is Aurelius's wallet (same wallet as the ERC-8004 owner).
 * Self generates a separate agent signing key bound to it; export it only with exportKey=true
 * (it is written to self-agent.key, gitignored, never printed).
 */
export async function selfRegister({ exportKey = false } = {}) {
  const humanAddress = account().address;
  const start = await call("/api/agent/register", { body: { mode: "linked", network: NET.selfNetwork, humanAddress } });
  console.log(`\nSelf session open (${NET.selfNetwork}). Scan with the Self app:`);
  console.log(`  QR page : ${start.scanUrl}`);
  console.log(`  Deeplink: ${start.deepLink}`);
  if (start.humanInstructions) console.log(`  ${[].concat(start.humanInstructions).join("\n  ")}`);
  console.log(`  Self agent address: ${start.agentAddress}\n  Waiting for passport proof (session ~30 min)…`);

  let token = start.sessionToken, st;
  for (;;) {
    await sleep(5000);
    try { st = await call("/api/agent/register/status", { token }); }
    catch (e) { if (e.status === 429) { await sleep(10000); continue; } throw e; }
    token = st.sessionToken || token;
    if (st.stage === "completed" || st.stage === "registered") break;
    process.stdout.write(".");
  }
  console.log(`\n✔ Self Agent ID registered: #${st.agentId} (agent ${st.agentAddress})`);
  saveState({ self: { agentId: st.agentId, agentAddress: st.agentAddress, humanAddress, network: NET.selfNetwork } });

  if (exportKey) {
    const ex = await call("/api/agent/register/export", { token, body: {} });
    const file = join(ROOT, `self-agent.${NET.name}.key`);
    writeFileSync(file, ex.privateKey + "\n", { mode: 0o600 });
    console.log(`Self agent key saved to ${file} (gitignored). Keep it private.`);
  }
  return st;
}
