// The plan → dispatch → check loop, held to in code rather than by what a prompt asks for:
// a step marked "(after …)" doesn't start before those steps are back (it waits, and then starts by itself), two quests that change
// files in the same repository each get a worktree, a change is reviewed before the summary goes out when
// review is on, and a folder with no checks says so. Against a fake API, in a real linked folder.
// (Ordered by what happens, never by the clock: nothing here waits a number of milliseconds.)
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("coreloop");
process.env.OUTPOST_STEP_SETTLE_MS = "40"; // how long a step waits for the rest of its turn's dispatches before it's refused
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

// A repository to work in, linked with edit access. No worktree: every quest works in the folder itself.
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-loop-")));
const repo = join(scratch, "web");
mkdirSync(repo);
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("config", "user.email", "test@example.com");
git("config", "user.name", "Test");
writeFileSync(join(repo, "app.txt"), "v1\n");
git("add", "-A");
git("commit", "-qm", "first");

const { runExpedition, runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { campReviewBrief } = await import("../../src/services/run/changereview.service.ts");
const { longestChain } = await import("../../src/services/run/plans.service.ts");
const { lockFolders, canChangeFolders, foldersToLock, folderLocksForTests } = await import("../../src/services/projects/folderlock.service.ts");
const { likelyChecks, checkChanges, noChecksNote } = await import("../../src/services/projects/verify.service.ts");
const { withExpedition, withQuest } = await import("../../src/services/run/context.service.ts");
const { addLink, setLinkVerify, setLinkLsp } = await import("../../src/services/projects/links.service.ts");
const lsp = await import("../../src/services/code/lsp.service.ts");
const { setRunFoundChecks, runFoundChecksOn } = await import("../../src/services/outposts/settings.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { ROSTER } = await import("../../src/config/roster.ts");
const { rl, writeFileFor } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); lsp.killLspServersNow(); await api.close(); });

const link = addLink(repo, "write");
const L = `links/${link.name}`;

setAsker(async () => ""); // every plan is approved as it stands
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; api.seen.length = 0; });

const firstAsk = (b: any): string => { const c = b.messages[0].content; return typeof c === "string" ? c : c.map((x: any) => x.text ?? "").join("\n"); };
const went = (who: string) => api.seen.filter((s) => s.who === who && isFirstTurn(s.body)).length;
const at = (find: (e: any) => boolean) => events.findIndex(find);
const noticed = (re: RegExp) => events.some((e) => e.type === "notice" && re.test(e.text));
// A crew member's turn that writes one file, then reports.
const writes = (b: any, path: string, content: string, report: string): Reply =>
  isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path, content } }] } : { text: report };

// ---------- 1. Plan steps wait for the steps they come after ----------

test("a step marked (after …) sent beside the steps it comes after waits, and starts by itself when they're back", async () => {
  const refusals: string[] = [];
  let turn = 0;
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scout") return { text: "Scout: found it." };
    if (who === "Scribe") return { text: "Scribe: written up." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. (after 1) Scribe writes it up" } }] };
    if (/Not sent: step/.test(res)) refusals.push(res);
    turn++;
    // Sent before step 1 at all, then in the same turn as step 1 (and ahead of it).
    if (turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "write", step: 2 } }] };
    if (turn === 2) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "write", step: 2 } },
      { name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } },
    ] };
    return { text: "Done." };
  };
  const r = await runExpedition("Look it up and write it up");
  assert.equal(r.status, "done");
  assert.equal(turn, 3, "one turn sent both steps: the Quartermaster wasn't needed between them");
  assert.equal(refusals.length, 1, "refused once: alone, with step 1 never sent");
  assert.match(refusals[0], /Not sent: step 2 of the plan starts after step 1 \(not sent yet\)\. Dispatch that too, each with its step number\./);
  assert.match(refusals[0], /Step 2 can go out in the same turn as the steps it comes after: it waits, and starts by itself/);
  assert.equal(went("Scout"), 1);
  assert.equal(went("Scribe"), 1, "the Scribe set out once, after the Scout was back");
  assert.deepEqual(events.filter((e) => e.type === "dispatch").map((e) => [e.who, e.step]), [["Scout", 1], ["Scribe", 2]]);
  assert.ok(at((e) => e.type === "return" && e.who === "Scout") < at((e) => e.type === "dispatch" && e.who === "Scribe"), "the Scout was back before the Scribe set out");
  assert.ok(noticed(/Step 2 isn't sent: it starts after step 1/), "the user is shown why nothing went the first time");
  assert.ok(noticed(/Step 2 is ready, and starts by itself once step 1 is back/), "and that it waits the second time");
  const scribe = firstAsk(api.seen.find((s) => s.who === "Scribe" && isFirstTurn(s.body))!.body);
  assert.match(scribe, /^write\n\n---\n\(Added by the camp: this brief was written before step 1 of the plan finished/, "its brief, then what the camp adds");
  assert.match(scribe, /### Step 1 \(Scout\)\nScout: found it\./, "the step it waited for hands its report on");
  const both = api.seen.map((s) => lastToolResults(s.body)).find((t) => /Scribe's report/.test(t)) ?? "";
  assert.match(both, /Scout's report:\nScout: found it\./, "both reports come back to the turn that sent them");
  const approval = api.seen.map((s) => lastToolResults(s.body)).find((t) => /approved the plan/.test(t)) ?? "";
  assert.match(approval, /Dispatch every step you can brief now, in this one turn, the steps marked \(after …\) too/, "the Quartermaster is told the rule with the approval");
});

test("a whole chain goes out in one turn, in the plan's order, whatever order it was sent in", async () => {
  let turn = 0;
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout" || who === "Scribe" || who === "Warden") return { text: `${who} back.` };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. (after 1) Scribe writes it up\n3. (after 2) Warden reads it" } }] };
    if (++turn === 1) return { tools: [
      { name: "dispatch", input: { adventurer: "warden", brief: "read", step: 3 } },
      { name: "dispatch", input: { adventurer: "scribe", brief: "write", step: 2 } },
      { name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } },
    ] };
    return { text: "Done." };
  };
  assert.equal((await runExpedition("Three steps, one after another")).status, "done");
  assert.equal(turn, 2, "one turn to send all three, one to report");
  assert.deepEqual(events.filter((e) => e.type === "dispatch").map((e) => [e.who, e.step]), [["Scout", 1], ["Scribe", 2], ["Warden", 3]]);
  assert.ok(at((e) => e.type === "return" && e.who === "Scribe") < at((e) => e.type === "dispatch" && e.who === "Warden"));
  const warden = firstAsk(api.seen.find((s) => s.who === "Warden" && isFirstTurn(s.body))!.body);
  assert.match(warden, /### Step 2 \(Scribe\)\nScribe back\./);
  assert.doesNotMatch(warden, /### Step 1/, "only the steps it comes after, not theirs in turn");
});

test("a plan that is one long chain is sent back once to be made wider, before the user sees it; sent again as it is, it's shown", async () => {
  const deep = "1. a\n2. (after 1) b\n3. (after 2) c\n4. (after 3) d\n5. (after 4) e\n6. (after 5) f";
  const wide = "1. contracts\n2. (after 1) b\n3. (after 1) c\n4. (after 1) d\n5. (after 2, 3, 4) join them\n6. (after 5) review";
  assert.deepEqual(longestChain([{ n: 1, text: "a" }, { n: 2, text: "b", after: [1] }, { n: 3, text: "c", after: [1] }, { n: 4, text: "d", after: [2, 3] }]), [1, 2, 4]);
  assert.deepEqual(longestChain([{ n: 1, text: "a" }, { n: 2, text: "b" }]), [1]);
  const shown: string[] = [];
  setAsker(async (q: any) => { shown.push(String(q.body)); return ""; });
  const plansThen = (second: string) => (b: any): Reply => {
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: deep } }] };
    if (/Not shown to the user yet/.test(lastToolResults(b))) return { tools: [{ name: "submit_plan", input: { plan: second } }] };
    return { text: "Planned." };
  };
  try {
    script = plansThen(wide);
    assert.equal((await runExpedition("Build the whole thing")).status, "done");
    assert.deepEqual(shown, [wide], "the user saw only the wider plan");
    const told = api.seen.map((s) => lastToolResults(s.body)).find((t) => /Not shown to the user yet/.test(t)) ?? "";
    assert.match(told, /a chain 6 steps long \(1 → 2 → 3 → 4 → 5 → 6\)/);
    assert.match(told, /only one of them ever works at a time/);
    assert.ok(noticed(/plan was a chain 6 steps long.*asked for a wider one/));
    assert.deepEqual(events.find((e) => e.type === "plan")?.steps.map((x: any) => x.after ?? []), [[], [1], [1], [1], [2, 3, 4], [5]]);
    // The same plan again: every marker is real, the Quartermaster says, so it goes to the user as it is.
    shown.length = 0; events.length = 0;
    script = plansThen(deep);
    assert.equal((await runExpedition("Build it in order")).status, "done");
    assert.deepEqual(shown, [deep]);
    assert.equal(events.filter((e) => e.type === "notice" && /asked for a wider one/.test(e.text)).length, 1, "asked once, not twice");
  } finally {
    setAsker(async () => "");
  }
});

test("a fix to a step's work goes back to whoever did it, with their own transcript and report in front of them: dispatch with follows", async () => {
  let turn = 0;
  const sentBack = (b: any) => /Outpost note: you finished this work/.test(JSON.stringify(b.messages.at(-1).content));
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scribe") return { text: sentBack(b) ? "Fixed the heading." : "Wrote the page." };
    if (who === "Scout") return { text: "Scout back." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scribe writes the page\n2. Scout checks the facts" } }] };
    if (++turn === 1) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "write the page", step: 1 } },
      { name: "dispatch", input: { adventurer: "scout", brief: "check the facts", step: 2 } },
    ] };
    if (turn === 2) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "the heading is wrong: fix it", follows: 1 } },
      { name: "dispatch", input: { adventurer: "scout", brief: "check the page again", follows: 1 } }, // not who did step 1: a fresh run
    ] };
    return { text: "Done." };
  };
  assert.equal((await runExpedition("A page, then a fix")).status, "done");
  const scribe = api.seen.filter((s) => s.who === "Scribe").map((s) => s.body.messages);
  assert.equal(scribe.length, 2);
  assert.equal(scribe[1].length, 3, "the brief, the report, and why it's back");
  assert.equal(firstAsk({ messages: scribe[1] }), firstAsk({ messages: scribe[0] }), "starting from the brief it was first given");
  assert.match(JSON.stringify(scribe[1][1].content), /Wrote the page\./, "its own report is still there");
  assert.match(JSON.stringify(scribe[1][2].content), /you finished this work[\s\S]*the heading is wrong: fix it/);
  assert.ok(noticed(/^Scribe picks step 1's work back up/));
  const scout = api.seen.filter((s) => s.who === "Scout").map((s) => s.body.messages.length);
  assert.deepEqual(scout, [1, 1], "someone else sent after that step starts fresh");
  const reports = api.seen.filter((s) => s.who === "Quartermaster").map((s) => lastToolResults(s.body)).join("\n");
  assert.match(reports, /Scribe's report:\nFixed the heading\./);
});

test("only steps of the plan are held: a dispatch with no step number goes, and a plan with no markers holds nothing", async () => {
  let turn = 0;
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout" || who === "Scribe") return { text: `${who} back.` };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. (after 1) Scribe writes it up" } }] };
    if (++turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "a side errand" } }] };
    return { text: "Done." };
  };
  assert.equal((await runExpedition("An errand outside the plan")).status, "done");
  assert.equal(went("Scribe"), 1, "no step number: nothing to wait for");

  turn = 0;
  api.seen.length = 0;
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout" || who === "Scribe") return { text: `${who} back.` };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. Scribe writes it up" } }] };
    if (++turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "write", step: 2 } }] };
    return { text: "Done." };
  };
  assert.equal((await runExpedition("Out of order, and allowed to be")).status, "done");
  assert.equal(went("Scribe"), 1, "step 2 has no (after …): it can go first");
});

test("a revised plan keeps what was finished: an unchanged step stays done, a reworded one has to run again", async () => {
  const refusals: string[] = [];
  let turn = 0;
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scout" || who === "Scribe" || who === "Warden") return { text: `${who} back.` };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. (after 1) Scribe writes it up" } }] };
    if (/Not sent: step/.test(res)) refusals.push(res);
    turn++;
    if (turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } }] };
    // Step 1 as it was, a new step 3 after it: step 1 is still done.
    if (turn === 2) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. (after 1) Scribe writes it up\n3. (after 1) Warden reads it" } }] };
    if (turn === 3) return { tools: [{ name: "dispatch", input: { adventurer: "warden", brief: "read", step: 3 } }] };
    // Step 1 is now different work: what was done under the old words doesn't count for it.
    if (turn === 4) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks up something else\n2. (after 1) Scribe writes it up" } }] };
    if (turn === 5) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "write", step: 2 } }] };
    return { text: "Done." };
  };
  assert.equal((await runExpedition("Plan, then change the plan")).status, "done");
  assert.equal(went("Warden"), 1, "step 3 went: step 1 was already done under the plan before");
  assert.equal(went("Scribe"), 0);
  assert.equal(refusals.length, 1);
  assert.match(refusals[0], /step 2 of the plan starts after step 1 \(not sent yet\)/);
});

// ---------- 2. One writer at a time in a linked folder ----------

// Holds the first writer's first reply until it is known which way the two ran: the other
// writer's request arrives while the first is still out (side by side in the folder), or the
// camp says the other is waiting for the folder (taking turns). One or the other always happens.
function watchTwoWriters() {
  const out = new Set<string>();
  let overlapped = false;
  let letGo!: () => void;
  const settled = new Promise<void>((ok) => (letGo = ok));
  const giveUp = setTimeout(letGo, 15_000); // never reached unless neither happened; then the asserts say so
  const off = onEvent((e: any) => { if (e.type === "notice" && /is waiting for .* to finish in links\//.test(e.text)) letGo(); });
  return {
    asked: async (name: string) => {
      out.add(name);
      if (out.size === 2) { overlapped = true; letGo(); }
      await settled;
    },
    back: (name: string) => out.delete(name),
    done: () => { clearTimeout(giveUp); letGo(); if (typeof off === "function") off(); },
    overlapped: () => overlapped,
  };
}

// Two writers in one git repository no longer take turns: each gets its own worktree and both
// land in the folder (src/services/projects/questtrees.service.test.ts has the rest, and the folder that isn't a
// repository, where they still take turns).
test("two quests that change files in the same linked repository work side by side in worktrees, and both land in the folder", async () => {
  const watch = watchTwoWriters();
  script = async (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scribe" || who === "Artificer") {
      if (isFirstTurn(b)) { await watch.asked(who); return { tools: [{ name: "write_file", input: { path: `${L}/${who}.txt`, content: `${who} was here\n` } }] }; }
      watch.back(who);
      return { text: `${who} wrote its file.` };
    }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scribe", brief: "write your file" } },
      { name: "dispatch", input: { adventurer: "artificer", brief: "write your file" } },
    ] };
    return { text: "Both back." };
  };
  const r = await runExpedition("Two changes in one folder").finally(watch.done);
  assert.equal(r.status, "done");
  assert.ok(watch.overlapped(), "both quests were working at the same time");
  assert.ok(!noticed(/is waiting for .* to finish in links\//), "neither waited for the folder");
  assert.deepEqual(events.filter((e) => e.type === "quest_tree").map((e) => `${e.who} ${e.state}`).sort(), ["Artificer merged", "Artificer working", "Scribe merged", "Scribe working"]);
  assert.equal(readFileSync(join(repo, "Scribe.txt"), "utf8"), "Scribe was here\n");
  assert.equal(readFileSync(join(repo, "Artificer.txt"), "utf8"), "Artificer was here\n");
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 }, "the folder is free again");
});

// A quest's language servers run in its worktree (the PostEdit check starts one there). When the
// worktree comes down they're stopped first, and gone by the time it has: the main checkout's own
// server is the same one throughout.
test("a quest's language servers stop when its worktree comes down; the folder's own keeps running", async () => {
  lsp.setLspSeams({ detect: () => ({ bin: process.execPath, args: [join(import.meta.dirname, "..", "fixtures", "stub-lsp.mjs")] }), kind: null, quietMs: 40, noNewsMs: 300 });
  setLinkLsp(link.name, { on: true, withoutSandbox: true });
  const watch = watchTwoWriters();
  try {
    lsp.lspWarm({ ...link, lsp: { on: true, withoutSandbox: true } }, [join(repo, "app.ts")]);
    const own = lsp.lspServers().find((s) => s.root === repo);
    assert.ok(own?.pid, "the folder's own server started");
    const inTrees = new Map<number, string>(); // pid → root, of every server seen in a worktree
    const aliveAtLanding: number[] = [];
    const off = onEvent((e: any) => {
      if (e.type !== "quest_tree" || e.state === "working") return;
      for (const [pid] of inTrees) { try { process.kill(pid, 0); aliveAtLanding.push(pid); } catch { /* gone */ } }
    });
    script = async (b) => {
      const who = whoAsks(b), res = lastToolResults(b);
      if (who === "Scribe" || who === "Artificer") {
        if (isFirstTurn(b)) { await watch.asked(who); return { tools: [{ name: "write_file", input: { path: `${L}/${who}.ts`, content: `export const ${who} = 1;\n` } }] }; }
        for (const s of lsp.lspServers()) if (s.root !== repo && s.pid) inTrees.set(s.pid, s.root);
        watch.back(who);
        return { text: `${who} wrote its file.` };
      }
      if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
      if (res.includes("approved the plan")) return { tools: [
        { name: "dispatch", input: { adventurer: "scribe", brief: "write your file" } },
        { name: "dispatch", input: { adventurer: "artificer", brief: "write your file" } },
      ] };
      return { text: "Both back." };
    };
    const r = await runExpedition("Two changes, servers on").finally(() => { watch.done(); if (typeof off === "function") off(); });
    assert.equal(r.status, "done");
    assert.ok(inTrees.size >= 1, "a server ran in a quest's worktree");
    assert.ok([...inTrees.values()].every((root) => root !== repo && !root.startsWith(repo + "/")));
    assert.deepEqual(aliveAtLanding, [], "each worktree's server was gone when its quest came back");
    assert.deepEqual(lsp.lspServers().map((s) => s.root), [repo], "only the folder's own is left");
    assert.equal(lsp.lspServers()[0].pid, own!.pid, "and it's the same one, still warm");
  } finally {
    setLinkLsp(link.name, { on: false });
    lsp.stopLspServers();
    lsp.setLspSeams({});
  }
});

// Side by side, proven by order as in agent.test.ts: each reply is held until both have asked.
function holdUntilBothAsk(giveUpMs = 10_000) {
  const out = new Set<string>();
  let together = false;
  let letGo!: () => void;
  const held = new Promise<void>((ok) => (letGo = ok));
  const giveUp = setTimeout(letGo, giveUpMs);
  return {
    asked: async (name: string) => { out.add(name); if (out.size === 2) { together = true; letGo(); } await held; out.delete(name); },
    done: () => { clearTimeout(giveUp); letGo(); },
    together: () => together,
  };
}

test("quests that only read stay side by side with one that writes", async () => {
  const hold = holdUntilBothAsk();
  script = async (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer" || who === "Warden") { await hold.asked(who); return { text: `${who} back.` }; }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "artificer", brief: "build" } },
      { name: "dispatch", input: { adventurer: "warden", brief: "read" } },
    ] };
    return { text: "Both back." };
  };
  const r = await runExpedition("Build and read").finally(hold.done);
  assert.equal(r.status, "done");
  assert.ok(hold.together(), "the Warden waited for the Artificer, though it changes nothing");
  assert.ok(!noticed(/is waiting for .* to finish in links\//));
});

test("who takes a folder: those who can change files in it, and only for folders linked with edit access", async () => {
  assert.deepEqual(
    Object.fromEntries(["scout", "scribe", "artificer", "warden", "wizard", "surveyor"].map((id) => [id, canChangeFolders(ROSTER[id])])),
    { scout: false, scribe: true, artificer: true, warden: false, wizard: true, surveyor: false },
    "the Scout's and the Surveyor's write_file is kept to their own outputs; the Warden has nothing that writes");
  const seen = await withExpedition({ id: "exp-folders" }, async () => ({ writer: foldersToLock(ROSTER.artificer), reader: foldersToLock(ROSTER.warden) }));
  assert.deepEqual(seen.writer, [{ name: link.name, root: repo }]);
  assert.deepEqual(seen.reader, []);
});

test("the Surveyor saves a report in its own outputs folder and can write nowhere else: no linked folder, by any path", async () => {
  const kit = ROSTER.surveyor.tools.map((t: any) => t.def.name as string);
  assert.deepEqual(kit.filter((n: string) => ["write_file", "edit_file", "bash", "process_start", "post_review", "describe_pull_request"].includes(n)), ["write_file"], "one tool that writes a file, and no shell or edits");
  const tool = ROSTER.surveyor.tools.find((t: any) => t.def.name === "write_file")!;
  assert.equal(tool.outputsOnly, true, "and it's the one kept to outputs, which takes no folder and gets no worktree");
  const write = (path: string) => Promise.resolve(tool.run!({ path, content: "planted" }, {} as any)).then(String, (e) => `threw: ${e.message}`);
  const own = "camp/agents/surveyor/outputs";

  assert.match(await write(`${own}/audits/open-endpoints.md`), /^Wrote 7 chars/);
  assert.equal(readFileSync(join(own, "audits/open-endpoints.md"), "utf8"), "planted");

  // The linked folder is one the conversation may edit, so the Artificer's write_file gets in: the limit is the Surveyor's own.
  assert.match(String(await writeFileFor("artificer").run!({ path: `${L}/by-artificer.txt`, content: "x" }, {} as any)), /^Wrote/);
  const before = git("status", "--porcelain");
  const outside = [
    `${L}/planted.ts`, join(repo, "planted.ts"), "planted.ts", "camp/wiki/notes/planted.md", "camp/agents/scout/outputs/planted.md",
    "camp/agents/surveyor/memory.md", `${own}/../memory.md`, `${own}/../../../../planted.ts`, `${own}/../../../../${L}/planted.ts`,
  ];
  for (const path of outside) assert.match(await write(path), /only write inside camp\/agents\/surveyor\/outputs|^threw: /, path);

  // A folder in outputs/ that is really the linked folder (a teammate's shell could leave one): its path is under outputs/, where it leads isn't.
  symlinkSync(repo, join(own, "repo"));
  symlinkSync(join(repo, "README.md"), join(own, "readme-link.md"));
  for (const path of [`${own}/repo/planted.ts`, `${own}/repo/src/deep/planted.ts`, `${own}/readme-link.md`]) assert.match(await write(path), /only write inside camp\/agents\/surveyor\/outputs|^threw: /, path);
  rmSync(join(own, "repo")); rmSync(join(own, "readme-link.md"));

  assert.equal(git("status", "--porcelain"), before, "nothing in the linked folder changed");
  for (const left of ["planted.ts", "camp/wiki/notes/planted.md", "camp/agents/scout/outputs/planted.md", join(repo, "src")]) assert.ok(!existsSync(left), `${left} wasn't made`);
  assert.notEqual(existsSync("camp/agents/surveyor/memory.md") ? readFileSync("camp/agents/surveyor/memory.md", "utf8") : "", "planted");
  rmSync(join(repo, "by-artificer.txt"));
});

test("the folder lock: first come first served, all folders taken at once, and Stop ends the wait", async () => {
  const order: string[] = [];
  const a = await lockFolders(["/x"], "A");
  assert.ok(a);
  const b = lockFolders(["/x", "/y"], "B", undefined, (holder, folder) => order.push(`B waits for ${holder} in ${folder}`)).then((free) => { order.push("B in"); return free; });
  const c = lockFolders(["/x"], "C", undefined, (holder) => order.push(`C waits for ${holder}`)).then((free) => { order.push("C in"); return free; });
  // B is waiting for /x and holds nothing meanwhile: /y is still free for someone else.
  const d = await lockFolders(["/y"], "D");
  assert.ok(d, "a quest waiting for one folder doesn't sit on another");
  d();
  assert.equal(folderLocksForTests.now().waiting, 2);
  a();
  a(); // freeing twice frees once
  const freeB = await b;
  assert.deepEqual(order, ["B waits for A in /x", "C waits for A", "B in"], "B came first, so B goes first");
  assert.deepEqual(folderLocksForTests.now().held, { "/x": "B", "/y": "B" });
  freeB!();
  (await c)!();
  assert.equal(order.at(-1), "C in");

  const stop = new AbortController();
  const held = await lockFolders(["/z"], "A");
  const waiting = lockFolders(["/z"], "B", stop.signal);
  stop.abort();
  assert.equal(await waiting, null, "stopped while waiting: it never takes the folder");
  assert.deepEqual(folderLocksForTests.now(), { held: { "/z": "A" }, waiting: 0 });
  held!();
  assert.equal(await lockFolders(["/z"], "B", stop.signal), null, "already stopped: it doesn't take a free folder either");
  assert.ok(await lockFolders([], "nobody"), "nothing to take: straight through");
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
});

test("talking to a crew member directly waits for the folder too, and is told why", async () => {
  const taken = await lockFolders([repo], "Scribe"); // someone else's quest is in the folder
  let asked!: () => void;
  const artificerAsked = new Promise<void>((ok) => (asked = ok));
  script = (b) => { if (whoAsks(b) === "Artificer") asked(); return { text: "Artificer back." }; };
  const waitingNotice = new Promise<void>((ok) => onEvent((e: any) => { if (e.type === "notice" && /Waiting for Scribe's \{quest\} to finish in links\//.test(e.text)) ok(); }));
  const run = runDirect("artificer", "Change something");
  await waitingNotice;
  assert.equal(went("Artificer"), 0, "nothing was asked of the model while the folder was taken");
  taken!();
  await artificerAsked;
  assert.equal((await run)?.status, "done");
  assert.deepEqual(folderLocksForTests.now(), { held: {}, waiting: 0 });
});

// ---------- 3. Review and checks that don't depend on what the prompt asks for ----------

const FINDINGS = "```findings\n[]\n```";
// A Quartermaster that has the Artificer change one file and then reports, with or without a review of its own.
function changeThenReport(file: string, opts: { ownReview?: boolean; warden?: (b: any) => Reply } = {}) {
  let turn = 0;
  return (b: any): Reply => {
    const who = whoAsks(b);
    if (who === "Artificer") return writes(b, `${L}/${file}`, `export const at = ${Date.now()};\n`, "Artificer: changed it.");
    if (who === "Warden") return opts.warden?.(b) ?? { text: `Warden: read it, nothing wrong.\n${FINDINGS}` };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer makes the change" } }] };
    turn++;
    if (turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "make the change" } }] };
    if (turn === 2 && opts.ownReview) return { tools: [{ name: "dispatch", input: { adventurer: "warden", brief: "review the change" } }] };
    return { text: "Done: the change is made." };
  };
}

test("review on: a change nobody reviewed is reviewed before the summary goes out, whatever the Quartermaster did", async () => {
  script = changeThenReport("feature.ts");
  const r = await runExpedition("Add the feature\nand keep it small", { review: true });
  assert.equal(r.status, "done");
  assert.equal(went("Warden"), 1, "the camp sent the Warden itself");
  const brief = firstAsk(api.seen.find((s) => s.who === "Warden")!.body);
  assert.match(brief, /What the user asked for:\n> Add the feature\n> and keep it small/);
  assert.match(brief, new RegExp(`Files changed:\\n- ${L}/feature\\.ts \\(created\\)`));
  assert.match(brief, /```findings/, "the brief asks for findings in the usual form");
  assert.match(r.text, /^Done: the change is made\.\n\n## Review\n/);
  assert.match(r.text, /Warden: read it, nothing wrong\./);
  assert.ok(noticed(/Review is on and this change hasn't been reviewed: sending Warden/));
  const end = events.find((e) => e.type === "expedition_end");
  assert.match(end.text, /## Review/, "the record of the run carries the review");
  assert.ok(at((e) => e.type === "return" && e.who === "Warden") < at((e) => e.type === "expedition_end"), "the review was back before the run ended");
  assert.ok(events.some((e) => e.type === "text" && e.depth === 0 && /^## Review/.test(e.text)), "and it is shown under the summary as it arrives");
});

test("review on: no second review when the Quartermaster had the change reviewed", async () => {
  script = changeThenReport("reviewed.ts", { ownReview: true });
  const r = await runExpedition("Add it and review it", { review: true });
  assert.equal(went("Warden"), 1);
  assert.doesNotMatch(r.text, /## Review/);
});

test("nobody is sent to review when review is off, the change is only docs, or nothing changed", async () => {
  script = changeThenReport("unreviewed.ts");
  let r = await runExpedition("Review is off here", { review: false });
  assert.doesNotMatch(r.text, /## Review/);

  script = changeThenReport("NOTES.md");
  r = await runExpedition("Only notes", { review: true });
  assert.doesNotMatch(r.text, /## Review/);

  script = () => ({ text: "Nothing to change." });
  r = await runExpedition("A question", { review: true });
  assert.equal(r.text, "Nothing to change.");
  assert.equal(went("Warden"), 0);
});

test("review on: a review that doesn't finish is said plainly, not passed off as a review", async () => {
  script = changeThenReport("refused.ts", { warden: () => ({ text: "", stop: "refusal" }) });
  const r = await runExpedition("Add it", { review: true });
  assert.equal(r.status, "done");
  assert.match(r.text, /## Review\nReview is on, so the camp sent Warden to review this change before the summary went out, but the review didn't finish \(refused\)\. The change has not been reviewed\./);
});

test("the review brief is written by the camp: the ask, the files, and a long list cut short", () => {
  const many = Array.from({ length: 70 }, (_, i) => ({ path: `${L}/f${i}.ts`, change: "modified" }));
  const brief = campReviewBrief("", many);
  assert.match(brief, /> \(not given\)/);
  assert.match(brief, /- links\/web\/f59\.ts \(modified\)\n- … and 10 more/);
  assert.doesNotMatch(brief, /f60\.ts/);
  assert.match(brief, /Don't change any files\./);
});

test("likely checks are found from what the folder holds, in fixed forms only", () => {
  const dir = (files: Record<string, string>) => {
    const d = mkdtempSync(join(scratch, "found-"));
    for (const [name, body] of Object.entries(files)) writeFileSync(join(d, name), body);
    return d;
  };
  const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });
  assert.deepEqual(likelyChecks(dir({ "package.json": pkg({ test: "node --test", typecheck: "tsc --noEmit", lint: "eslint .", build: "vite build", deploy: "rm -rf /" }) })),
    ["npm run typecheck", "npm run lint", "npm test"], "only typecheck, lint and test, by name: never what a script says");
  assert.deepEqual(likelyChecks(dir({ "package.json": pkg({ test: 'echo "Error: no test specified" && exit 1', lint: "eslint ." }), "pnpm-lock.yaml": "" })), ["pnpm run lint"], "the test script npm init leaves isn't one");
  assert.deepEqual(likelyChecks(dir({ "package.json": pkg({ test: "vitest" }), "yarn.lock": "" })), ["yarn run test"]);
  assert.deepEqual(likelyChecks(dir({ Makefile: "build:\n\tcc main.c\ntest: build\n\t./a.out\ncheck := not a target\nlint :\n\ttrue\n" })), ["make lint", "make test"]);
  assert.deepEqual(likelyChecks(dir({ "Cargo.toml": "[package]\n" })), ["cargo check", "cargo test"]);
  assert.deepEqual(likelyChecks(dir({ "go.mod": "module x\n" })), ["go vet ./...", "go test ./..."]);
  assert.deepEqual(likelyChecks(dir({ "package.json": "{ not json", "README.md": "hi" })), []);
  assert.equal(likelyChecks(dir({ "package.json": pkg({ test: "t", typecheck: "t", lint: "t" }), Makefile: "check:\nlint:\ntest:\n", "Cargo.toml": "", "go.mod": "" })).length, 6, "never a long list");
});

test("a folder with no checks says so: nothing ran, here is what could, and nobody is sent back for it", async () => {
  const run = (expedition: string, quest: string, path: string) => withExpedition({ id: expedition }, () => withQuest(quest, async () => {
    await writeFileFor("artificer").run!({ path, content: "x\n" });
    return checkChanges(quest, { who: "Artificer", emoji: "🔨" });
  }));
  let out = await run("exp-none", "q-none", `${L}/src/a.ts`);
  assert.equal(out.text, `No automatic checks ran in ${L}: none are set up for that folder. The camp found none there it could suggest.`);
  assert.deepEqual(out.unchecked, [{ link: link.name, found: [] }]);

  writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { test: "node -e \"require('fs').writeFileSync('ran.txt','yes')\"", lint: "node -e \"process.exit(3)\"" } }));
  out = await run("exp-found", "q-found", `${L}/src/b.ts`);
  assert.equal(out.text, noChecksNote(link.name, ["npm run lint", "npm test"]));
  assert.match(out.text, /Likely ones found there: `npm run lint`, `npm test`\. Added as the folder's checks/);
  assert.doesNotMatch(out.text, /^✗ /m, "nothing failed: the fix loop has nothing to act on");
  assert.deepEqual(out.unchecked, [{ link: link.name, found: ["npm run lint", "npm test"] }]);
  assert.throws(() => readFileSync(join(repo, "ran.txt")), "found commands are not run unless that is turned on");

  out = await run("exp-docs", "q-docs", `${L}/docs/guide.md`);
  assert.deepEqual(out, { text: "", unchecked: [], ran: {} }, "a docs-only change isn't flagged");

  setLinkVerify(link.name, ["test -f package.json"]);
  out = await run("exp-set", "q-set", `${L}/src/c.ts`);
  assert.match(out.text, new RegExp(`^Automatic checks in ${L} \\(run by the camp after the changes\\):\\n✓ test -f package\\.json`));
  assert.deepEqual(out.unchecked, [], "your own checks ran: nothing to flag");
  setLinkVerify(link.name, []);
});

test("found checks run only when that is turned on, and then say where they came from", async () => {
  assert.equal(runFoundChecksOn(), false, "off unless you turn it on");
  setRunFoundChecks(true);
  try {
    const out = await withExpedition({ id: "exp-auto" }, () => withQuest("q-auto", async () => {
      await writeFileFor("artificer").run!({ path: `${L}/src/d.ts`, content: "x\n" });
      return checkChanges("q-auto", { who: "Artificer", emoji: "🔨" });
    }));
    assert.match(out.text, new RegExp(`^Automatic checks in ${L} \\(none are set up for it: these were found there and run by the camp after the changes\\):`));
    assert.match(out.text, /✗ npm run lint\n/);
    assert.match(out.text, /✓ npm test/);
    assert.equal(readFileSync(join(repo, "ran.txt"), "utf8"), "yes");
    assert.deepEqual(out.unchecked, []);
  } finally {
    setRunFoundChecks(false);
  }
  assert.equal(runFoundChecksOn(), false);
});

test("the summary says which folders nothing checked, without the Quartermaster having to pass it on", async () => {
  script = changeThenReport("unchecked.ts");
  const r = await runExpedition("Change it", { review: false });
  assert.equal(r.status, "done");
  assert.match(r.text, new RegExp(`^Done: the change is made\\.\\n\\nNo automatic checks ran in ${L}: none are set up for that folder\\. Likely ones found there: \`npm run lint\`, \`npm test\`\\.`));
  const report = api.seen.map((s) => lastToolResults(s.body)).find((t) => /Artificer's report:/.test(t)) ?? "";
  assert.match(report, /Artificer: changed it\.\n\nNo automatic checks ran in/, "the Quartermaster sees it with the report too");
  assert.equal(went("Artificer"), 1, "it isn't a failure: nobody is sent back");
});

// ---------- A run that broke off with a plan standing, picked up again ----------

test("a plan picked up after its run broke off: the step that finished isn't sent again, and the step that was cut off gets its own transcript back", async (t) => {
  const { RUNS_DIR, runsSettled, savedRun } = await import("../../src/stores/runstore.store.ts");
  const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
  const { readdirSync } = await import("node:fs");
  setRetryWaitsForTests([]); // a reply that fails here fails for good: nothing is asked for again after a wait
  t.after(() => setRetryWaitsForTests(null));
  const kept = () => readdirSync(RUNS_DIR).filter((n) => n.startsWith("pick-1_")).sort();
  const PLAN = "1. Scribe drafts the page\n2. (after 1) Scribe polishes the page";
  const brief = (b: any) => firstAsk(b).split("\n")[0];
  const restored = (b: any) => JSON.stringify(b.messages).includes("this task broke off part-way and was picked up again");
  // The Scribe: drafts in one reply; polishing reads a file first, and the API fails under it the first time.
  let polishFails = true;
  const scribe = (b: any): Reply => {
    if (brief(b).startsWith("draft")) return { text: `Scribe: ${brief(b)}, done.` };
    if (isFirstTurn(b) && !restored(b)) return { tools: [{ name: "read_file", input: { path: "wiki/none.md" } }] };
    return polishFails ? { status: 400 } : { text: "Scribe: polished." };
  };

  // The run breaks off: step 1 is back done, step 2 failed part-way, and then the Quartermaster's own turn fails.
  let turn = 0;
  script = (b) => {
    if (whoAsks(b) === "Scribe") return scribe(b);
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
    if (++turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "draft", step: 1 } }, { name: "dispatch", input: { adventurer: "scribe", brief: "polish", step: 2 } }] };
    return { status: 400 };
  };
  await assert.rejects(runExpedition("Write the page", { id: "pick-1" }));
  await runsSettled();
  assert.deepEqual(kept(), ["pick-1_plan-board.json", "pick-1_quartermaster.json", "pick-1_scribe.json"], "the board is left with the transcripts of what broke off");
  const board = JSON.parse(readFileSync(`${RUNS_DIR}/pick-1_plan-board.json`, "utf8"));
  assert.equal(board.run, "pick-1");
  assert.deepEqual(board.done, [{ n: 1, who: "Scribe", report: "Scribe: draft, done.", work: { status: "done", places: [] } }]);
  assert.equal(savedRun(`${RUNS_DIR}/pick-1_scribe.json`)?.work, "step:2", "the saved transcript says which step it was for");

  // The reply that picks it up. Its Quartermaster asks for step 1 again (twice), then for step 2.
  events.length = 0; api.seen.length = 0; turn = 0; polishFails = false;
  const answers: string[] = [];
  script = (b) => {
    if (whoAsks(b) === "Scribe") return scribe(b);
    const res = lastToolResults(b);
    if (/approved the plan/.test(res)) turn = 1; else if (turn) turn++;
    if (turn) answers.push(res);
    if (!turn) return { tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
    if (turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "draft", step: 1 } }] };
    if (turn === 2) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "draft the footer too", step: 1 } }] };
    if (turn === 3) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "polish", step: 2 } }] };
    return { text: "The page is written." };
  };
  const r = await runExpedition("Carry on", { id: "pick-2", replyTo: "pick-1" });
  assert.equal(r.status, "done");
  assert.deepEqual(events.find((e) => e.type === "plan")?.done, [1], "the plan's list has step 1 as done already");
  // Asked for again as it was: answered with its record, and nobody sent.
  assert.match(answers[1], /^Not sent: step 1 of the plan finished before this expedition was picked up again \(Scribe\)/);
  assert.match(answers[1], /What it reported then:\nScribe: draft, done\./);
  assert.ok(noticed(/Step 1 finished before this was picked up again/));
  // Asked for a second time, with more to do: it goes, as a quest that starts fresh. Step 2's transcript isn't its to take.
  assert.match(answers[2], /Scribe's report:\nScribe: draft the footer too, done\./);
  const footer = api.seen.find((s) => s.who === "Scribe" && brief(s.body).startsWith("draft the footer"))!.body;
  assert.equal(restored(footer), false, "step 1's new quest is not handed step 2's work");
  assert.equal(footer.messages.length, 1);
  // Step 2 goes without waiting for step 1, and carries on from the transcript it had when it broke off.
  assert.equal(noticed(/Step 2 isn't sent/), false);
  assert.match(answers[3], /Scribe's report:\nScribe: polished\./);
  const polish = api.seen.filter((s) => s.who === "Scribe" && brief(s.body) === "polish");
  assert.equal(polish.length, 1, "one more reply was all it needed");
  assert.equal(restored(polish[0].body), true);
  assert.equal(polish[0].body.messages[1].content.find((x: any) => x.type === "tool_use").name, "read_file", "what it had done is in front of it");
  assert.deepEqual(events.filter((e) => e.type === "dispatch").map((e) => [e.who, e.step]), [["Scribe", 1], ["Scribe", 2]]);
  await runsSettled();
  assert.deepEqual(kept(), [], "and when the run that picked it up is done, nothing of either is left");
});

test("a small change sent straight out with no plan is kept as a plan of one step: picked up after a break, it isn't sent again", async (t) => {
  const { RUNS_DIR, runsSettled } = await import("../../src/stores/runstore.store.ts");
  const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
  setRetryWaitsForTests([]);
  t.after(() => setRetryWaitsForTests(null));
  const SMALL = { name: "dispatch", input: { adventurer: "scribe", brief: "Fix the typo in the README", size: "small" } };
  // The Scribe is back done, then the Quartermaster's own turn fails: the run breaks off.
  let turn = 0;
  script = (b) => {
    if (whoAsks(b) === "Scribe") return { text: "Scribe: fixed." };
    if (isFirstTurn(b)) return { tools: [SMALL] };
    return ++turn === 1 ? { status: 400 } : { text: "?" };
  };
  await assert.rejects(runExpedition("Fix the typo", { id: "straight-1" }));
  await runsSettled();
  assert.ok(!events.some((e) => e.type === "plan" || (e.type === "tool" && e.tool === "submit_plan")), "no plan was drawn up");
  const board = JSON.parse(readFileSync(`${RUNS_DIR}/straight-1_plan-board.json`, "utf8"));
  assert.deepEqual(board.steps, [{ n: 1, text: "Scribe: Fix the typo in the README" }]);
  assert.deepEqual(board.done, [{ n: 1, who: "Scribe", report: "Scribe: fixed.", work: { status: "done", places: [] } }]);

  // Picked up (its transcript restored): the same small change asked for again is answered with its record, with no plan asked for.
  events.length = 0; api.seen.length = 0;
  const answers: string[] = [];
  let calls = 0;
  script = (b) => {
    if (whoAsks(b) === "Scribe") return { text: "Scribe: fixed again." };
    if (++calls === 1) return { tools: [SMALL] };
    answers.push(lastToolResults(b));
    return { text: "The typo is fixed." };
  };
  const r = await runExpedition("Carry on", { id: "straight-2", replyTo: "straight-1" });
  assert.equal(r.status, "done");
  assert.match(answers[0], /^Not sent: step 1 of the plan finished before this expedition was picked up again \(Scribe\)/);
  assert.equal(went("Scribe"), 0);
  await runsSettled();
});

test("a run picked up after it broke off still has the change made before the break reviewed, sized and flagged for missing checks", async (t) => {
  const { RUNS_DIR, runsSettled } = await import("../../src/stores/runstore.store.ts");
  const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
  setRetryWaitsForTests([]);
  t.after(() => setRetryWaitsForTests(null));
  const PLAN = "1. Artificer makes the change\n2. (after 1) Artificer tidies up after it";
  const big = Array.from({ length: 60 }, (_, i) => `export const line${i} = ${i};`).join("\n") + "\n";
  // Run one: step 1 changes a file in the linked folder (60 lines, sent as full work), comes back
  // done, and the Quartermaster's next turn fails: the run breaks off with step 2 never sent.
  const breakOff = async (id: string, file: string) => {
    let turn = 0;
    script = (b) => {
      if (whoAsks(b) === "Artificer") return writes(b, `${L}/${file}`, big, "Artificer: made the change.");
      if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
      if (++turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "make the change", step: 1 } }] };
      return { status: 400 };
    };
    await assert.rejects(runExpedition("Make the change", { id, review: true }));
    await runsSettled();
  };
  // The reply that picks it up: step 1, if asked for again, is answered with its record; step 2 goes as given; and the Quartermaster reports.
  const pickUp = async (id: string, replyTo: string, step2: (b: any) => Reply, opts: { size?: "small"; skipStep1?: boolean } = {}) => {
    events.length = 0; api.seen.length = 0;
    let turn = 0;
    script = (b) => {
      const who = whoAsks(b);
      if (who === "Warden") return { text: `Warden: read it all.\n${FINDINGS}` };
      if (who === "Artificer") return step2(b);
      if (/approved the plan/.test(lastToolResults(b))) turn = 1; else if (turn) turn++;
      if (!turn) return { tools: [{ name: "submit_plan", input: { plan: PLAN } }] };
      const now = opts.skipStep1 ? turn + 1 : turn;
      if (now === 1) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "make the change", step: 1 } }] };
      if (now === 2) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "tidy up", step: 2, ...(opts.size ? { size: opts.size } : {}) } }] };
      return { text: "Done: all of it." };
    };
    const r = await runExpedition("Carry on", { id, replyTo, review: true });
    assert.equal(r.status, "done");
    assert.equal(went("Artificer"), 1, "step 1 isn't sent again: only step 2 goes");
    return r;
  };
  const wardenBrief = () => firstAsk(api.seen.find((s) => s.who === "Warden")!.body);

  // Step 2 changes nothing: the change from before the break is still reviewed, and still flagged as unchecked.
  await breakOff("rev-1", "before.ts");
  let r = await pickUp("rev-2", "rev-1", () => ({ text: "Artificer: nothing needed tidying." }));
  assert.equal(went("Warden"), 1, "the change made before the break is sent for review");
  assert.match(wardenBrief(), new RegExp(`Files changed:\\n- ${L}/before\\.ts \\(created\\)`));
  assert.match(r.text, /^Done: all of it\.\n\n## Review\n/);
  assert.match(r.text, new RegExp(`No automatic checks ran in ${L}: none are set up for that folder\\.`), "nor is its missing check forgotten");

  // Step 2 is a one-line tweak sent as small, and the only thing sent: the whole change, not the tweak alone, decides whether it's small.
  await breakOff("rev-3", "big.ts");
  r = await pickUp("rev-4", "rev-3", (b) => writes(b, `${L}/tweak.ts`, "export const x = 1;\n", "Artificer: tidied."), { size: "small", skipStep1: true });
  assert.equal(noticed(/A small change/), false, "not judged on the tweak alone");
  assert.equal(went("Warden"), 1);
  assert.match(wardenBrief(), new RegExp(`- ${L}/big\\.ts \\(created\\)\\n- ${L}/tweak\\.ts \\(created\\)`), "both parts are in front of the Warden");

  // A board saved before runs kept this (no "review" in it) is picked up as it always was: only this run's changes count.
  await breakOff("rev-5", "old.ts");
  const file = `${RUNS_DIR}/rev-5_plan-board.json`;
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual({ ...saved.review, unchecked: undefined, authors: undefined }, { runs: [], full: true, unchecked: undefined, authors: undefined }, "the board carries what review needs: no earlier runs, and full work went out");
  assert.equal(saved.review.unchecked[0].link, link.name);
  delete saved.review;
  writeFileSync(file, JSON.stringify(saved));
  r = await pickUp("rev-6", "rev-5", () => ({ text: "Artificer: nothing needed tidying." }));
  assert.equal(went("Warden"), 0);
  assert.equal(r.text, "Done: all of it.");
});
