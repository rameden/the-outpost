// A run stopped by the outpost closing (a restart, an update) against one you stopped yourself:
// the first is left to be picked up, as a crash would leave it; the second is over.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { enterSandbox, NEEDS_SH } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../../../tests/helpers/fake-api.ts";

const camp = enterSandbox("agent");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before agent.service.ts loads

const { runAgent } = await import("./agent.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { markCampClosing, OPS_DIR } = await import("./oplog.service.ts");
const { RUNS_DIR } = await import("../../stores/runstore.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const NO_CHROME = "path" in (await import("../browser/chrome.service.ts")).findChrome() ? false : "no Chrome on this machine";
after(async () => { markCampClosing(false); rl.close(); await api.close(); });
beforeEach(() => { api.seen.length = 0; markCampClosing(false); });

// A shell that pushes at once and hangs on anything else until the run is stopped.
function crew(ran: string[], signal: AbortSignal) {
  const bash = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } },
    run: async ({ command }: any) => {
      ran.push(command);
      if (command === "git push") return "pushed";
      if (signal.aborted) return "ran a second time";
      await new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted")), { once: true }));
      return "";
    } };
  return { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [bash], skillDirs: [] };
}
const kinds = (thread: string) => readFileSync(`${OPS_DIR}/${thread}_scribe.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
// Push, then a long deploy: whoever stops the run does it while the deploy is under way.
async function runUntilStopped(thread: string, id: string, stop: (c: AbortController) => void) {
  const c = new AbortController();
  const ran: string[] = [];
  let turn = 0;
  script = () => [{ tools: [{ name: "bash", input: { command: "git push" } }] }, { tools: [{ name: "bash", input: { command: "./deploy.sh" } }] }][turn++] ?? { text: "done" };
  const going = withExpedition({ id, thread, signal: c.signal }, () => runAgent(crew(ran, c.signal) as any, "Push, then deploy", { plain: true }));
  while (!ran.includes("./deploy.sh")) await new Promise((ok) => setTimeout(ok, 5));
  stop(c);
  return { r: await going, ran };
}

test("a run stopped by the outpost closing keeps its journal and transcript, and a reply after the restart doesn't push twice", async () => {
  const { r } = await runUntilStopped("t-close", "e1", (c) => { markCampClosing(); c.abort(); });
  assert.equal(r.status, "stopped");
  assert.deepEqual(kinds("t-close"), ["run_start", "started", "done", "started"], "left open, the deploy without an outcome: as a kill would leave it");
  const file = `${RUNS_DIR}/t-close_scribe.json`;
  assert.ok(existsSync(file), "the transcript is on disk before the process goes");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).run.startsWith("e1:"), true);

  // The outpost is back, and you reply to the run that was cut off. It tries the deploy again.
  markCampClosing(false);
  api.seen.length = 0;
  const ran: string[] = [];
  let turn = 0;
  script = () => [{ tools: [{ name: "bash", input: { command: "./deploy.sh" } }] }, { text: "Checked: it hadn't deployed." }][turn++] ?? { text: "done" };
  const next = await withExpedition({ id: "e2", thread: "t-close", replyTo: "e1" }, () => runAgent(crew(ran, AbortSignal.abort()) as any, "carry on", { plain: true }));
  assert.equal(next.status, "done");
  const first = JSON.stringify(api.seen[0].body.messages);
  assert.match(first, /Push, then deploy[\s\S]*pushed[\s\S]*Interrupted/, "it carries on from its own transcript: the push made, the deploy cut off");
  assert.deepEqual(ran, [], "the deploy that may have got half-way isn't run blind a second time");
  assert.match(JSON.stringify(api.seen[1].body.messages.at(-1)), /its outcome was never recorded/, "it's told to check first");
  assert.equal(existsSync(file), false, "over now, on its own terms");
  assert.equal(kinds("t-close").includes("started"), false);
});

test("a run you stopped yourself is over: nothing of it is kept to pick up", async () => {
  const { r } = await runUntilStopped("t-stop", "e3", (c) => c.abort());
  assert.equal(r.status, "stopped");
  assert.deepEqual(kinds("t-stop"), ["run_start", "run_end"]);
  assert.equal(existsSync(`${RUNS_DIR}/t-stop_scribe.json`), false);
});

test("a run that fails is over for the browser too: it's nobody's to drive, and nothing holds it open", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const b = await import("../browser/browser.service.ts");
  const http = await import("node:http");
  const site = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<title>Somewhere</title>"); });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  const who = { id: "scribe", name: "Scribe" };
  const look = { def: { name: "look", description: "open a page", input_schema: { type: "object" as const, properties: {} } },
    run: async () => (await b.crewOpen(who, `127.0.0.1:${(site.address() as { port: number }).port}/`)).tab.title };
  const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [look], skillDirs: [] };
  // It opens a page, and then the model's answer is an error the run doesn't get past.
  let turn = 0;
  script = () => (turn++ === 0 ? { tools: [{ name: "look", input: {} }] } : { status: 400 });
  b.idleAfter(700);
  const { setRetryWaitsForTests } = await import("./retry.service.ts");
  setRetryWaitsForTests([]); // (the failure is the run's at once)
  try {
    await assert.rejects(withExpedition({ id: "e9", thread: "t-fail" }, () => runAgent(spec as any, "Look, then fail", { plain: true })));
    assert.equal(b.browserState().running, true, "it had opened its page");
    assert.equal(b.browserState().driver.kind, "you", "the run is over: they aren't left as the one driving");
    await new Promise<void>((ok, no) => {
      const end = Date.now() + 6000;
      const look = () => (!b.browserState().running ? ok() : Date.now() > end ? no(new Error("a failed run still holds the browser open")) : setTimeout(look, 50));
      look();
    });
  } finally { setRetryWaitsForTests(null); b.idleAfter(10 * 60_000); b.endBrowser(); site.close(); site.closeAllConnections(); }
});

// The prompt's order, for caching: what's steady for a crew member and project comes before what
// moves with each task, so two tasks share everything up to the end of the steady part.
test("two tasks with different requests and different matched skills send a byte-identical fixed + steady prompt", async () => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { addRule } = await import("../../stores/rules.store.ts");
  for (const [key, triggers] of [["commit-message", "commit, amend"], ["pr-description", "pull request description"]]) {
    mkdirSync(`skills/order/${key}`, { recursive: true });
    writeFileSync(`skills/order/${key}/SKILL.md`, `---\nname: ${key}\ndescription: Use for ${key}.\ntriggers: ${triggers}\n---\n\nThe ${key} steps.\n`);
  }
  addRule({ place: "camp", text: "Never push to main" });
  addRule({ place: "agent:scribe", text: "Sign every commit" });
  const scribe = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "Writes things.", tools: [], skillDirs: ["skills/order"] };
  script = () => ({ text: "done" });
  const sent: any[] = [];
  for (const [i, task] of ["Commit the fix and amend the last one.", "Write the pull request description for it."].entries()) {
    api.seen.length = 0;
    await withExpedition({ id: `order${i}`, thread: `t-order${i}` }, () => runAgent(scribe as any, task));
    sent.push(api.seen[0].body.system);
  }
  const [a, b] = sent;
  assert.equal(a.length, 3, "fixed, steady, moving");
  assert.equal(a[0].text + a[1].text, b[0].text + b[1].text);
  assert.ok(a.every((block: any) => block.cache_control?.type === "ephemeral"), "a breakpoint on each, the automatic one makes four");
  assert.match(a[1].text, /## Rules[\s\S]*Never push to main[\s\S]*Sign every commit/, "the rules are steady");
  const { RULES_PRECEDENCE } = await import("../../stores/rules.store.ts");
  assert.ok(a[1].text.includes(RULES_PRECEDENCE), "with which of them wins a conflict");
  assert.match(a[2].text, /commit-message steps/, "the matched skill moves with the task");
  assert.match(b[2].text, /pr-description steps/);
  assert.doesNotMatch(a[1].text + b[1].text, /steps\./, "no task-matched skill ahead of a breakpoint it would spoil");
});

test("systemParts puts the steady blocks first and the task's after them", async () => {
  const { systemParts } = await import("./agent.service.ts");
  const steadyOnes = { outpost: "OUTPOST", instructions: "INSTRUCTIONS", links: "LINKS", wiki: "WIKI", rules: "RULES", style: "STYLE" };
  const one = systemParts({ ...steadyOnes, fits: "SKILL A", worktrees: "BRANCH A", codemap: "MAP A", continuity: "SESSIONS A", about: "ABOUT A", project: "NOTES A", leftOut: "LEFT", feedback: "FEEDBACK", extra: "EXTRA" });
  const two = systemParts({ ...steadyOnes, fits: "SKILL B", worktrees: "BRANCH B", continuity: "SESSIONS B", about: "ABOUT B", project: "NOTES B", leftOut: "LEFT", feedback: "FEEDBACK" });
  assert.equal(one.steady, two.steady);
  assert.equal(one.steady, ["OUTPOST", "INSTRUCTIONS", "LINKS", "WIKI", "RULES", "STYLE"].join("\n\n"));
  assert.equal(one.moving, ["SKILL A", "BRANCH A", "MAP A", "SESSIONS A", "ABOUT A", "NOTES A", "LEFT", "FEEDBACK", "EXTRA"].join("\n\n"));
});

test("a plain chat gets every block it had before, and what only a crew member gets is never even made", async () => {
  const { systemParts, CREW_ONLY } = await import("./agent.service.ts");
  const made: string[] = [];
  const block = (name: string) => () => { made.push(name); return name.toUpperCase(); };
  const all = { outpost: block("outpost"), instructions: block("instructions"), links: block("links"), wiki: block("wiki"), rules: block("rules"), style: block("style"),
    fits: block("fits"), worktrees: block("worktrees"), codemap: block("codemap"), continuity: block("continuity"), about: block("about"), project: block("project"), leftOut: block("leftOut"), feedback: block("feedback"), extra: block("extra") };
  const plain = systemParts(all, true);
  // What a plain chat got before this order: camp rules, the outpost, the note about you, links
  // (with the worktree it's on), project instructions, left-out, the style and what it's told.
  const blocks = [plain.steady, plain.moving].join("\n\n").split("\n\n").sort();
  assert.deepEqual(blocks, ["OUTPOST", "INSTRUCTIONS", "LINKS", "RULES", "STYLE", "WORKTREES", "ABOUT", "LEFTOUT", "EXTRA"].sort());
  assert.deepEqual(made.filter((m) => (CREW_ONLY as readonly string[]).includes(m)), [], "no skills, wiki, sessions, notes or feedback looked up");
  made.length = 0;
  const crew = systemParts(all);
  assert.match(crew.steady, /WIKI/);
  assert.match(crew.moving, /^FITS\n\nWORKTREES\n\nCODEMAP\n\nCONTINUITY\n\nABOUT\n\nPROJECT\n\nLEFTOUT\n\nFEEDBACK\n\nEXTRA$/);
});

test("two tasks in a linked repo, each on its own worktree branch, send a byte-identical fixed + steady prompt", async () => {
  const { mkdirSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { addLink } = await import("../projects/links.service.ts");
  const outside = mkdtempSync(join(tmpdir(), "outpost-order-"));
  mkdirSync(join(outside, "app"));
  const link = addLink(join(outside, "app"), "write");
  const scribe = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "Writes things.", tools: [], skillDirs: [] };
  script = () => ({ text: "done" });
  const sent: any[] = [];
  for (const [i, branch] of ["camp/fix-the-login-abcd", "outpost/quest-q2"].entries()) {
    api.seen.length = 0;
    mkdirSync(join(outside, `wt${i}`));
    const workspaces = { [link.name]: { link: link.name, path: join(outside, `wt${i}`), branch, created: i === 0 } };
    await withExpedition({ id: `wt${i}`, thread: `t-wt${i}`, workspaces }, () => runAgent(scribe as any, `Task ${i}`));
    sent.push(api.seen[0].body.system);
  }
  const [a, b] = sent;
  assert.match(a[1].text, new RegExp(`links/${link.name}/ \\(you may edit`), "the linked folder is in the steady part");
  assert.equal(a[0].text + a[1].text, b[0].text + b[1].text);
  assert.match(a[2].text, /a new git worktree on branch camp\/fix-the-login-abcd/, "the branch moves with the task");
  assert.match(b[2].text, /an existing git worktree on branch outpost\/quest-q2/);
});

test("a plain chat sends its persona, then the camp's rules, and nothing of a crew member's", async () => {
  script = () => ({ text: "hi" });
  api.seen.length = 0;
  const chat = { id: "scribe" as const, name: "Chat", emoji: "💬", role: "test", persona: "Just a chat.", tools: [], skillDirs: ["skills/order"] };
  await withExpedition({ id: "plain1", thread: "t-plain" }, () => runAgent(chat as any, "Commit it, please.", { plain: true, extraSystem: "TOLD THIS" }));
  const system = api.seen[0].body.system;
  assert.equal(system[0].text, "Just a chat.");
  assert.match(system[1].text, /## Rules[\s\S]*Never push to main/);
  assert.doesNotMatch(system[1].text, /Sign every commit/, "not a crew member: no rules of its own");
  assert.match(system.at(-1).text, /TOLD THIS/);
  assert.doesNotMatch(system.map((b: any) => b.text).join("\n"), /commit-message steps|## Your skills/);
});

test("on the API runtime, a folder's Stop hooks run when the model stops calling tools: a ✗ goes back to it, twice at most", { skip: NEEDS_SH }, async () => {
  const { mkdtempSync, realpathSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { addLink, setLinkHooks } = await import("../projects/links.service.ts");
  const { writeFileFor } = await import("../../tools/tools.tool.ts");
  const { MAX_STOP_CHECKS } = await import("./agent.service.ts");
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "agent-stop-")));
  const scripts = realpathSync.native(mkdtempSync(join(tmpdir(), "agent-stop-hooks-")));
  const marks = join(scripts, "marks.txt"), hook = join(scripts, "stop.mjs");
  try {
    const link = addLink(folder, "write", camp);
    const artificer = { id: "artificer" as const, name: "Artificer", emoji: "🔨", role: "test", persona: "test", tools: [writeFileFor("artificer")], skillDirs: [] };
    const run = async (id: string, body: string) => {
      writeFileSync(marks, "");
      writeFileSync(hook, `import { readFileSync, appendFileSync } from "node:fs";\nconst call = JSON.parse(readFileSync(0, "utf8"));\nappendFileSync(${JSON.stringify(marks)}, String(call.stop_hook_active) + "\\n");\n${body}\n`);
      setLinkHooks(link.name, [{ event: "Stop", command: `node "${hook}"` }]);
      api.seen.length = 0;
      let turn = 0;
      script = () => (turn++ === 0 ? { tools: [{ name: "write_file", input: { path: `links/${link.name}/${id}.txt`, content: "x" } }] } : { text: "done" });
      const r = await withExpedition({ id }, () => runAgent(artificer as any, "Write the file", { plain: true }));
      return { r, hooks: readFileSync(marks, "utf8").split("\n").filter(Boolean), asked: api.seen.length };
    };

    // One that never passes: run twice, the model told each time, then it's over (the quest's checks have it from there).
    const never = await run("e-stop-never", `process.stderr.write("the tests are red"); process.exit(2);`);
    assert.equal(never.r.status, "done");
    assert.deepEqual(never.hooks, ["false", "true"]);
    assert.equal(MAX_STOP_CHECKS, 2);
    assert.equal(never.asked, 2 + MAX_STOP_CHECKS, "the write, the first stop, and one more turn for each ✗");
    assert.match(JSON.stringify(api.seen[2].body.messages.at(-1)), /hooks this folder runs when you're done found something[\s\S]*✗ hook: node [\s\S]*the tests are red/);

    // One that passes: run once, and the run ends there.
    const fine = await run("e-stop-fine", "");
    assert.deepEqual(fine.hooks, ["false"]);
    assert.equal(fine.asked, 2);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(scripts, { recursive: true, force: true });
  }
});
