// The smoke run for a running outpost.  npm run smoke
//
// One command that makes a throwaway outpost, drives it the way a person at the page would, and
// removes it: from the star chart it launches the outpost, sends a task, gets a plan, approves it,
// has the crew write and edit a file and run a shell command, stops the run, resumes it, restarts
// the outpost mid-run and sees the run picked up, restarts it again before the picked-up run has
// sent the cut-off step again, and lets it finish. Then it turns Velocity on and works it through
// its routes: a known command, asks of the Outrider, read-backs, a refused card and a stop. After each step it checks
// what the server says and what is on disk, and a failure names its step and the check.
//
//   npm run smoke                the crew's model is a stand-in (model.ts): no key, no network, the same every time
//   npm run smoke -- --live      the same steps with a real model, as a fresh outpost would run its crew: on your
//                                Claude subscription, or on the API with CAMP_RUNTIME=api and ANTHROPIC_API_KEY
//                                set in this shell. It spends tokens, and a model may not do exactly as told.
//   npm run smoke -- --verbose   every event the outpost sends and every line it prints, as they come
//   npm run smoke -- --keep      on a failure, leave the temp folder (the outpost's camp/ is in it) and say where
//   npm run smoke -- --only chart,launch   just the first steps, up to and including the last one named
//   npm run smoke -- --steps     list the steps and what each proves, and run nothing
//   npm run smoke -- --area unattended   instead of the run's steps, those of work nobody is watching (unattended.ts):
//                                a scheduled job, the outpost killed under one, a GitHub trigger with GitHub up and down
//
// It exits 0 when every step passed and 1 when one failed. Either way the outpost, its server, the
// chart and their ports are gone when it returns (throwaway.ts), and it says so if they aren't.
//
// The steps are in steps.ts, each with what it proves. This is one path through a stop, a resume
// and a restart; grid.ts (npm run smoke:grid) walks the rest: every way a crew member runs, at every
// point a run can be at.

import { startStandIn } from "./model.ts";
import { STEPS, runSteps } from "./steps.ts";
import { makeThrowaway, type Throwaway } from "./throwaway.ts";
import { GH_ENV, UNATTENDED_STEPS, closeGh } from "./unattended.ts";

const args = process.argv.slice(2);
const has = (flag: string) => args.includes(flag);
const live = has("--live");
const verbose = has("--verbose");
const only = has("--only") ? (args[args.indexOf("--only") + 1] ?? "").split(",").filter(Boolean) : [];
const area = has("--area") ? args[args.indexOf("--area") + 1] : "";
const AREAS: Record<string, { steps: typeof STEPS; env: Record<string, string> }> = { "": { steps: STEPS, env: {} }, unattended: { steps: UNATTENDED_STEPS, env: GH_ENV } };

const say = (line: string) => console.log(`smoke: ${line}`);

async function main(): Promise<number> {
  if (!AREAS[area]) { console.error(`smoke: no area called ${area}. The areas are: ${Object.keys(AREAS).filter(Boolean).join(", ")}.`); return 2; }
  const STEPS = AREAS[area].steps;
  if (has("--steps")) { for (const [i, s] of STEPS.entries()) console.log(`${String(i + 1).padStart(2)}. ${s.name.padEnd(8)} ${s.proves}`); return 0; }
  const unknown = only.filter((n) => !STEPS.some((s) => s.name === n));
  if (unknown.length) { console.error(`smoke: no step called ${unknown.join(", ")}. The steps are: ${STEPS.map((s) => s.name).join(", ")}.`); return 2; }
  const last = only.length ? Math.max(...only.map((n) => STEPS.findIndex((s) => s.name === n))) : STEPS.length - 1;
  const steps = STEPS.slice(0, last + 1);

  const model = live ? null : await startStandIn({ log: verbose ? (l) => console.log(`  ‹ ${l}`) : undefined });
  let t: Throwaway | null = null;
  let seen = 0;
  const show = verbose ? setInterval(() => {
    for (const e of t?.outpost.events.slice(seen) ?? []) {
      const { type, seq, boot, time: _time, expeditionId: _x, emoji: _e, depth: _d, ...rest } = e as Record<string, unknown>;
      console.log(`  · ${boot}/${seq} ${type} ${JSON.stringify(rest).slice(0, 260)}`);
    }
    seen = t?.outpost.events.length ?? 0;
  }, 100) : null;

  // Ctrl-C, `kill`, a closed terminal: everything is stopped and removed before this goes.
  let ending = false;
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => {
    if (ending) return;
    ending = true;
    say(`${sig}: stopping the outpost and removing it`);
    void (async () => { await t?.close(); await model?.close(); closeGh(); process.exit(130); })();
  });

  let code = 1;
  try {
    t = await makeThrowaway({ env: { ...model?.env, ...AREAS[area].env }, patience: live ? 6 : 1, log: verbose ? (l) => console.log(`  | ${l}`) : undefined });
    say(`Outpost ${t.outpost.name} on :${t.outpost.port}, its chart on :${t.chart.port}, in ${t.tmp}${live ? " (a real model answers)" : ""}`);
    const outcomes = await runSteps(steps, { ...t, model }, say);
    const failed = outcomes.find((o) => !o.ok);
    if (failed) {
      console.log(`\nsmoke: FAILED at step "${failed.step}". The last the outpost sent and printed:`);
      for (const e of t.outpost.events.slice(-12)) console.log(`  · ${e.boot}/${e.seq} ${e.type} ${JSON.stringify({ ...e, type: undefined, seq: undefined, boot: undefined, time: undefined }).slice(0, 300)}`);
      for (const l of t.said(15)) console.log(`  | ${l}`);
    } else {
      const known = outcomes.flatMap((o) => o.known).length;
      say(`passed: ${outcomes.length} steps in ${(outcomes.reduce((n, o) => n + o.ms, 0) / 1000).toFixed(1)}s${known ? `, ${known} known failure${known === 1 ? "" : "s"} noted above` : ""}`);
      code = 0;
    }
  } catch (e) {
    console.error(`smoke: couldn't set up: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  } finally {
    if (show) clearInterval(show);
    const keep = has("--keep") && code !== 0 && !!t;
    const closed = await t?.close(keep);
    await model?.close();
    closeGh();
    if (keep) say(`kept for a look: ${t!.tmp} (remove it when you're done)`);
    for (const l of closed?.left ?? []) { console.error(`smoke: left behind: ${l}`); code = 1; }
  }
  return code;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
