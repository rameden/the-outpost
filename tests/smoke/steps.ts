// The steps of a smoke run, in order, and what runs them.
//
// A step does one thing a person does (launch the outpost, send a task, approve the plan, stop the
// run…) and then checks what the server says about it and what is on disk. Each check has a name,
// and a failure is reported as its step and that name. The steps share one run, so the first that
// fails ends it: what comes after would only fail for the same reason.
//
// An area's own checks go on top of these: take STEPS, put steps of your own between them (or
// build another list from the same pieces: card, answer, backAtTheCard, since…), and hand the list
// to runSteps. A step sees the same Smoke the ones here do: the chart, the outpost, the events so
// far, and the stand-in model, which can be told to hold a reply (model.ts) so a run can be
// broken off at a point of the step's choosing.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { JOB, TASK, VELOCITY, briefsIn, restoredIn, type StandIn } from "./model.ts";
import { systemText } from "../helpers/fake-api.ts";
import { matchVelocity, velocityCrew, type VelocityContext } from "../../src/shared/velocity.ts";
import { VELOCITY_PHRASES, VELOCITY_SECTIONS } from "../../src/shared/velocity.fixtures.ts";
import { SmokeFailure, listening, type Ask, type Seen, type Throwaway } from "./throwaway.ts";

// What the steps keep between them.
export type Going = {
  first?: string;   // the run the task started
  run?: string;     // the run going now (a resume and a pick-up are runs of their own)
  thread?: string;  // the conversation they all belong to
};

export type Smoke = Throwaway & {
  model: StandIn | null;    // null: a real model is answering (--live), so checks of what the stand-in was sent are skipped
  going: Going;
  // A check: `ok` or the step fails, named by `what`.
  check: (what: string, ok: unknown, found?: unknown) => void;
  // A check the product is known to fail, with why: reported, and doesn't fail the run. It says so when it passes again.
  known: (what: string, why: string, ok: unknown) => void;
  note: (line: string) => void;
};

export type Step = { name: string; proves: string; run: (s: Smoke) => Promise<void> };

// ---------- Pieces the steps share ----------

const show = (v: unknown) => { const t = typeof v === "string" ? v : JSON.stringify(v); return t.length > 600 ? t.slice(0, 600) + "…" : t; };
export const turns = (s: Smoke) => s.outpost.lines("camp/threads.jsonl") as { thread: string; expedition: string; status: string; reply?: string }[];
export const turnOf = (s: Smoke, id: string) => turns(s).filter((t) => t.expedition === id).at(-1);
const feedHas = (s: Smoke, fits: (e: any) => boolean) => s.outpost.lines("camp/feed.jsonl").some(fits);

// The first card of a kind (and, for a shell command, for this command) from `after` on in the event list.
export async function card(s: Smoke, kind: string, body = "", after = 0): Promise<Ask> {
  const e = await s.event(`a ${kind} card${body ? ` for "${body}"` : ""}`, (x) => x.type === "ask" && x.kind === kind && String(x.body).includes(body), after);
  return e as unknown as Ask;
}
export async function answer(s: Smoke, ask: Ask, said: string) {
  const a = await s.outpost.post("/api/answer", { id: ask.id, answer: said });
  s.check(`the ${ask.kind} card takes "${said}"`, a.status === 200, a);
  await s.event(`the answer to ${ask.id} on the event stream`, (x) => x.type === "answered" && x.id === ask.id);
}
// Back to where the run is held: the second command's card. A run picked up after a restart shows
// its plan again before it sends anyone, so a plan card on the way is approved, as you would. (A
// Resume of a run you stopped doesn't: the plan you approved stands.) Returns the card, and how
// many plans were approved.
export async function backAtTheCard(s: Smoke, after: number): Promise<{ ask: Ask; plans: number }> {
  const answered = new Set<string>();
  const ask = await s.until(`the card for "${JOB.commands[1]}" again`, async () => {
    for (const e of s.outpost.events.slice(after)) {
      if (e.type !== "ask" || e.kind !== "plan" || answered.has(String(e.id))) continue;
      answered.add(String(e.id));
      s.check("the plan shown again is the plan that was approved", !s.model || String(e.body).trim() === JOB.plan, e.body);
      await answer(s, e as unknown as Ask, "y");
    }
    return s.outpost.events.slice(after).find((e) => e.type === "ask" && e.kind === "shell" && String(e.body).includes(JOB.commands[1]));
  });
  return { ask: ask as unknown as Ask, plans: answered.size };
}
// The outpost stopped from the chart with a run going, and launched again: it picks the run up by
// itself, once. Or, for a run that was picked up minutes ago (`again`), it leaves it for you, and it's
// picked up when you press Resume. Returns where the events stood at the launch, and how many
// requests the stand-in had then.
export async function restart(s: Smoke, again = false): Promise<{ at: number; asked: number }> {
  const cut = s.going.run!;
  const pid = s.outpost.pid();
  const log = s.outpost.read(JOB.log);
  const stopped = await s.outpost.stop();
  s.check("the chart stopped it", stopped.status === 200, stopped);
  s.check("its port is closed", !(await listening(s.outpost.port)));
  s.check("its process is gone", pid !== null && s.outpost.pid() === null, pid);
  s.check("the chart shows it stopped", (await s.chart.entry())?.running === false);
  s.check("nothing ran while it went down", s.outpost.read(JOB.log) === log, s.outpost.read(JOB.log));

  const at = mark(s);
  const asked = s.model?.seen.length ?? 0;
  const a = await s.outpost.launch();
  s.check("the chart launched it again", a.status === 200, a);
  s.notePid(s.outpost.pid());
  if (again) {
    const left = await s.until("the run left for you, as it was cut off again soon after it was picked up", async () => {
      const st = await s.outpost.state();
      return (st.cutOff ?? []).some((c) => c.id === cut) ? st : null;
    });
    s.check("and not picked up by itself", left.running.length === 0 && left.queued.length === 0, { running: left.running, queued: left.queued });
    await s.event("a note on the run that it's left for you", (e) => e.type === "notice" && e.expeditionId === cut && /^Cut off again/.test(String(e.text)), at);
    const r = await s.outpost.post("/api/send", { resume: cut });
    s.check("Resume is taken", r.status === 200 && typeof r.body?.id === "string" && r.body.id !== cut, r);
  }
  const picked = await s.until("the run picked up after the restart", async () => (await s.outpost.state()).running.find((r) => r.id !== cut));
  s.going.run = picked.id;
  const state = await s.outpost.state();
  s.check("picked up once", state.running.length === 1, state.running);
  s.check(again ? "and nothing is left asking whether to" : "with no card asking whether to", (state.cutOff ?? []).length === 0, state.cutOff);
  if (!again) await s.event("a note on the run that it was picked up after the restart", (e) => e.type === "notice" && e.expeditionId === picked.id && /^Picked up after the restart/.test(String(e.text)), at);
  const how = (await s.event("the cut-off run's end, as the outpost recorded it", (e) => e.type === "expedition_end" && e.id === cut, at)).status;
  s.check("the run it went down under is on record as ended, not left running", how === "interrupted" || how === "stopped", how);
  if (how === "stopped") s.note('the run the restart cut off is on record as "stopped", with "[Stopped by the user.]" in its text: the shutdown got as far as ending it the way Stop does (when it doesn\'t get that far, the record says "interrupted")');
  return { at, asked };
}
// Where the event list stands now, and what has come since a mark.
export const mark = (s: Smoke) => s.outpost.events.length;
export const since = (s: Smoke, at: number, fits: (e: Seen) => boolean) => s.outpost.events.slice(at).filter(fits);

// ---------- The steps ----------

export const STEPS: Step[] = [
  {
    name: "chart",
    proves: "the star chart starts, signs a browser in with a one-time link, turns away a request without its key, and lists the outpost as stopped",
    async run(s) {
      const noKey = await fetch(`${s.chart.url}/api/outposts`);
      s.check("the chart answers 401 without its key", noKey.status === 401, noKey.status);
      const signIn = await s.chart.signIn();
      s.check("the one-time link signs in", signIn.status === 200 && /^[0-9a-f]{48}$/.test(signIn.body?.key ?? ""), signIn.status);
      const entry = await s.chart.entry();
      s.check("the outpost is on the chart", entry?.name === s.outpost.name && entry.port === s.outpost.port, entry);
      s.check("and is shown as stopped", entry && !entry.running && !entry.ours, entry);
      s.check("its folder is where the chart says", entry?.dir === s.outpost.dir && existsSync(join(s.outpost.dir, "camp", "outpost.json")), entry?.dir);
      const page = await fetch(`${s.chart.url}/`);
      if (page.status === 503) s.note("the page isn't built here (npm run ui:build), so neither the chart's page nor the outpost's was asked for");
      else s.check("the chart serves its page", page.status === 200 && /<html/i.test(await page.text()), page.status);
    },
  },
  {
    name: "launch",
    proves: "Launch on the chart starts the outpost's own server, the link it answers with signs in once, and the outpost answers with its key and not without",
    async run(s) {
      const a = await s.outpost.launch();
      s.check("the chart launched it and its sign-in link worked", a.status === 200, a);
      s.notePid(s.outpost.pid());
      const again = await fetch(`${s.outpost.base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: String(a.body.url).split("#k=")[1] }) });
      s.check("the sign-in link works once", again.status !== 200, again.status);
      s.check("the outpost answers 401 without its key", (await fetch(`${s.outpost.base}/api/state`)).status === 401);
      const ping = await s.outpost.get("/api/ping");
      s.check("and answers with it", ping.status === 200 && ping.body?.ok === true, ping);
      const state = await s.outpost.state();
      s.check("it starts with nothing running, waiting or asked", state.running.length === 0 && state.queued.length === 0 && state.asks.length === 0, { running: state.running, queued: state.queued, asks: state.asks });
      const entry = await s.chart.entry();
      s.check("the chart shows it running, as one it started", entry?.running && entry.ours, entry);
      s.check("its key is kept in its own folder", (s.outpost.read("camp/.token") ?? "").trim().length > 20);
      s.check("it left a note of its port and process", s.outpost.pid() !== null);
      if ((await fetch(`${s.chart.url}/`)).status !== 503) {
        const page = await fetch(`${s.outpost.base}/`);
        s.check("the outpost serves its page", page.status === 200 && /<html/i.test(await page.text()), page.status);
      }
    },
  },
  {
    name: "send",
    proves: "a task sent to the Quartermaster starts a run: the server names it, shows it running, and records it in the feed and the conversation",
    async run(s) {
      const a = await s.outpost.post("/api/send", { text: TASK });
      s.check("the task is taken", a.status === 200 && typeof a.body?.id === "string", a);
      s.going.first = s.going.run = a.body.id;
      const start = await s.event("the run's start on the event stream", (e) => e.type === "expedition_start" && e.id === a.body.id);
      s.going.thread = String(start.thread ?? a.body.id);
      s.check("it's a run for the crew, not a plain chat", !start.chat, start);
      s.check("the state shows it running", (await s.outpost.state()).running.some((r) => r.id === a.body.id));
      await s.until("the run's start in the feed on disk", () => feedHas(s, (e) => e.type === "expedition_start" && e.id === a.body.id));
    },
  },
  {
    name: "plan",
    proves: "the Quartermaster's plan comes as a card that waits: nobody is sent and nothing is written until it's answered",
    async run(s) {
      const plan = await card(s, "plan");
      s.check("the card carries the plan's two steps", JOB.plan.split("\n").every((line) => String(plan.body).includes(line.replace(/^\d\.\s*/, "").replace(/^\(after 1\)\s*/, ""))), plan.body);
      const state = await s.outpost.state();
      s.check("the state has the card too, for a page that opens now", state.asks.some((q) => q.id === plan.id && q.kind === "plan"), state.asks);
      s.check("nobody has been sent", since(s, 0, (e) => e.type === "dispatch").length === 0);
      s.check("nothing has been written", s.outpost.read(JOB.file) === null);
    },
  },
  {
    name: "approve",
    proves: "approving the plan lets it stand: its steps go out, and the Artificer is sent on step 1",
    async run(s) {
      const plan = await card(s, "plan");
      await answer(s, plan, "y");
      const steps = await s.event("the plan's steps on the event stream", (e) => e.type === "plan");
      s.check("the plan stands as two steps, the second after the first", JSON.stringify((steps.steps as any[]).map((p) => [p.n, p.after ?? []])) === "[[1,[]],[2,[1]]]", steps.steps);
      const sent = await s.event("the Artificer sent on step 1", (e) => e.type === "dispatch" && e.step === 1);
      s.check("it's the Artificer who goes", sent.who === "Artificer", sent.who);
      s.check("the card is gone from the state", !(await s.outpost.state()).asks.some((q) => q.id === plan.id));
    },
  },
  {
    name: "edit",
    proves: "the crew's file tools write and then edit a file in the outpost's folder, and the step comes back done",
    async run(s) {
      await s.event("step 1 back", (e) => e.type === "return" && e.who === "Artificer");
      const tools = since(s, 0, (e) => e.type === "tool").map((e) => e.tool);
      s.check("write_file and edit_file were both called", tools.includes("write_file") && tools.includes("edit_file"), tools);
      s.check("the file holds the edited line", s.outpost.read(JOB.file) === JOB.edited, s.outpost.read(JOB.file));
      s.check("step 1 came back done", since(s, 0, (e) => e.type === "return" && e.who === "Artificer")[0]?.status === "done");
    },
  },
  {
    name: "shell",
    proves: "a shell command that writes waits on a card, doesn't run before the yes, and runs once after it",
    async run(s) {
      const ask = await card(s, "shell", JOB.commands[0]);
      s.check("nothing ran before the yes", s.outpost.read(JOB.log) === null, s.outpost.read(JOB.log));
      await answer(s, ask, "y");
      await s.until("the first command's line in the log", () => s.outpost.read(JOB.log) === JOB.logged[0]);
      // The second command's card is where the run is held for the next steps: it's waiting on you, mid-run.
      await card(s, "shell", JOB.commands[1]);
      s.check("the first command ran once", s.outpost.read(JOB.log) === JOB.logged[0], s.outpost.read(JOB.log));
    },
  },
  {
    name: "stop",
    proves: "Stop ends the run as stopped, takes its waiting card with it, runs nothing more, and keeps what the run had got to (its transcripts, its journal and its plan) for Resume",
    async run(s) {
      const id = s.going.run!;
      const at = mark(s);
      const a = await s.outpost.post("/api/stop", { id });
      s.check("the stop is taken, for that one run", a.status === 200 && a.body?.stopped?.length === 1, a);
      const end = await s.event("the run's end on the event stream", (e) => e.type === "expedition_end" && e.id === id, at);
      s.check("it ended as stopped", end.status === "stopped", end.status);
      const state = await s.outpost.state();
      s.check("nothing is running", state.running.length === 0, state.running);
      s.check("no card is left for a stopped run", state.asks.length === 0, state.asks);
      await s.until("the conversation on disk to have it as stopped", () => turnOf(s, id)?.status === "stopped", 5_000);
      s.check("the command that was waiting didn't run", s.outpost.read(JOB.log) === JOB.logged[0], s.outpost.read(JOB.log));
      s.check("stopping it again is refused", (await s.outpost.post("/api/stop", { id })).status === 409);
      const kept = s.outpost.list("camp/runs");
      s.check("its plan is kept, with the Quartermaster's transcript and the cut-off step's", kept.some((f) => f.endsWith("_plan-board.json")) && kept.filter((f) => /_(quartermaster|artificer)(\.\d+)?\.json$/.test(f)).length === 2, kept);
      s.check("and its journals", s.outpost.list("camp/ops").filter((f) => f.endsWith(".jsonl")).length > 0, s.outpost.list("camp/ops"));
    },
  },
  {
    name: "left",
    proves: "a run you stopped is yours to carry on: the outpost stopped from the chart and launched again doesn't pick it up by itself, doesn't ask whether to, and keeps what the run left",
    async run(s) {
      const id = s.going.run!;
      const kept = () => s.outpost.list("camp/runs").filter((f) => f.endsWith(".json")).sort().join();
      const before = kept();
      const stopped = await s.outpost.stop();
      s.check("the chart stopped it", stopped.status === 200, stopped);
      s.check("its port is closed", !(await listening(s.outpost.port)));
      const at = mark(s);
      const asked = s.model?.seen.length ?? 0;
      const a = await s.outpost.launch();
      s.check("the chart launched it again", a.status === 200, a);
      s.notePid(s.outpost.pid());
      // Long enough for a pick-up to have begun: one starts with the outpost (the next step's is seen within this).
      await new Promise((ok) => setTimeout(ok, 2_000));
      const state = await s.outpost.state();
      s.check("nothing is running or waiting", state.running.length === 0 && state.queued.length === 0, { running: state.running, queued: state.queued });
      s.check("nothing asks whether to pick it up, and no card is up", (state.cutOff ?? []).length === 0 && state.asks.length === 0, { cutOff: state.cutOff, asks: state.asks });
      s.check("no run started", since(s, at, (e) => e.type === "expedition_start").length === 0, since(s, at, (e) => e.type === "expedition_start"));
      if (s.model) s.check("and the model wasn't asked anything", s.model.seen.length === asked, s.model.seen.slice(asked).map((r) => r.who));
      s.check("the conversation still has the run as stopped", turnOf(s, id)?.status === "stopped", turnOf(s, id));
      s.check("what the run left is still there", kept() === before && before !== "", { before, now: kept() });
      s.check("the command that was waiting still hasn't run", s.outpost.read(JOB.log) === JOB.logged[0], s.outpost.read(JOB.log));
    },
  },
  {
    name: "resume",
    proves: "Resume starts a new run in the same conversation that carries on from what the stopped one left: the plan you approved stands (it isn't shown again), " +
      "the step that had finished isn't sent again, the step that was cut off gets its transcript back, and nothing is done twice",
    async run(s) {
      const at = mark(s);
      const asked = s.model?.seen.length ?? 0;
      const a = await s.outpost.post("/api/send", { resume: s.going.first });
      s.check("the resume is taken", a.status === 200 && typeof a.body?.id === "string", a);
      s.check("as a run of its own", a.body.id !== s.going.first, a.body.id);
      s.going.run = a.body.id;
      const start = await s.event("the resumed run's start", (e) => e.type === "expedition_start" && e.id === a.body.id, at);
      s.check("in the same conversation", String(start.thread) === s.going.thread, start.thread);
      // Back at the second command's card, with the first not asked for again.
      const back = await backAtTheCard(s, at);
      s.check("the plan you approved isn't shown again", back.plans === 0, back.plans);
      s.check("the first command wasn't asked for again", since(s, at, (e) => e.type === "ask" && e.kind === "shell" && String(e.body).includes(JOB.commands[0])).length === 0);
      s.check("and didn't run again", s.outpost.read(JOB.log) === JOB.logged[0], s.outpost.read(JOB.log));
      s.check("the file is as it was edited", s.outpost.read(JOB.file) === JOB.edited, s.outpost.read(JOB.file));
      // The plan's board was kept with the stopped run (planboard.store.ts): step 1 is still done.
      s.check("the step that finished before the Stop isn't sent out again", since(s, at, (e) => e.type === "dispatch" && e.step === 1).length === 0, since(s, at, (e) => e.type === "dispatch"));
      s.check("and step 2 isn't held back for it", since(s, at, (e) => e.type === "notice" && /isn't sent: it starts after/.test(String(e.text))).length === 0);
      const list = since(s, at, (e) => e.type === "plan").at(-1);
      s.check("the plan's list has step 1 as done already", Array.isArray(list?.done) && list.done.includes(1) && !list.done.includes(2), list);
      if (s.model) {
        const again = s.model.seen.slice(asked);
        s.check("the Quartermaster was handed its transcript back", again.some((r) => r.who === "Quartermaster" && restoredIn(r.body) && r.body.messages.length > 2));
        const handed = again.filter((r) => r.who === "Artificer" && restoredIn(r.body)).map((r) => briefsIn(r.body));
        s.check("the Artificer was handed the transcript of the step the Stop cut off, and no other", handed.length > 0 && handed.every((b) => b[0] === 2 && b.at(-1) === 2), handed);
      }
    },
  },
  {
    name: "restart",
    proves: "the outpost stopped from the chart mid-run and launched again picks the run up by itself, once, and shows its plan again before it sends anyone",
    async run(s) {
      const { at } = await restart(s);
      // Where the next step cuts it off again: the plan card is waiting, and step 2 hasn't gone out again.
      await card(s, "plan", "", at);
      s.check("nobody is sent while the plan waits", since(s, at, (e) => e.type === "dispatch").length === 0, since(s, at, (e) => e.type === "dispatch"));
    },
  },
  {
    name: "again",
    proves: "cut off a second time before it sent the cut-off step again (and so left for you, and resumed), the run picked up after that restart still has the first run's transcripts and plan " +
      "(the step that finished isn't sent again, the step that was cut off gets its own transcript back), and gets back to where it was with nothing done twice",
    async run(s) {
      const { at, asked } = await restart(s, true);
      const back = await backAtTheCard(s, at);
      if (s.model) s.check("the plan was shown again, once", back.plans === 1, back.plans);
      s.check("the first command wasn't asked for again", since(s, at, (e) => e.type === "ask" && e.kind === "shell" && String(e.body).includes(JOB.commands[0])).length === 0);
      s.check("and didn't run again", s.outpost.read(JOB.log) === JOB.logged[0], s.outpost.read(JOB.log));
      // The plan's board is saved with the run (planboard.store.ts): step 1 is still done, so step 2 goes without it.
      s.check("a step that finished before the restarts isn't sent out again", since(s, at, (e) => e.type === "dispatch" && e.step === 1).length === 0,
        since(s, at, (e) => e.type === "dispatch"));
      s.check("and step 2 isn't held back for it", since(s, at, (e) => e.type === "notice" && /isn't sent: it starts after/.test(String(e.text))).length === 0);
      const list = since(s, at, (e) => e.type === "plan").at(-1);
      s.check("the plan's list has step 1 as done already", Array.isArray(list?.done) && list.done.includes(1) && !list.done.includes(2), list);
      if (s.model) {
        const again = s.model.seen.slice(asked);
        s.check("the Quartermaster was handed its transcript back", again.some((r) => r.who === "Quartermaster" && restoredIn(r.body) && r.body.messages.length > 2));
        // Step 2's transcript was saved by the run before the first restart; the run between the
        // two never sent step 2, so it's found through what that run carried on (runchain.store.ts).
        const handed = again.filter((r) => r.who === "Artificer" && restoredIn(r.body)).map((r) => briefsIn(r.body));
        s.check("the Artificer was handed the transcript of the step that was cut off, two restarts back", handed.some((b) => b[0] === 2), handed);
        // A saved transcript says which step it was for, and goes back to that step's quest (runstore.store.ts).
        s.check("that transcript goes to the step it belongs to, and to no other", handed.length > 0 && handed.every((b) => b[0] === 2 && b.at(-1) === 2), handed);
      }
    },
  },
  {
    name: "finish",
    proves: "the picked-up run finishes: the last command runs once, the Quartermaster reports, and the server and the disk agree that nothing is left over",
    async run(s) {
      const id = s.going.run!;
      const answered = (askId: unknown) => s.outpost.events.some((e) => e.type === "answered" && e.id === askId);
      const ask = (await s.until("the second command's card, still waiting", () => s.outpost.events.filter((e) => e.type === "ask" && e.kind === "shell" && String(e.body).includes(JOB.commands[1]) && !answered(e.id)).at(-1))) as unknown as Ask;
      await answer(s, ask, "y");
      const end = await s.event("the run's end", (e) => e.type === "expedition_end" && e.id === id);
      s.check("it ended as done", end.status === "done", end);
      s.check("the Quartermaster's reply is the one asked for", String(end.text).includes(JOB.done), end.text);
      s.check("each command ran exactly once, across the stop, the resume and the restarts", s.outpost.read(JOB.log) === JOB.logged[1], s.outpost.read(JOB.log));
      s.check("the file is as it was edited", s.outpost.read(JOB.file) === JOB.edited, s.outpost.read(JOB.file));
      const state = await s.until("the state to settle", async () => { const st = await s.outpost.state(); return st.running.length === 0 ? st : null; });
      s.check("nothing is running, waiting, asked or cut off", state.queued.length === 0 && state.asks.length === 0 && (state.cutOff ?? []).length === 0, { queued: state.queued, asks: state.asks, cutOff: state.cutOff });
      await s.until("the conversation on disk to have the run as done", () => turnOf(s, id)?.status === "done", 5_000);
      const runs = [...new Set(turns(s).filter((t) => t.thread === s.going.thread).map((t) => t.expedition))];
      const ended = runs.map((r) => turnOf(s, r)?.status);
      // A run the outpost went down under is "stopped" when the shut-down got as far as ending it,
      // and "interrupted" when it didn't (it is given 300 ms): the next start closes it then.
      s.check("and holds all four runs: the one stopped, the two the restarts cut off, the one that finished",
        runs.length === 4 && ended[0] === "stopped" && ended.slice(1, 3).every((e) => ["stopped", "interrupted"].includes(String(e))) && ended[3] === "done", ended);
      await s.until("the saved transcripts to be cleared away", () => s.outpost.list("camp/runs").filter((f) => f.endsWith(".json")).length === 0, 10_000)
        .catch(() => s.check("no saved transcript is left for a run that finished", false, s.outpost.list("camp/runs")));
      const queue = JSON.parse(s.outpost.read("camp/queue.json") ?? '{"queued":[],"running":[]}');
      s.check("nothing is left in the queue on disk", queue.queued.length === 0 && queue.running.length === 0, queue);
    },
  },
  {
    name: "velocity",
    proves: "Velocity on: the Outrider joins the crew; a known command needs no model and runs through the page's own route; an ask goes to the Outrider through the real routes; " +
      "a send waits on its read-back, goes on a yes and doesn't on a cancel; a spoken yes approves a plan; \"Approve the shell command\" is refused with its needs-a-click line and nothing runs; Stop by voice stops at once; off, it answers no more",
    async run(s) {
      const outriderAsked = () => s.model?.seen.filter((x) => x.who === "Outrider").length ?? 0;
      const ask = async (text: string, view: object = { name: "today" }) => {
        const a = await s.outpost.post("/api/velocity/ask", { text, heard: true, view, panes: {} });
        s.check(`"${text}" is taken`, a.status === 200 && a.body?.ok === true, a);
        return a.body as { id: string; status: string; line: string; actions: any[]; did?: any; readBack?: any; tool?: string };
      };
      const off = await s.outpost.post("/api/velocity/ask", { text: "Open the dashboard" });
      s.check("while Velocity is off, an ask is turned away", off.status === 409, off);
      const on = await s.outpost.post("/api/velocity/set", { on: true });
      s.check("Velocity turns on", on.status === 200 && on.body?.velocity?.on === true, on);
      const full = (await s.outpost.get("/api/state")).body;
      const outrider = (full.characters ?? []).find((c: any) => c.id === "outrider");
      s.check("the Outrider is in the crew, and isn't sent work", outrider?.velocity === true, full.characters?.map((c: any) => c.id));

      // Known commands: the page's matcher, with the outpost's own names for the crew. Each of the
      // plan's known phrases comes out as its command, and the agent's ones don't.
      const pack = full.packs.find((p: any) => p.id === full.pack);
      const ctx: VelocityContext = { crew: [...velocityCrew(pack.crew), { id: "outrider", name: pack.outrider.name }], sections: [...VELOCITY_SECTIONS] };
      const made = (said: string) => { const m = matchVelocity(said, ctx); return m && { command: m.command, arg: m.arg, ...(m.want ? { want: m.want } : {}) }; };
      const wrong = VELOCITY_PHRASES.filter((p) => JSON.stringify(made(p.said)) !== JSON.stringify(p.expect));
      s.check("each of the 30 phrases is a known command or the agent's, as the plan has it", wrong.length === 0, wrong.map((p) => p.said));
      // "Pause everything", then "Carry on": run as the page runs them (useCommands: /api/pause), with no model.
      const asked = outriderAsked();
      const paused = await s.outpost.post("/api/pause", { on: true });
      s.check(`"Pause everything" pauses`, paused.status === 200 && !!paused.body?.paused, paused);
      const dash = await ask("Open the dashboard");
      s.check(`"Open the dashboard" changes nothing and says there's no such place`, dash.status === "said" && /no dashboard/i.test(dash.line) && dash.actions.length === 0, dash);
      if (s.model) s.check("the Outrider was told the outpost is paused", /"paused":true/.test(systemText(s.model.seen.filter((x) => x.who === "Outrider").at(-1)?.body ?? {})));
      const resumed = await s.outpost.post("/api/pause", { on: false });
      s.check(`"Carry on" lifts the pause`, resumed.status === 200 && !resumed.body?.paused?.on, resumed);
      if (s.model) s.check("the known commands asked no model, and the ask asked it once", outriderAsked() === asked + 1, outriderAsked() - asked);
      const waiting = await ask("What is waiting on me?");
      s.check(`"What is waiting on me?" says nothing waits`, waiting.tool === "app_go" && waiting.actions.length === 0, waiting);
      if (!s.model) { s.note("the read-backs, the plan and the shell card are the stand-in's job, so a real model skips them"); return; }

      // A send that's cancelled at its read-back: nothing goes.
      const runsAt = s.model.seen.filter((x) => x.who === "Quartermaster").length;
      const notes = await ask("Ask the crew to write the release notes");
      s.check("a send waits on its read-back", notes.status === "confirm" && notes.readBack?.kind === "send" && notes.readBack?.words === "write the release notes", notes);
      const cancelled = await s.outpost.post("/api/velocity/confirm", { id: notes.id, action: "cancel" });
      s.check("cancelled, it isn't sent", cancelled.status === 200 && cancelled.body.status === "cancelled" && cancelled.body.line === "Not sent.", cancelled);
      const lapsed = await s.outpost.post("/api/velocity/confirm", { id: notes.id, action: "yes" });
      s.check("and a yes after that finds nothing to send", lapsed.status === 409, lapsed);
      s.check("nothing started", (await s.outpost.state()).running.length === 0 && s.model.seen.filter((x) => x.who === "Quartermaster").length === runsAt);

      // A send that's confirmed with a click: a new run, to the Quartermaster.
      const at = mark(s);
      const job = await ask(`Ask the crew to ${VELOCITY.mark}: run the check`);
      s.check("the next send waits on its read-back too", job.status === "confirm", job);
      const sent = await s.outpost.post("/api/velocity/confirm", { id: job.id, action: "yes" });
      s.check("on a yes it's sent to the Quartermaster", sent.status === 200 && sent.body.status === "done" && sent.body.did?.what === "sent" && !!sent.body.did?.run, sent);
      const run = sent.body.did.run as string, thread = sent.body.did.conversation as string;
      const plan = await card(s, "plan", "", at);
      // "Approve the plan", read back and answered with a spoken yes.
      const approve = await ask("Approve the plan", { name: "conversation", conversation: thread });
      s.check("approving the plan waits on a read-back that takes only a yes or a no", approve.status === "confirm" && approve.readBack?.kind === "answer" && approve.readBack?.canChange === false && approve.readBack?.card?.id === plan.id, approve);
      const yes = await ask("yes", { name: "conversation", conversation: thread });
      s.check("a spoken yes approves it", yes.status === "done" && yes.did?.what === "answered" && yes.did?.card === plan.id, yes);
      await s.event("the plan's answer on the event stream", (e) => e.type === "answered" && e.id === plan.id, at);
      const shell = await card(s, "shell", VELOCITY.command, at);
      // "Approve the shell command": never by voice.
      const refused = await ask("Approve the shell command", { name: "conversation", conversation: thread });
      s.check("approving a shell command by voice is refused, with the line that it needs a click", refused.status === "refused" && /needs a click/.test(refused.line), refused);
      s.check("and the card is brought up", refused.actions.some((x) => x.do === "go" && x.to === "card" && x.id === shell.id), refused.actions);
      s.check("the card still waits", (await s.outpost.state()).asks.some((q) => q.id === shell.id));
      s.check("and the command didn't run", s.outpost.read(VELOCITY.log) === null, s.outpost.read(VELOCITY.log));
      // "Stop that": at once, no read-back.
      const stopped = await ask("Stop that", { name: "conversation", conversation: thread });
      s.check(`"Stop that" stops the run at once`, stopped.status === "done" && stopped.did?.what === "stopped" && stopped.did?.run === run, stopped);
      const end = await s.event("the Velocity run's end", (e) => e.type === "expedition_end" && e.id === run, at);
      s.check("it ended as stopped", end.status === "stopped", end);
      s.check("the command never ran", s.outpost.read(VELOCITY.log) === null, s.outpost.read(VELOCITY.log));
      const settled = await s.until("the state to settle", async () => { const st = await s.outpost.state(); return st.running.length === 0 ? st : null; });
      s.check("nothing is running or waiting", settled.queued.length === 0 && settled.asks.length === 0, settled);
      const log = s.outpost.lines("camp/quest-log.jsonl").filter((q: any) => q.kind === "velocity");
      s.check("each turn the Outrider took is on the log under their name", log.length === 7 && log.every((q: any) => q.character === outrider.name), log);

      const offAgain = await s.outpost.post("/api/velocity/set", { on: false });
      s.check("Velocity turns off", offAgain.status === 200 && offAgain.body?.velocity?.on === false, offAgain);
      s.check("the Outrider leaves the crew", !((await s.outpost.get("/api/state")).body.characters ?? []).some((c: any) => c.id === "outrider"));
      const after = await s.outpost.post("/api/velocity/ask", { text: "Open the dashboard" });
      s.check("and an ask is turned away again", after.status === 409, after);
    },
  },
];

// ---------- Running them ----------

export type Outcome = { step: string; ok: boolean; ms: number; failed?: string; known: string[]; notes: string[] };

// Runs the steps in order against a Smoke, stopping at the first that fails. It never throws:
// what happened is what it returns. `say` gets a line as each step ends.
export async function runSteps(steps: Step[], s: Omit<Smoke, "check" | "known" | "note" | "going"> & { going?: Going }, say: (line: string) => void = () => {}): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  const going: Going = s.going ?? {};
  for (const [i, step] of steps.entries()) {
    const o: Outcome = { step: step.name, ok: true, ms: 0, known: [], notes: [] };
    const began = Date.now();
    const smoke: Smoke = {
      ...s, going,
      check(what, ok, found) { if (!ok) throw new SmokeFailure(`${what}${found === undefined ? "" : `\n      found: ${show(found)}`}`); },
      known(what, why, ok) { o.known.push(ok ? `${what}: passes now, so the mark can go (${why})` : `${what}: known to fail (${why})`); },
      note(line) { o.notes.push(line); },
    };
    try { await step.run(smoke); }
    catch (e) { o.ok = false; o.failed = e instanceof Error ? (e instanceof SmokeFailure ? e.message : e.stack ?? e.message) : String(e); }
    o.ms = Date.now() - began;
    outcomes.push(o);
    say(`${o.ok ? "ok  " : "FAIL"} ${String(i + 1).padStart(2)}/${steps.length} ${step.name.padEnd(8)} ${(o.ms / 1000).toFixed(1)}s${o.ok ? "" : `\n      ${o.failed}`}`);
    for (const k of o.known) say(`      known: ${k}`);
    for (const n of o.notes) say(`      note: ${n}`);
    if (!o.ok) break;
  }
  return outcomes;
}
