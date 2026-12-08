// Recall log: logAboutRelevant fits about-you.md into the same aboutRoom(campRules) budget that
// aboutBlock uses, so lines dropped for length aren't logged as used.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("recalllog");
const { logAboutRelevant, readRecalls, RECALL_LOG } = await import("./recalllog.store.ts");
const { ABOUT_MAX, aboutBlock, aboutRoom, writeAbout } = await import("./memlog.store.ts");
const { RULES_PATH, addRule, rulesBlock } = await import("./rules.store.ts");

beforeEach(() => {
  rmSync(RECALL_LOG, { force: true });
  writeFileSync(RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
  writeAbout("");
});

test("logAboutRelevant does not log about-you.md lines dropped past aboutRoom", () => {
  // Build an about-you.md longer than ABOUT_MAX where several older lines all mention "kubernetes"
  // so only the highest-scoring / fitting ones survive fitMemory(text, limit, task), while lower-scoring
  // older ones are dropped.
  const filler = (i: number) => `- 2026-01-${String((i % 28) + 1).padStart(2, "0")} Routine note number ${i}: keep ordinary workspace conventions tidy and predictable across modules.`;
  const matching = Array.from({ length: 12 }, (_, i) =>
    `- 2026-02-${String(i + 1).padStart(2, "0")} Kubernetes cluster rollout policy ${i}: check helm chart values, pod readiness probes, ingress annotations, and namespace quotas before applying manifests.`
  );
  const recent = Array.from({ length: 12 }, (_, i) => filler(i + 1));
  const full = [...matching, ...recent].join("\n");
  assert.ok(full.length > ABOUT_MAX, "fixture must overflow ABOUT_MAX");
  writeAbout(full);

  const task = "Review kubernetes cluster rollout helm chart values and namespace quotas";
  const shown = aboutBlock(task, undefined, aboutRoom(0));
  logAboutRelevant(task, "run-1");

  const logged = readRecalls().filter((r) => r.where === "about" && r.run === "run-1");
  assert.ok(logged.length > 0, "at least one fitting relevant line was logged");
  assert.ok(logged.length < matching.length, "overflowing relevant lines were not logged");
  for (const r of logged) {
    assert.ok(shown.toLowerCase().includes(r.key), `logged line must actually appear in aboutBlock: ${r.key}`);
  }
});

test("logAboutRelevant shrinks its room when camp-wide rules consume aboutRoom", () => {
  // Build ~1900 chars of about-you.md: fits whole in ABOUT_MAX (2500), overflows once camp rules
  // shrink aboutRoom toward ABOUT_FLOOR (1000). Fewer than half the lines match so bearing scores
  // clearly beat the median floor.
  const matching = Array.from({ length: 5 }, (_, i) =>
    `- 2026-02-${String(i + 1).padStart(2, "0")} Postgres vacuum tuning note ${i}: inspect autovacuum scale factor, work_mem, and dead tuple bloat.`
  );
  const recent = Array.from({ length: 12 }, (_, i) =>
    `- 2026-03-${String(i + 1).padStart(2, "0")} General preference ${i}: keep responses concise with numbered action steps and clear verification.`
  );
  const full = [...matching, ...recent].join("\n");
  assert.ok(full.length < ABOUT_MAX && full.length > 1400, `fixture length ${full.length} sits between ABOUT_FLOOR and ABOUT_MAX`);
  writeAbout(full);

  const task = "Diagnose postgres vacuum autovacuum scale factor and dead tuple bloat";
  logAboutRelevant(task, "run-no-rules");
  const withoutRules = readRecalls().filter((r) => r.where === "about" && r.run === "run-no-rules");
  assert.equal(withoutRules.length, matching.length, "without camp rules all matching lines fit and log");

  // Add camp rules taking ~1400 chars so aboutRoom drops from 2500 down to ~1100.
  for (let i = 0; i < 10; i++) {
    addRule({ place: "camp", text: `Camp standing rule ${i}: always verify deployment checklists and rollback plans before shipping changes ${"x".repeat(40)}` });
  }
  const shrunk = aboutRoom(rulesBlock({}).room.camp);
  assert.ok(shrunk < full.length, `camp rules shrink aboutRoom (${shrunk}) below about-you.md (${full.length})`);

  const shown = aboutBlock(task, undefined, shrunk);
  logAboutRelevant(task, "run-with-rules");

  const withRules = readRecalls().filter((r) => r.where === "about" && r.run === "run-with-rules");
  assert.ok(withRules.length > 0 && withRules.length < withoutRules.length, "shrunk room logs fewer lines than full room");
  for (const r of withRules) {
    assert.ok(shown.toLowerCase().includes(r.key), `every logged line fits inside aboutRoom(campRules): ${r.key}`);
  }
});
