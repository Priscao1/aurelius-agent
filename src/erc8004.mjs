import { parseEventLogs, zeroAddress, keccak256, toHex } from "viem";
import { NET, IDENTITY_ABI, REPUTATION_ABI, txUrl } from "./config.mjs";
import { account, publicClient, walletClient, feeFields } from "./wallet.mjs";
import { registrationFile, toDataUri, parseAgentUri } from "./identity.mjs";
import { tag } from "./tag.mjs";

const idReg = { address: NET.identityRegistry, abi: IDENTITY_ABI };
const repReg = { address: NET.reputationRegistry, abi: REPUTATION_ABI };

async function send(contract, functionName, args) {
  const hash = await walletClient().writeContract({ ...contract, functionName, args, dataSuffix: tag(), ...feeFields() });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${functionName} reverted: ${txUrl(hash)}`);
  return { hash, receipt };
}

/** Mint the agent's ERC-8004 identity NFT. Returns agentId. */
export async function register() {
  const me = account().address;
  const uri = toDataUri(registrationFile({ wallet: me }));
  const { hash, receipt } = await send(idReg, "register", [uri]);
  const [ev] = parseEventLogs({ abi: IDENTITY_ABI, logs: receipt.logs, eventName: "Registered" });
  if (!ev) throw new Error(`Registered event not found in ${txUrl(hash)}`);
  return { agentId: ev.args.agentId, hash };
}

/** Rewrite the registration file to include its own agentId (+ current endpoints). */
export async function updateUri(agentId) {
  const uri = toDataUri(registrationFile({ agentId, wallet: account().address }));
  return send(idReg, "setAgentURI", [BigInt(agentId), uri]);
}

/** Look up another agent: owner, payment wallet, registration file. */
export async function resolveAgent(agentId) {
  const id = BigInt(agentId);
  const [owner, wallet, uri] = await Promise.all([
    publicClient.readContract({ ...idReg, functionName: "ownerOf", args: [id] }),
    publicClient.readContract({ ...idReg, functionName: "getAgentWallet", args: [id] }).catch(() => zeroAddress),
    publicClient.readContract({ ...idReg, functionName: "tokenURI", args: [id] }),
  ]);
  let file = parseAgentUri(uri);
  if (!file && /^https?:/.test(uri)) file = await fetch(uri).then((r) => r.json()).catch(() => null);
  if (!file && uri.startsWith("ipfs://")) file = await fetch(`https://ipfs.io/ipfs/${uri.slice(7)}`).then((r) => r.json()).catch(() => null);
  const payTo = wallet && wallet !== zeroAddress ? wallet : owner;
  const endpoint = (name) => file?.services?.find((s) => s.name?.toLowerCase() === name.toLowerCase())?.endpoint;
  return { agentId: id, owner, wallet: payTo, uri, file, web: endpoint("web"), a2a: endpoint("A2A") };
}

/** Leave on-chain reputation for a counterparty agent (0–100 score). */
export async function giveFeedback(agentId, score, { tag1 = "starred", tag2 = "", endpoint = "", note = "" } = {}) {
  const value = BigInt(Math.round(Number(score)));
  const feedbackHash = note ? keccak256(toHex(note)) : `0x${"0".repeat(64)}`;
  return send(repReg, "giveFeedback", [BigInt(agentId), value, 0, tag1, tag2, endpoint, "", feedbackHash]);
}

export async function reputationSummary(agentId) {
  const id = BigInt(agentId);
  const clients = await publicClient.readContract({ ...repReg, functionName: "getClients", args: [id] });
  if (!clients.length) return { count: 0n, value: 0n, decimals: 0 };
  const [count, value, decimals] = await publicClient.readContract({
    ...repReg, functionName: "getSummary", args: [id, clients, "", ""],
  });
  return { count, value, decimals, clients };
}
