// Builds camp/rule-evidence.jsonl from the records already in camp/: the corrections, steers, stops
// and retries in signals.jsonl (each follow-up's words judged again by looksLikeCorrection), the
// thumbs-down and rated notes in feedback.jsonl, and the notes kept in memory-log.jsonl
// (evidence.store.ts says which count). Run once by hand, in the outpost's folder; running it
// again adds only what isn't in the log yet.
//
//   npx tsx scripts/rule-evidence-backfill.ts [outpost folder]

import { resolve } from "node:path";

process.chdir(resolve(process.argv[2] ?? "."));
const { backfillEvidence, EVIDENCE_PATH } = await import("../src/stores/evidence.store.ts");
const { looksLikeCorrection } = await import("../src/stores/signals.store.ts");
// Follow-ups are read again with today's test for a correction: older ones were marked by a weaker one.
const added = backfillEvidence(looksLikeCorrection);
const total = Object.values(added).reduce((a, b) => a + b, 0);
console.log(`Added ${total} lines to ${resolve(EVIDENCE_PATH)}: ${Object.entries(added).map(([k, n]) => `${k} ${n}`).join(", ")}`);
