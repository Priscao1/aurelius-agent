import { createPublicClient, createWalletClient, http, erc20Abi, formatEther, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { NET, ENV } from "./config.mjs";

let _account;
export function account() {
  if (_account) return _account;
  let pk = (process.env.AGENT_PRIVATE_KEY || "").trim();
  if (!pk) throw new Error("AGENT_PRIVATE_KEY is not set. Copy .env.example to .env and paste the agent's key.");
  if (!pk.startsWith("0x")) pk = `0x${pk}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error("AGENT_PRIVATE_KEY is not a valid 32-byte hex key.");
  _account = privateKeyToAccount(pk);
  return _account;
}

export const publicClient = createPublicClient({ chain: NET.chain, transport: http(NET.rpc) });

let _wallet;
export function walletClient() {
  _wallet ??= createWalletClient({ account: account(), chain: NET.chain, transport: http(NET.rpc) });
  return _wallet;
}

/** Extra tx fields: pay gas in USDC (CIP-64) via the adapter when enabled on mainnet. */
export function feeFields() {
  if (ENV.payGasInUsdc && NET.usdcFeeAdapter) return { feeCurrency: NET.usdcFeeAdapter };
  return {};
}

export async function balances(address = account().address) {
  const celo = await publicClient.getBalance({ address });
  const out = { CELO: formatEther(celo) };
  for (const [sym, t] of Object.entries(NET.tokens)) {
    const b = await publicClient.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [address] });
    out[sym] = formatUnits(b, t.decimals);
  }
  return out;
}
