import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { celo, celoSepolia } from "viem/chains";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));

// Verified addresses (docs.celo.org / x402.celo.org/api/config / Blockscout, Nov 2026).
const NETWORKS = {
  mainnet: {
    chain: celo,
    caip2: "eip155:42220",
    rpc: "https://forno.celo.org",
    explorer: "https://celoscan.io",
    identityRegistry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
    reputationRegistry: "0x8004BAa17C55a88189AE136b182e5fdA19dE9b63",
    facilitator: "https://api.x402.celo.org",
    selfNetwork: "mainnet",
    tokens: {
      USDC: { address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", decimals: 6, eip712: { name: "USDC", version: "2" } },
      USDT: { address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", decimals: 6, eip712: { name: "Tether USD", version: "1" } },
    },
    usdcFeeAdapter: "0x2F25deB3848C207fc8E0c34035B3Ba7fC157602B",
  },
  testnet: {
    chain: celoSepolia,
    caip2: "eip155:11142220",
    rpc: "https://forno.celo-sepolia.celo-testnet.org",
    explorer: "https://celo-sepolia.blockscout.com",
    identityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e",
    reputationRegistry: "0x8004B663056A597Dffe9eCcC1965A193B7388713",
    facilitator: "https://api.x402.sepolia.celo.org",
    selfNetwork: "testnet",
    tokens: {
      USDC: { address: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", decimals: 6, eip712: { name: "USDC", version: "2" } },
    },
    usdcFeeAdapter: null,
  },
};

const networkName = (process.env.NETWORK || "testnet").toLowerCase();
if (!NETWORKS[networkName]) throw new Error(`NETWORK must be "testnet" or "mainnet", got "${networkName}"`);

export const NET = { name: networkName, ...NETWORKS[networkName], rpc: process.env.RPC_URL || NETWORKS[networkName].rpc };

export const ENV = {
  publicUrl: (process.env.AGENT_PUBLIC_URL || "").replace(/\/$/, ""),
  port: Number(process.env.PORT || 4020),
  x402ApiKey: process.env.X402_API_KEY || "",
  payGasInUsdc: process.env.PAY_GAS_IN_USDC === "true",
  attributionCode: process.env.ATTRIBUTION_CODE || "aurelius",
};

export const PERSONA = readJson("identity/aurelius.json");
export const POLICY = readJson("policy.json");
export const IDENTITY_ABI = readJson("abi/IdentityRegistry.json");
export const REPUTATION_ABI = readJson("abi/ReputationRegistry.json");

export const token = (symbol = "USDC") => {
  const t = NET.tokens[symbol.toUpperCase()];
  if (!t) throw new Error(`${symbol} is not available on ${NET.name}. Available: ${Object.keys(NET.tokens).join(", ")}`);
  return { symbol: symbol.toUpperCase(), ...t };
};

export const txUrl = (hash) => `${NET.explorer}/tx/${hash}`;
export const addrUrl = (a) => `${NET.explorer}/address/${a}`;
