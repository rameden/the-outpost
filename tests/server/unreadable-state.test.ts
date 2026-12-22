// An outpost whose state files can't be opened (rights, a failing disk) still starts, so the page can
// be reached to see what's wrong, answers with the rest of the state and the names of those files,
// and leaves every one of them as it was.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";

const camp = enterSandbox("unreadable-state");
const FILES: Record<string, unknown> = {
  "settings.json": { agents: {}, budgetUsd: 5, shell: { autoApprove: false, sandbox: false, deny: ["git push*"] } },
  "limits.json": {}, "velocity.json": {}, "crew.json": [], "packs.json": [], "links.json": [], "goals.json": [], "triggers.json": [],
  "queue.json": [], "providers.json": {}, "conversations.json": { current: "default", list: [] }, "notes.json": [], "tickets.json": [], "listen.json": {}, "voice.json": {},
  "memory-proposals.json": [], "memory-dismissed.json": [], "memory-auto.json": {}, "rules.json": { version: 1, rules: [], archive: [], tombstones: [] },
  "job-scripts.json": {}, "browser/bookmarks.json": [], "skills-passed.json": [], "ideas-passed.json": [], "jira-moments.json": {}, "gateway.json": {}, "gateway-runs.json": {},
};
// The logs and the inbox: a line each, torn, so it counts for nothing once it can be read.
const TORN = "{\"torn\n";
const LOGS = ["feedback.jsonl", "quest-log.jsonl", "review-log.jsonl", "rate-skipped.jsonl", "memory-log.jsonl", "inbox.md"];
// What the page's state is made from, so what it has to name. (The rest are read when they're asked for.)
const NAMED = ["memory-proposals.json", "job-scripts.json", "conversations.json", "limits.json", "crew.json", "links.json", "feedback.jsonl", "quest-log.jsonl", "review-log.jsonl", "inbox.md"];
const NAMED_WHOLE = [...NAMED, "rules.json", "memory-auto.json"];
mkdirSync("camp/browser", { recursive: true });
// (This one can be read: with a job that has a script, the state looks up whether you approved it.)
writeFileSync("camp/jobs.json", JSON.stringify([{ name: "scripted", schedule: "every 1h", task: "x", script: "echo hi", created: "2026-01-01T00:00:00.000Z", enabled: false }]));
for (const name of LOGS) { writeFileSync(`camp/${name}`, TORN); chmodSync(`camp/${name}`, 0o000); }
for (const [name, value] of Object.entries(FILES)) {
  writeFileSync(`camp/${name}`, JSON.stringify(value));
  chmodSync(`camp/${name}`, 0o000);
}
let child: ChildProcess | undefined;
after(() => { child?.kill("SIGKILL"); });

test("the server starts and answers with its state files closed to it, and writes over none", async () => {
  const env = { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", CAMP_LAN: "" };
  const started = await startServerOnHeldPort(camp, env);
  child = started.child;
  let printed = "";
  child.stderr!.on("data", (d) => (printed += d));
  await new Promise<void>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`it didn't start:\n${printed}`)), 60_000);
    child!.stdout!.on("data", (d) => { printed += d; if (/ is up: /.test(printed)) { clearTimeout(giveUp); ok(); } });
    child!.on("exit", () => { clearTimeout(giveUp); no(new Error(`it ended before it was up:\n${printed}`)); });
  });
  // Signed in, as the page is: without the key every answer is a refusal, which says nothing of the state.
  const at = `http://127.0.0.1:${started.port}`;
  const code = printed.match(/\/#k=([0-9a-f]+)/)?.[1];
  assert.ok(code, `no sign-in link:\n${printed}`);
  const { token } = await (await fetch(`${at}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).json() as { token: string };
  const state = (ask: string) => fetch(`${at}/api/state${ask}`, { headers: { "x-camp-token": token } });
  for (const [ask, named] of [["", NAMED_WHOLE], ["?full=0", NAMED]] as const) {
    const res = await state(ask);
    const text = await res.text();
    assert.equal(res.status, 200, `/api/state${ask}: ${text.slice(0, 300)}`);
    const got = JSON.parse(text);
    const said = got.unreadable as { path: string; why: string }[];
    assert.deepEqual(named.filter((n) => !said.some((f) => f.path === `camp/${n}` && /EACCES/.test(f.why))), [], `/api/state${ask} names each file it couldn't read`);
    assert.ok(!said.some((f) => f.path === "camp/settings.json") && got.settingsTrouble, "the settings file has a line of its own");
    assert.deepEqual(got.jobs.map((j: any) => [j.name, j.scriptApproved]), [["scripted", false]], "what can be read is there");
  }
  assert.equal(child.exitCode, null, `it went down:\n${printed}`);
  assert.match(printed, /couldn't be (read|opened)/);
  for (const [name, value] of Object.entries(FILES)) {
    chmodSync(`camp/${name}`, 0o600);
    assert.equal(readFileSync(`camp/${name}`, "utf8"), JSON.stringify(value), name);
  }
  // The memory list needs several files and stops at the first it can't read: the memory log is named when it's the one left.
  for (const name of LOGS) if (name !== "memory-log.jsonl") chmodSync(`camp/${name}`, 0o600);
  const left = await (await state("")).json() as { unreadable: { path: string }[] };
  assert.deepEqual(left.unreadable.map((f) => f.path), ["camp/memory-log.jsonl"], "and those that can be read again aren't named any more");
  for (const name of LOGS) { chmodSync(`camp/${name}`, 0o600); assert.equal(readFileSync(`camp/${name}`, "utf8"), TORN, name); }
  const mended = await (await state("")).json() as { unreadable: unknown[] };
  assert.deepEqual(mended.unreadable, [], "once they can be read it says so on the next look");
});
