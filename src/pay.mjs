import { erc20Abi, parseUnits, getAddress, isAddress } from "viem";
import { token, txUrl } from "./config.mjs";
import { publicClient, walletClient, feeFields } from "./wallet.mjs";
import { guard, record } from "./policy.mjs";
import { resolveAgent } from "./erc8004.mjs";
import { tag } from "./tag.mjs";

/**
 * Direct agent-to-agent payment. `to` is an address or "agent:<id>" (ERC-8004 lookup).
 */
export async function pay({ to, amount, tokenSymbol = "USDC", memo = "", yes = false }) {
  let recipient = to, agentId;
  if (/^agent:\d+$/i.test(to)) {
    agentId = to.split(":")[1];
    const a = await resolveAgent(agentId);
    recipient = a.wallet;
    console.log(`Resolved agent #${agentId} (${a.file?.name ?? "unnamed"}) → ${recipient}`);
  }
  if (!isAddress(recipient)) throw new Error(`Bad recipient: ${to}`);
  recipient = getAddress(recipient);

  const t = token(tokenSymbol);
  const usd = Number(amount);
  await guard({ usd, tokenSymbol: t.symbol, to: recipient, yes });

  const hash = await walletClient().writeContract({
    address: t.address, abi: erc20Abi, functionName: "transfer",
    args: [recipient, parseUnits(String(amount), t.decimals)],
    dataSuffix: tag(), ...feeFields(),
  });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  const status = r.status === "success" ? "ok" : "reverted";
  record({ kind: "pay", direction: "out", status, to: recipient, agentId, token: t.symbol, amount: String(amount), usd, memo, tx: hash });
  if (status !== "ok") throw new Error(`Transfer reverted: ${txUrl(hash)}`);
  return { hash, url: txUrl(hash), to: recipient };
}
