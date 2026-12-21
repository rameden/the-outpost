// An outpost whose state files can't be opened (rights, a failing disk) still starts, so the page can
// be reached to see what's wrong, and leaves every one of those files as it was.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";

const camp = enterSandbox("unreadable-state");
const FILES: Record<string, unknown> = {
  "settings.json": { agents: {}, budgetUsd: 5, shell: { autoApprove: false, sandbox: false, deny: ["git push*"] } },
  "limits.json": {}, "velocity.json": {}, "crew.json": [], "packs.json": [], "links.json": [], "goals.json": [], "jobs.json": [], "triggers.json": [],
  "queue.json": [], "providers.json": {}, "conversations.json": { current: "default", list: [] }, "notes.json": [], "tickets.json": [], "listen.json": {}, "voice.json": {},
};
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
  const res = await fetch(`http://127.0.0.1:${started.port}/api/state`);
  await res.text();
  assert.equal(child.exitCode, null, `it went down:\n${printed}`);
  assert.match(printed, /couldn't be (read|opened)/);
  for (const [name, value] of Object.entries(FILES)) {
    chmodSync(`camp/${name}`, 0o600);
    assert.equal(readFileSync(`camp/${name}`, "utf8"), JSON.stringify(value), name);
  }
});
