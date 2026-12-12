import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, NET } from "./config.mjs";

// Per-network public state (agentId, self agent id). Not secret, but kept out of git.
const FILE = () => join(ROOT, "data", `state.${NET.name}.json`);

export function loadState() {
  return existsSync(FILE()) ? JSON.parse(readFileSync(FILE(), "utf8")) : {};
}
export function saveState(patch) {
  mkdirSync(join(ROOT, "data"), { recursive: true });
  const next = { ...loadState(), ...patch };
  writeFileSync(FILE(), JSON.stringify(next, null, 2));
  return next;
}
