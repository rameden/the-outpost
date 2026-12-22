// A run stopped by the outpost closing (a restart, an update), and one you stopped yourself: both
// are left as a crash would leave them, the first for whatever replies to it and the second for its
// Resume (who may take which up is kept.service.ts's rule, tested beside it).
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../../../tests/helpers/fake-api.ts";

const camp = enterSandbox("agent");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before agent.service.ts loads

const { runAgent } = await import("./agent.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { markCampClosing, OPS_DIR } = await import("./oplog.service.ts");
const { youStopped } = await import("./kept.service.ts");
const { RUNS_DIR, flushRuns, savedRun } = await import("../../stores/runstore.store.ts");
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
  flushRuns(); // what the process does as it exits
  assert.ok(existsSync(file), "the transcript is on disk before the process goes");
  assert.equal(savedRun(file)?.run.startsWith("e1:"), true);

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

test("a run you stopped keeps its journal and transcript as well: its Resume doesn't push twice, and is told to check the deploy Stop cut off", async () => {
  const { r } = await runUntilStopped("t-stop", "e3", (c) => { youStopped(c.signal); c.abort(); }); // (as Stop does: queue.service.ts)
  assert.equal(r.status, "stopped");
  assert.deepEqual(kinds("t-stop"), ["run_start", "started", "done", "started", "run_stopped"], "left open, the deploy without an outcome whatever it said as it was cut off, and marked as stopped by you");
  const file = `${RUNS_DIR}/t-stop_scribe.json`;
  flushRuns();
  assert.ok(existsSync(file), "the transcript is kept");
  const kept = savedRun(file)!;
  assert.equal(kept.run.startsWith("e3:"), true);
  assert.equal(JSON.stringify(kept.messages).includes("aborted"), false, "as it stood when Stop landed: nothing the cut-off call said is in it");

  // Resume: a run that replies to it and carries it on (who may is kept.service.ts's to say).
  api.seen.length = 0;
  const ran: string[] = [];
  let turn = 0;
  script = () => [{ tools: [{ name: "bash", input: { command: "./deploy.sh" } }] }, { text: "Checked: it hadn't deployed." }][turn++] ?? { text: "done" };
  const next = await withExpedition({ id: "e4", thread: "t-stop", replyTo: "e3" }, () => runAgent(crew(ran, AbortSignal.abort()) as any, "carry on", { plain: true }));
  assert.equal(next.status, "done");
  assert.match(JSON.stringify(api.seen[0].body.messages), /Push, then deploy[\s\S]*pushed[\s\S]*Interrupted/, "it carries on from its own transcript: the push made, the deploy cut off");
  assert.deepEqual(ran, [], "the deploy that may have got half-way isn't run blind a second time");
  assert.match(JSON.stringify(api.seen[1].body.messages.at(-1)), /its outcome was never recorded/, "it's told to check first");
  assert.equal(existsSync(file), false, "over now, on its own terms");
  assert.deepEqual(kinds("t-stop").filter((k) => k !== "run_start" && k !== "run_end"), [], "and the journal is closed, the stopped run's with it");
});

test("a call that finished before Stop is on record as done, and one Stop kept from starting isn't on record at all", async () => {
  const c = new AbortController();
  const ran: string[] = [];
  const bash = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } },
    run: async ({ command }: any) => { ran.push(command); if (command === "git tag v1") { youStopped(c.signal); c.abort(); } return `ran ${command}`; } };
  const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [bash], skillDirs: [] };
  let turn = 0;
  // One turn, three commands one after another: the first finishes, Stop lands as the second comes back, the third never starts.
  script = () => [{ tools: ["git push", "git tag v1", "gh release create v1"].map((command) => ({ name: "bash", input: { command } })) }][turn++] ?? { text: "done" };
  const r = await withExpedition({ id: "e5", thread: "t-turn", signal: c.signal }, () => runAgent(spec as any, "Release it", { plain: true }));
  assert.equal(r.status, "stopped");
  assert.deepEqual(ran, ["git push", "git tag v1"]);
  assert.deepEqual(kinds("t-turn"), ["run_start", "started", "done", "started", "run_stopped"], "the push done, the tag cut off, the release never started");

  api.seen.length = 0; turn = 0;
  const again: string[] = [];
  const bash2 = { ...bash, run: async ({ command }: any) => { again.push(command); return `ran ${command}`; } };
  script = () => [{ tools: ["git push", "git tag v1", "gh release create v1"].map((command) => ({ name: "bash", input: { command } })) }][turn++] ?? { text: "done" };
  const next = await withExpedition({ id: "e6", thread: "t-turn", replyTo: "e5" }, () => runAgent({ ...spec, tools: [bash2] } as any, "carry on", { plain: true }));
  assert.equal(next.status, "done");
  assert.deepEqual(again, ["gh release create v1"], "only the one that never started runs");
  const told = JSON.stringify(api.seen[1].body.messages.at(-1));
  assert.match(told, /Recorded result reused[^"]*ran git push/, "the push is answered from the journal");
  assert.match(told, /its outcome was never recorded/, "and the tag is held back until it has checked");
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
  const steadyOnes = { outpost: "OUTPOST", instructions: "INSTRUCTIONS", links: "LINKS", wiki: "WIKI", rules: "RULES", style: "STYLE", project: "PROJECT BRIEF" };
  const one = systemParts({ ...steadyOnes, fits: "SKILL A", worktrees: "BRANCH A", codemap: "MAP A", continuity: "SESSIONS A", about: "ABOUT A", projectNotes: "NOTES A", leftOut: "LEFT", feedback: "FEEDBACK", extra: "EXTRA" });
  const two = systemParts({ ...steadyOnes, fits: "SKILL B", worktrees: "BRANCH B", continuity: "SESSIONS B", about: "ABOUT B", projectNotes: "NOTES B", leftOut: "LEFT", feedback: "FEEDBACK" });
  assert.equal(one.steady, two.steady);
  assert.equal(one.steady, ["OUTPOST", "INSTRUCTIONS", "LINKS", "WIKI", "RULES", "STYLE", "PROJECT BRIEF"].join("\n\n"));
  assert.equal(one.moving, ["SKILL A", "BRANCH A", "MAP A", "SESSIONS A", "ABOUT A", "NOTES A", "LEFT", "FEEDBACK", "EXTRA"].join("\n\n"));
});

test("a plain chat gets every block it had before, and what only a crew member gets is never even made", async () => {
  const { systemParts, CREW_ONLY } = await import("./agent.service.ts");
  const made: string[] = [];
  const block = (name: string) => () => { made.push(name); return name.toUpperCase(); };
  const all = { outpost: block("outpost"), instructions: block("instructions"), links: block("links"), wiki: block("wiki"), rules: block("rules"), style: block("style"), project: block("project"),
    fits: block("fits"), worktrees: block("worktrees"), codemap: block("codemap"), continuity: block("continuity"), about: block("about"), projectNotes: block("projectNotes"), leftOut: block("leftOut"), feedback: block("feedback"), extra: block("extra") };
  const plain = systemParts(all, true);
  // What a plain chat got before this order: camp rules, the outpost, the note about you, links
  // (with the worktree it's on), project instructions, left-out, the style and what it's told.
  const blocks = [plain.steady, plain.moving].join("\n\n").split("\n\n").sort();
  assert.deepEqual(blocks, ["OUTPOST", "INSTRUCTIONS", "LINKS", "RULES", "STYLE", "WORKTREES", "ABOUT", "LEFTOUT", "EXTRA"].sort());
  assert.deepEqual(made.filter((m) => (CREW_ONLY as readonly string[]).includes(m)), [], "no skills, wiki, project brief/notes, sessions or feedback looked up");
  made.length = 0;
  const crew = systemParts(all);
  assert.match(crew.steady, /WIKI[\s\S]*PROJECT$/);
  assert.match(crew.moving, /^FITS\n\nWORKTREES\n\nCODEMAP\n\nCONTINUITY\n\nABOUT\n\nPROJECTNOTES\n\nLEFTOUT\n\nFEEDBACK\n\nEXTRA$/);
});

test("steady project brief and pinned files stay byte-identical across runs with different recall output, within cache breakpoint limits", async () => {
  const { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { addLink, removeLink } = await import("../projects/links.service.ts");
  const { history, updateProject } = await import("../projects/conversations.service.ts");
  const { NOTES_MAX, projectBlock, projectNotesBlock, projectSteadyBlock, setProjectBrief, setProjectNotes } = await import("../projects/projects.service.ts");
  const { MEMORY_MAX_CHARS, writeMemory } = await import("../memory/memory.service.ts");

  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-proj-cache-")));
  let linkName = "";
  try {
    mkdirSync(join(folder, "docs"), { recursive: true });
    writeFileSync(join(folder, "docs/spec.md"), "# Service Spec\nSteady pinned specification content.\n");
    const link = addLink(folder, "write");
    linkName = link.name;
    const proj = history().projects.find((p) => p.links?.includes(link.name))!;
    updateProject(proj.id, {
      description: "Steady project description for caching.",
      pins: [`links/${link.name}/docs/spec.md`, "https://example.com/runbook"],
    });
    setProjectBrief(proj.id, "Stack: TypeScript and Node. Steady project survey brief.");

    // Overflow both project notes and agent memory so different tasks recall different old lines.
    const filler = (label: string, n: number) =>
      Array.from({ length: n }, (_, i) => `- 2026-11-20 Routine ${label} entry #${i}: ${"x".repeat(160)}`).join("\n");
    const projNotesText = [
      "- 2026-01-05 For payments-gateway incidents, rotate the merchant webhook secret first.",
      "- 2026-01-06 For billing-ledger audits, reconcile the settlement batch table before closing.",
      filler("project", Math.ceil(NOTES_MAX / 160) + 5),
    ].join("\n");
    setProjectNotes(proj.id, projNotesText);

    const agentMemText = [
      "- 2026-01-05 When debugging payments-gateway timeouts, check upstream TLS keepalive first.",
      "- 2026-01-06 When auditing billing-ledger drift, dump the journal checksums before replay.",
      filler("agent", Math.ceil(MEMORY_MAX_CHARS / 160) + 5),
    ].join("\n");
    writeMemory("scribe", agentMemText);

    const scribe = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "Writes things.", tools: [], skillDirs: [] };
    script = () => ({ text: "done" });

    interface CacheBlock { text: string; cache_control?: { type?: string } }
    interface ApiRequestBody {
      cache_control?: { type?: string };
      system: CacheBlock[];
      tools?: { cache_control?: { type?: string } }[];
      messages?: { cache_control?: { type?: string }; content?: unknown }[];
    }
    const requests: ApiRequestBody[] = [];
    const tasks = [
      "Investigate the payments-gateway webhook failure",
      "Run the billing-ledger settlement reconciliation",
    ];
    for (const [i, task] of tasks.entries()) {
      api.seen.length = 0;
      await withExpedition({ id: `proj-cache-${i}`, thread: `t-proj-cache-${i}`, project: proj.id, scope: [link.name] }, () =>
        runAgent(scribe, task)
      );
      requests.push(api.seen[0].body as ApiRequestBody);
    }

    const [reqA, reqB] = requests;
    const [sysA, sysB] = [reqA.system, reqB.system];
    assert.equal(sysA.length, 3, "fixed, steady, moving");
    assert.equal(sysB.length, 3, "fixed, steady, moving");

    // Stable prefix (fixed + steady) is byte-identical across runs with different recall output.
    assert.equal(sysA[0].text, sysB[0].text, "fixed block is byte-identical");
    assert.equal(sysA[1].text, sysB[1].text, "steady block is byte-identical across different recall outputs");

    // Steady block carries the project header, description, survey brief, and pinned files/links.
    assert.match(sysA[1].text, new RegExp(`## Project: ${proj.name}`));
    assert.match(sysA[1].text, /### What the user wrote about this project[^\n]*\nSteady project description for caching\./);
    assert.match(sysA[1].text, /### Survey of the project[^\n]*\nStack: TypeScript and Node\. Steady project survey brief\./);
    assert.match(sysA[1].text, new RegExp(`### Pinned references[\\s\\S]*### links/${link.name}/docs/spec\\.md\\n# Service Spec\\nSteady pinned specification content\\.`));
    assert.match(sysA[1].text, /### Pinned links[^\n]*\n- https:\/\/example\.com\/runbook/);
    assert.doesNotMatch(sysA[1].text, /### What the [^\n]+ has learned about this project|## Your memory|## Your recent sessions|payments-gateway|billing-ledger/,
      "no volatile recall, continuity, or project notes inside steady");

    // Volatile block differs between the two runs because recall picked different lines for each task.
    assert.notEqual(sysA[2].text, sysB[2].text, "moving block changes with recall output");
    assert.match(sysA[2].text, /payments-gateway incidents, rotate the merchant webhook secret/);
    assert.match(sysA[2].text, /payments-gateway timeouts, check upstream TLS keepalive/);
    assert.doesNotMatch(sysA[2].text, /billing-ledger audits|billing-ledger drift/);
    assert.match(sysB[2].text, /billing-ledger audits, reconcile the settlement batch table/);
    assert.match(sysB[2].text, /billing-ledger drift, dump the journal checksums/);
    assert.doesNotMatch(sysB[2].text, /payments-gateway incidents|payments-gateway timeouts/);
    assert.doesNotMatch(sysA[2].text + sysB[2].text, /Steady project survey brief|Steady pinned specification content/,
      "brief and pinned files are not duplicated in moving");

    // Output text fidelity: steady + notes sections match projectBlock's exact text.
    await withExpedition({ id: "proj-cache-eq", project: proj.id, scope: [link.name] }, async () => {
      const steadyProj = projectSteadyBlock("scribe", proj.id);
      const notesProj = projectNotesBlock("scribe", proj.id, tasks[0]);
      const whole = projectBlock("scribe", proj.id, tasks[0]);
      assert.ok(sysA[1].text.includes(steadyProj), "steady includes exact projectSteadyBlock text");
      assert.ok(sysA[2].text.includes(notesProj), "moving includes exact projectNotesBlock text");
      const notesMatch = whole.match(/\n\n### What the [^\n]+ has learned about this project/);
      assert.ok(notesMatch?.index != null, "projectBlock includes the notes heading");
      const notesIdx = notesMatch.index;
      const pinIdx = whole.indexOf("\n\n### Pinned references");
      assert.ok(pinIdx > notesIdx, "pins follow notes in projectBlock");
      assert.equal(steadyProj, whole.slice(0, notesIdx) + whole.slice(pinIdx), "steady block text is verbatim header + description + brief + pins");
      assert.equal(notesProj, whole.slice(notesIdx + 2, pinIdx), "notes block text is verbatim notes section");
    });

    // Cache breakpoints stay within Anthropic's 4-breakpoint limit (3 system + 1 automatic top-level).
    const countBreakpoints = (body: ApiRequestBody): number => {
      let n = body.cache_control ? 1 : 0;
      for (const b of body.system ?? []) if (b?.cache_control) n++;
      for (const t of body.tools ?? []) if (t?.cache_control) n++;
      for (const m of body.messages ?? []) {
        if (m?.cache_control) n++;
        if (Array.isArray(m?.content)) {
          for (const c of m.content) if (typeof c === "object" && c !== null && "cache_control" in c && c.cache_control) n++;
        }
      }
      return n;
    };
    for (const req of [reqA, reqB]) {
      assert.equal(req.cache_control?.type, "ephemeral");
      assert.ok(req.system.every((b) => b.cache_control?.type === "ephemeral"));
      const total = countBreakpoints(req);
      assert.ok(total <= 4, `expected <= 4 cache breakpoints (Anthropic limit), got ${total}`);
      assert.equal(total, 4, "3 system breakpoints (fixed, steady, moving) + 1 automatic top-level");
    }
  } finally {
    writeMemory("scribe", "");
    if (linkName) removeLink(linkName);
    rmSync(folder, { recursive: true, force: true });
  }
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

test("on the API runtime, a folder's Stop hooks run when the model stops calling tools: a ✗ goes back to it, twice at most", async () => {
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

// Said while the folder's Stop hooks run, after the model's last reply (RUN-2): the run looks once
// more when they're through, so it is read in a turn of its own and not left behind an ended run.
test("on the API runtime, something said while a folder's Stop hooks run is read before the run ends", async () => {
  const { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { addLink, setLinkHooks } = await import("../projects/links.service.ts");
  const { writeFileFor } = await import("../../tools/tools.tool.ts");
  const { newSteering, steer, unreadIn } = await import("./context.service.ts");
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "agent-stop-said-")));
  const scripts = realpathSync.native(mkdtempSync(join(tmpdir(), "agent-stop-said-hooks-")));
  const began = join(scripts, "began"), go = join(scripts, "go"), hook = join(scripts, "stop.mjs");
  try {
    const link = addLink(folder, "write", camp);
    const artificer = { id: "artificer" as const, name: "Artificer", emoji: "🔨", role: "test", persona: "test", tools: [writeFileFor("artificer")], skillDirs: [] };
    // The hook says it has begun, and passes once it's let go.
    writeFileSync(hook, `import { existsSync, writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(began)}, "");\nwhile (!existsSync(${JSON.stringify(go)})) await new Promise((ok) => setTimeout(ok, 20));\n`);
    setLinkHooks(link.name, [{ event: "Stop", command: `node "${hook}"` }]);
    let turn = 0;
    script = () => (turn++ === 0 ? { tools: [{ name: "write_file", input: { path: `links/${link.name}/said.txt`, content: "x" } }] } : { text: turn === 2 ? "done" : "heard you" });
    const steering = newSteering();
    const going = withExpedition({ id: "e-stop-said", steering }, () => runAgent(artificer as any, "Write the file", { plain: true }));
    while (!existsSync(began)) await new Promise((ok) => setTimeout(ok, 10));
    steer(steering, "one more thing: SAID-DURING-HOOKS");
    writeFileSync(go, "");
    const r = await going;
    assert.equal(r.status, "done");
    assert.equal(r.text, "heard you", "it got a turn of its own, and that turn's reply is the run's");
    assert.equal(api.seen.length, 3, "the write, the reply the hooks ran after, and the turn that read what was said");
    assert.match(JSON.stringify(api.seen[2].body.messages.at(-1)), /SAID-DURING-HOOKS/);
    assert.equal(api.seen.filter((c) => /SAID-DURING-HOOKS/.test(JSON.stringify(c.body.messages.filter((m: any) => m.role === "user").at(-1)))).length, 1, "told once");
    assert.deepEqual(unreadIn(steering), [], "and nothing is left unread, to be carried on as well");
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(scripts, { recursive: true, force: true });
  }
});

// Each reason a reply can stop for gets what it should (audit R7): only a finished answer is "done".
// The model asks for a shell command on every reply; the reason it stops for is the test's.
function stopping(thread: string, stops: Reply["stop"][]) {
  const ran: string[] = [];
  const bash = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } },
    run: async ({ command }: any) => { ran.push(command); return "ok"; } };
  const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [bash], skillDirs: [] };
  let turn = 0;
  script = () => {
    const stop = stops[turn++];
    return stop === undefined ? { text: "All done." } : { text: `Reply ${turn}.`, tools: [{ name: "bash", input: { command: `echo ${turn}` } }], stop };
  };
  return { ran, going: withExpedition({ id: `${thread}-1`, thread }, () => runAgent(spec as any, "Do the thing", { plain: true })) };
}
const lastSent = () => JSON.stringify(api.seen.at(-1)!.body.messages.at(-1));

test("a reason the loop has never seen fails the run with the reason named, and its tool calls aren't run", async () => {
  const { ran, going } = stopping("t-stop-unknown", ["something_new"]);
  await assert.rejects(going, (e: any) => {
    assert.match(e.message, /"something_new"/);
    assert.equal(e.partial?.status, "error", "never done");
    return true;
  });
  assert.deepEqual(ran, []);
});

test("a reply that names no stop reason fails the run too", async () => {
  const { ran, going } = stopping("t-stop-none", [null]);
  await assert.rejects(going, /none given/);
  assert.deepEqual(ran, []);
});

test("a reply cut off where the context window filled isn't run: the model is asked to carry on", async () => {
  const { ran, going } = stopping("t-stop-window", ["model_context_window_exceeded"]);
  const r = await going;
  assert.equal(r.status, "done");
  assert.equal(api.seen.length, 2);
  assert.match(lastSent(), /Not run: your response hit the model's context window/);
  assert.deepEqual(ran, [], "its tool call may have been cut off mid-input");
});

test("with making the conversation smaller turned off, a full context window ends the run as cut off", async () => {
  const { renameSync, writeFileSync, rmSync } = await import("node:fs");
  const { SETTINGS_PATH } = await import("../outposts/settings.service.ts");
  writeFileSync(`${SETTINGS_PATH}.tmp`, JSON.stringify({ compactAt: 0 }));
  renameSync(`${SETTINGS_PATH}.tmp`, SETTINGS_PATH);
  try {
    const { ran, going } = stopping("t-stop-window-off", ["model_context_window_exceeded"]);
    const r = await going;
    assert.equal(r.status, "cut_off");
    assert.match(r.text, /filled the model's context window/);
    assert.equal(api.seen.length, 1, "not asked again only to fill it again");
    assert.deepEqual(ran, []);
  } finally { rmSync(SETTINGS_PATH, { force: true }); }
});

test("a stop sequence is a finished answer; the token limit asks again, and gives up as cut off", async () => {
  script = () => ({ text: "Stopped at the sequence.", stop: "stop_sequence" });
  const seq = await withExpedition({ id: "t-stop-seq-1", thread: "t-stop-seq" }, () => runAgent({ id: "scribe", name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [], skillDirs: [] } as any, "Say it", { plain: true }));
  assert.equal(seq.status, "done");

  const once = stopping("t-stop-max", ["max_tokens"]);
  assert.equal((await once.going).status, "done");
  assert.match(lastSent(), /Not run: your response hit the output token limit/);
  assert.deepEqual(once.ran, []);

  api.seen.length = 0;
  const always = stopping("t-stop-max-4", ["max_tokens", "max_tokens", "max_tokens", "max_tokens"]);
  const r = await always.going;
  assert.equal(r.status, "cut_off");
  assert.match(r.text, /kept hitting the output token limit/);
  assert.equal(api.seen.length, 4);
});

test("cut-offs are counted in a row: a reply that finishes between them starts the count again (R7-c)", async () => {
  api.seen.length = 0;
  const spread = stopping("t-stop-max-spread", ["max_tokens", "max_tokens", "max_tokens", "tool_use", "max_tokens", "max_tokens", "max_tokens"]);
  const r = await spread.going;
  assert.equal(r.status, "done", "six cut-offs, but never four in a row");
  assert.equal(api.seen.length, 8);
  assert.deepEqual(spread.ran, ["echo 4"], "only the finished reply's call ran");
});

test("Stop while a pinned model's second turn waits to be asked again counts only the turn that got a reply (SP-1)", async () => {
  const { setRetryWaitsForTests } = await import("./retry.service.ts");
  setRetryWaitsForTests([5_000, 5_000]);
  api.seen.length = 0;
  const c = new AbortController();
  const ran: string[] = [];
  const bash = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } },
    run: async ({ command }: any) => { ran.push(command); return "ok"; } };
  const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [bash], skillDirs: [] };
  let n = 0;
  script = () => (n++ === 0 ? { tools: [{ name: "bash", input: { command: "echo 1" } }] } : { status: 529 });
  try {
    const going = withExpedition({ id: "t-sp1-1", thread: "t-sp1", signal: c.signal }, () => runAgent(spec as any, "Do the thing", { plain: true }));
    while (api.seen.length < 2) await new Promise((ok) => setTimeout(ok, 10));
    c.abort();
    const r = await going;
    assert.equal(r.status, "stopped");
    assert.deepEqual([r.turns, ran], [1, ["echo 1"]]);
  } finally { setRetryWaitsForTests(null); }
});

test("a refusal ends the run as refused, and the turn's tool calls aren't run", async () => {
  const { ran, going } = stopping("t-stop-refusal", ["refusal"]);
  const r = await going;
  assert.equal(r.status, "refused");
  assert.match(r.text, /declined this request/);
  assert.deepEqual(ran, []);
});

// ---------- What Opus 5.6 refuses that the models before it let by ----------
const BOUND = 'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block".';
const echo = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } }, run: async ({ command }: any) => `ran ${command}` };
const onOpus = (more: object = {}) => ({ id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [echo], skillDirs: [], forRun: { model: "claude-opus-5-6" }, ...more }) as any;
const binding = (b: any) => b.thinking?.block_binding?.prefix_mismatch_behavior;

test("a conversation whose earlier thinking the API no longer accepts is asked for again without that thinking, once, and stays that way", async () => {
  let n = 0;
  script = (b) => {
    n++;
    if (n === 1) return { tools: [{ name: "bash", input: { command: "echo 1" } }] };
    if (binding(b) !== "drop_block") return { status: 400, message: BOUND };
    return n === 3 ? { tools: [{ name: "bash", input: { command: "echo 2" } }] } : { text: "done" };
  };
  const r = await withExpedition({ id: "t-bound", thread: "t-bound" }, () => runAgent(onOpus(), "Do the thing", { plain: true }));
  assert.equal(r.status, "done");
  assert.equal(r.turns, 3, "the refused request isn't a turn");
  assert.deepEqual(api.seen.map((s) => binding(s.body)), [undefined, undefined, "drop_block", "drop_block"], "only once it's needed, then on every request");
  assert.deepEqual(api.seen.map((s) => /thinking-binding-controls-2026-08-01/.test(String(s.headers["anthropic-beta"]))), [false, false, true, true]);
  assert.equal(api.seen[2].body.thinking.type, "adaptive");
  assert.deepEqual(api.seen[2].body.messages, api.seen[1].body.messages, "the transcript goes back as it was");
});

test("a refusal that the setting doesn't clear, and any other bad request, still ends the run", async () => {
  script = () => ({ status: 400, message: BOUND });
  await assert.rejects(withExpedition({ id: "t-bound2", thread: "t-bound2" }, () => runAgent(onOpus(), "Do the thing", { plain: true })), /bound to a different conversation/);
  assert.equal(api.seen.length, 2, "asked again once, not over and over");
  api.seen.length = 0;
  script = () => ({ status: 400, message: "max_tokens: too large" });
  await assert.rejects(withExpedition({ id: "t-bad", thread: "t-bad" }, () => runAgent(onOpus(), "Do the thing", { plain: true })), /max_tokens/);
  assert.equal(api.seen.length, 1);
});

test("while a web search waits on the crew's own tools, their results go back alone, and what you said meanwhile comes on the next turn", async () => {
  const { newSteering, steer } = await import("./context.service.ts");
  const steering = newSteering();
  const search = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "x" } };
  const found = { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [] };
  let n = 0;
  script = () => {
    n++;
    if (n === 1) { steer(steering, "Keep it short"); return { blocks: [search], tools: [{ name: "bash", input: { command: "echo 1" } }] }; }
    if (n === 2) return { blocks: [found], tools: [{ name: "bash", input: { command: "echo 2" } }] };
    return { text: "done" };
  };
  const r = await withExpedition({ id: "t-mixed", thread: "t-mixed", steering }, () => runAgent(onOpus(), "Look it up", { plain: true }));
  assert.equal(r.status, "done");
  const last = (i: number) => api.seen[i].body.messages.at(-1).content;
  assert.deepEqual(last(1).map((c: any) => c.type), ["tool_result"], "nothing beside the result");
  assert.deepEqual(last(2).map((c: any) => c.type), ["tool_result", "text"]);
  assert.match(last(2)[1].text, /Keep it short/);
});
