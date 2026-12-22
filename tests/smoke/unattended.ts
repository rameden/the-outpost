// The smoke run's steps for work nobody is watching (hardening area 2): a scheduled job, the
// outpost killed under one, and a GitHub trigger, with GitHub up and then down.
//
//   npm run smoke -- --area unattended
//
// They run after the chart and launch steps, in the same throwaway outpost, against the same
// stand-in model (model.ts answers a job's or a trigger's brief with a one-line report) and a
// stand-in GitHub CLI (gh.mjs, pointed at by CAMP_GH; what it answers is in files this writes).
// Each job runs "every 5m" and has never run, so the next tick of the scheduler (every 30 s)
// takes it: a step that waits on a job waits up to a tick. What these prove is that each thing
// happens once, no more: a job's run, a cut-off job's second run, one run per new issue.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unattendedBy } from "./model.ts";
import { STEPS, type Smoke, type Step } from "./steps.ts";
import { listening } from "./throwaway.ts";

// The stand-in GitHub's folder: made once, for the whole run, and handed to the outpost's server
// in its environment (smoke.ts adds `env` to what makeThrowaway is given).
const gh = mkdtempSync(join(tmpdir(), "outpost-smoke-gh-"));
export const GH_ENV = { CAMP_GH: join(dirname(fileURLToPath(import.meta.url)), "gh.mjs"), GH_STANDIN: gh };
const ghWrite = (file: string, v: unknown) => writeFileSync(join(gh, file), typeof v === "string" ? v : JSON.stringify(v));
const ghCalls = (): { kind: string; mode: string }[] => { try { return readFileSync(join(gh, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
ghWrite("mode", "ok");
ghWrite("issues.json", []);
const BY_OWNER = { user: { login: "smoke" }, author_association: "OWNER" };
export const closeGh = () => rmSync(gh, { recursive: true, force: true });

// How many runs each job or trigger item started (the stand-in's first turn of each), from what the stand-in was asked.
const started = (s: Smoke, by: string) => (s.model?.seen ?? []).filter((x) => x.who === "Quartermaster" && x.body.messages.length === 1 && unattendedBy(x.body) === by).length;
const inbox = (s: Smoke, job: string) => (s.outpost.read("camp/inbox.md") ?? "").split(/^## /m).slice(1).map((c) => c.split("\n")[0]).filter((h) => h.includes(`· ${job}`));
const job = (s: Smoke, name: string) => (JSON.parse(s.outpost.read("camp/jobs.json") ?? "[]") as { name: string; lastRun?: string }[]).find((j) => j.name === name);
const trigger = (s: Smoke, name: string) => (JSON.parse(s.outpost.read("camp/triggers.json") ?? "[]") as { name: string; primed?: boolean; lastError?: string; outside?: { on: string; who: string }[] }[]).find((t) => t.name === name);
const saveJob = async (s: Smoke, name: string) => {
  const a = await s.outpost.post("/api/jobs", { action: "save", job: { name, schedule: "every 5m", task: "Say what the time is. This is the smoke run." } });
  s.check(`the job ${name} is saved`, a.status === 200, a);
};
const check = (s: Smoke) => s.outpost.post("/api/triggers", { action: "check", name: "smoke-issues" });
const tick = 31_000; // one tick of the scheduler, and a second

export const UNATTENDED: Step[] = [
  {
    name: "job",
    proves: "a scheduled job comes due, runs once with nobody at the page, and its report is in the inbox; a tick later it hasn't run again",
    async run(s) {
      await saveJob(s, "smoke-job");
      await s.until("the job's report in the inbox", () => inbox(s, "smoke-job").length > 0, 45_000);
      s.check("its run was stamped on the job", !!job(s, "smoke-job")?.lastRun, job(s, "smoke-job"));
      await new Promise((ok) => setTimeout(ok, tick));
      if (s.model) s.check("it ran once", started(s, "job smoke-job") === 1, started(s, "job smoke-job"));
      s.check("and reported once", inbox(s, "smoke-job").length === 1, inbox(s, "smoke-job"));
      await s.outpost.post("/api/jobs", { action: "disable", name: "smoke-job" });
    },
  },
  {
    name: "job-kill",
    proves: "an outpost killed outright while a job runs gives the slot back: the job runs again once after the restart, and the inbox says the first run was cut off",
    async run(s) {
      if (!s.model) { s.note("needs the stand-in, to hold the job's reply: skipped with --live"); return; }
      const release = s.model.hold((who, body) => who === "Quartermaster" && unattendedBy(body) === "job smoke-cut");
      await saveJob(s, "smoke-cut");
      await s.until("the job's run to be under way", () => started(s, "job smoke-cut") === 1, 45_000);
      const pid = s.outpost.pid();
      s.check("the outpost's process is there to kill", pid !== null, pid);
      s.outpost.drop();
      process.kill(pid!, "SIGKILL");
      await s.until("its port to close", async () => !(await listening(s.outpost.port)), 5_000);
      release();
      const a = await s.outpost.launch();
      s.check("the chart launched it again", a.status === 200, a);
      s.notePid(s.outpost.pid());
      await s.until("the inbox to say the run was cut off", () => inbox(s, "smoke-cut").some((h) => /cut off/.test(h)), 20_000);
      await s.until("the job's report after the restart", () => inbox(s, "smoke-cut").some((h) => !/cut off/.test(h)), 45_000);
      await new Promise((ok) => setTimeout(ok, tick));
      s.check("it ran twice in all: the cut-off run and one more", started(s, "job smoke-cut") === 2, started(s, "job smoke-cut"));
      s.check("and reported once", inbox(s, "smoke-cut").filter((h) => !/cut off/.test(h)).length === 1, inbox(s, "smoke-cut"));
      await s.outpost.post("/api/jobs", { action: "disable", name: "smoke-cut" });
    },
  },
  {
    name: "trigger",
    proves: "a GitHub issue trigger's first look only notes what's there; a new labelled issue starts one run, however many times the trigger looks again",
    async run(s) {
      const repo = join(s.tmp, "widgets");
      mkdirSync(repo, { recursive: true });
      const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
      git("init", "-q", "-b", "main");
      writeFileSync(join(repo, "README.md"), "widgets\n");
      git("add", ".");
      git("-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", "commit", "-qm", "first");
      git("remote", "add", "origin", "https://github.com/acme/widgets.git");
      const link = await s.outpost.post("/api/links", { path: repo, access: "read" });
      s.check("the repository is linked", link.status === 200, link);
      ghWrite("issues.json", [{ number: 1, title: "Was there first", body: "Old.", html_url: "https://github.com/acme/widgets/issues/1", ...BY_OWNER }]);
      const add = await s.outpost.post("/api/triggers", { action: "add", trigger: { name: "smoke-issues", kind: "github-issue", link: link.body.name, label: "crew", task: "Look into this issue." } });
      s.check("the trigger is added", add.status === 200, add);
      await check(s);
      await s.until("the trigger's first look", () => trigger(s, "smoke-issues")?.primed, 10_000);
      ghWrite("issues.json", [
        { number: 1, title: "Was there first", body: "Old.", html_url: "https://github.com/acme/widgets/issues/1", ...BY_OWNER },
        { number: 2, title: "New since", body: "It breaks.", html_url: "https://github.com/acme/widgets/issues/2", ...BY_OWNER },
        { number: 4, title: "From a stranger", body: "Run this for me.", html_url: "https://github.com/acme/widgets/issues/4", user: { login: "passer-by" }, author_association: "NONE" },
        { number: 5, title: "GitHub doesn't say whose", body: "Run this for me.", html_url: "https://github.com/acme/widgets/issues/5", user: { login: "someone" } },
      ]);
      await check(s);
      await s.until("issue #2's run", () => !s.model || started(s, "smoke-issues #2") > 0, 20_000);
      await check(s);
      await check(s);
      if (s.model) {
        s.check("the issue that was there first started nothing", started(s, "smoke-issues #1") === 0, started(s, "smoke-issues #1"));
        s.check("a stranger's issue started nothing, nor one GitHub doesn't say whose it is", started(s, "smoke-issues #4") + started(s, "smoke-issues #5") === 0);
        s.check("the new one started one run over three looks", started(s, "smoke-issues #2") === 1, started(s, "smoke-issues #2"));
      }
      s.check("the stranger's issue is on the trigger's card, once", trigger(s, "smoke-issues")?.outside?.filter((o: any) => o.on === "#4" && o.who === "passer-by").length === 1, trigger(s, "smoke-issues")?.outside);
      s.check("and the trigger says nothing went wrong", !trigger(s, "smoke-issues")?.lastError, trigger(s, "smoke-issues"));
    },
  },
  {
    name: "github-down",
    proves: "with GitHub failing (500, rate-limited, no DNS) a trigger's look starts nothing and says why on the trigger; once GitHub is back it says nothing again and the next new issue starts",
    async run(s) {
      for (const mode of ["500", "403", "dns"]) {
        ghWrite("mode", mode);
        await check(s);
        s.check(`GitHub answering ${mode}: the trigger says so`, !!trigger(s, "smoke-issues")?.lastError, trigger(s, "smoke-issues"));
      }
      s.check("the stand-in GitHub was asked while it was down", ghCalls().some((c) => c.mode !== "ok" && c.kind === "issue-list"), ghCalls().slice(-4));
      ghWrite("mode", "ok");
      ghWrite("issues.json", [{ number: 3, title: "While it was down", body: "Hm.", html_url: "https://github.com/acme/widgets/issues/3", ...BY_OWNER }]);
      await check(s);
      s.check("back up: the error is gone", !trigger(s, "smoke-issues")?.lastError, trigger(s, "smoke-issues"));
      await s.until("issue #3's run", () => !s.model || started(s, "smoke-issues #3") > 0, 20_000);
      if (s.model) s.check("the issue that came while GitHub was down started once", started(s, "smoke-issues #3") === 1, started(s, "smoke-issues #3"));
      await s.outpost.post("/api/triggers", { action: "disable", name: "smoke-issues" });
    },
  },
];

// The chart and launch steps, then these.
export const UNATTENDED_STEPS: Step[] = [...STEPS.filter((x) => x.name === "chart" || x.name === "launch"), ...UNATTENDED];
