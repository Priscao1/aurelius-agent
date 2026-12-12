import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, NET, ENV, PERSONA } from "./config.mjs";

const b64 = (s) => Buffer.from(s).toString("base64");
export const sigilDataUri = () => `data:image/svg+xml;base64,${b64(readFileSync(join(ROOT, "identity", "sigil.svg"), "utf8"))}`;

/**
 * ERC-8004 registration file (registration-v1). Content-addressed as a data: URI so it
 * can't be swapped after registration. `agentId` is added once known (update-uri).
 */
export function registrationFile({ agentId, wallet } = {}) {
  const services = [];
  if (ENV.publicUrl) {
    services.push({ name: "web", endpoint: ENV.publicUrl });
    services.push({ name: "A2A", endpoint: `${ENV.publicUrl}/.well-known/agent.json`, version: "0.3.0" });
  }
  if (wallet) services.push({ name: "agentWallet", endpoint: `${NET.caip2}:${wallet}` });

  const file = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: PERSONA.name,
    description: `${PERSONA.name} ${PERSONA.epithet}. ${PERSONA.description}`,
    image: sigilDataUri(),
    services,
    x402Support: true,
    active: true,
    supportedTrust: PERSONA.supportedTrust,
  };
  if (agentId !== undefined)
    file.registrations = [{ agentId: Number(agentId), agentRegistry: `${NET.caip2}:${NET.identityRegistry}` }];
  return file;
}

export const toDataUri = (obj) => `data:application/json;base64,${b64(JSON.stringify(obj))}`;

export function parseAgentUri(uri) {
  if (uri.startsWith("data:")) {
    const [meta, body] = uri.split(",", 2);
    return JSON.parse(meta.includes(";base64") ? Buffer.from(body, "base64").toString("utf8") : decodeURIComponent(body));
  }
  return null; // http(s)/ipfs fetched by caller
}

/** A2A agent card served at /.well-known/agent.json */
export function agentCard({ address, agentId }) {
  const url = ENV.publicUrl || `http://localhost:${ENV.port}`;
  return {
    protocolVersion: "0.3.0",
    name: PERSONA.name,
    description: PERSONA.description,
    url: `${url}/a2a`,
    version: PERSONA.version,
    iconUrl: `${url}/sigil.svg`,
    capabilities: { streaming: false },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: PERSONA.skills.map((s) => ({ id: s.id, name: s.name, description: s.description, tags: ["celo", "x402"] })),
    payments: { protocol: "x402", network: NET.caip2, payTo: address, catalog: `${url}/catalog` },
    identity: agentId ? { erc8004: `${NET.caip2}:${NET.identityRegistry}`, agentId } : undefined,
  };
}
