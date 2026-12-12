import { toDataSuffix } from "@celo/attribution-tags";
import { ENV } from "./config.mjs";

// ERC-8021 attribution suffix appended to every tx Aurelius sends itself.
let _tag;
export const tag = () => (_tag ??= toDataSuffix(ENV.attributionCode));
