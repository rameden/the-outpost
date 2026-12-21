// The night part of the clock: a night shift that couldn't finish says so on the page, and after its
// last try for the night in the inbox too, not only in errors.jsonl.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("ticks");
const T = await import("./ticks.service.ts");
const N = await import("./nightshift.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { INBOX_PATH } = await import("./scheduler.service.ts");
const { setDrive } = await import("../outposts/settings.service.ts");
const { rl } = await import("../run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

test("a file one part of the clock can't read doesn't stop the parts after it", () => {
  writeFileSync("camp/tickets.json", "[]");
  chmodSync("camp/tickets.json", 0o000);
  setDrive({ debrief: true });
  try { T.unaskedTick(); } finally { chmodSync("camp/tickets.json", 0o600); setDrive({ debrief: false }); }
  assert.match(readFileSync("camp/errors.jsonl", "utf8"), /tickets\.json couldn't be read/, "the debriefs said why they didn't go");
  assert.ok(existsSync("camp/skill-usage.json"), "the skills curator, which comes after them, still had its look");
});

test("a night shift that couldn't finish says so on the page, and in the inbox once it stops trying", async () => {
  setDrive({ night: true, nightFrom: "00:00", nightTo: "23:59" });   // whatever the time the test runs at, it's tonight
  const notices: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice") notices.push(e.text); });
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  chmodSync(N.NIGHT_DIR, 0o555);                         // the record can't be written
  try {
    for (let i = 1; i <= N.NIGHT_TRIES; i++) await N.runNight({ report: async () => [], paused: null, engine: false }).catch(T.nightFailed);
  } finally { off(); chmodSync(N.NIGHT_DIR, 0o755); }
  assert.equal(notices.length, N.NIGHT_TRIES);
  assert.ok(notices.every((t) => t.startsWith("The night shift couldn't finish")));
  assert.match(notices.at(-1)!, /waits for the next night/);
  assert.ok(existsSync(INBOX_PATH) && /## Night shift didn't finish/.test(readFileSync(INBOX_PATH, "utf8")), "the last one is in the inbox");
});
