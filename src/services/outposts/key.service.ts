// The camp's key as this server holds it (kept between starts: campToken in signin.service.ts), and
// whether what a request gave is that key.

import { sameSecret } from "../../utils/hash.js";
import { campToken } from "./signin.service.js";
import { registerSecret } from "../../utils/redact.js";
import { proofChecker } from "../../utils/keyedask.js";

export const TOKEN = campToken();
// It's a plain hex string no credential pattern knows, so the redactor is told its value: it never
// reaches the feed, transcripts or error log in the clear.
registerSecret(TOKEN, "camp-token");

// Is this the camp's key? Compared in constant time, so how long a wrong one takes says nothing
// about how much of it was right.
export const isKey = (given: unknown): boolean => sameSecret(given, TOKEN);

// A tool on this machine (npm run outpost -- link, the star chart) asks with a proof that it holds
// the key instead of the key (utils/keyedask.ts), so whatever has taken the port is never sent it.
// Each proof once, and none made before this start.
export const PROOF_HEADER = "x-camp-proof";
export const checkProof = proofChecker(() => TOKEN);
