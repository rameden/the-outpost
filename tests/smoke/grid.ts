// The stop / resume / restart grid for the run loop.  npm run smoke:grid
//
// The smoke run (smoke.ts) takes one task through a stop, a resume and a restart, on the API loop,
// at one point: waiting on a card. This walks the whole grid, each cell a run of its own in a
// throwaway outpost (throwaway.ts), against a stand-in model (grid/model.ts):
//
//   three ways a crew member runs   the API loop, Claude Code, an ACP runner     (grid/paths.ts)
//   six points a run can be at      planning, waiting on an approval, mid tool call, mid stream,
//                                   with a background process going, between crew members
//   four things done to it there    Stop then Resume; the outpost restarted from the chart and the run
//                                   picked up; the outpost killed outright and the run picked up; the
//                                   page's connection dropped and brought back      (grid/cells.ts)
//   and one more at one point       Stop, then Resume pressed twice: one run carries it on, on the API loop
//   and one more where a CLI runs   the Quartermaster's CLI killed mid tool call, with a quest out, and
//                                   a plain reply carrying the failed run on
//   and one with two runs at once   on the API loop: a quest that holds a linked folder and waits for
//                                   its helper, another run's quest waiting to land in that folder,
//                                   and Stop then Resume done to the first
//   and one on the API loop         killed outright mid tool call and picked up, then Go back past it:
//                                   what you did in the folder since is left as it is
//   and two on every path           something said to the run, and the outpost down and up: said mid
//                                   tool call and never read, it comes back as a reply behind the run
//                                   picked up, and is read once; said and read before a restart, it
//                                   isn't sent again
//   and two on the API loop         a goal on the conversation: restarted mid tool call, it is still
//                                   there, and is checked when the picked-up run ends; killed while it
//                                   was being checked, it is checked by the next start
//
// One outpost per path, its cells one after another. No key, no network, nothing spent: on the
// Claude Code path the CLI is the real one the Agent SDK ships, pointed at the stand-in.
//
//   npm run smoke:grid                             all 85 cells
//   npm run smoke:grid -- --path api,acp           only those paths (api, claude-code, acp)
//   npm run smoke:grid -- --point tool --action restart    only those points and things done
//   npm run smoke:grid -- --cell cc-stream-stop    only those cells, by id
//   npm run smoke:grid -- --list                   the cells, and nothing run
//   npm run smoke:grid -- --verbose                every event, every line the outpost prints, every request the model gets
//   npm run smoke:grid -- --keep                   on a failure, leave the last outpost's temp folder and say where
//   npm run smoke:grid -- --json <file>            what each cell came to, written there
//
// It exits 0 when every cell walked passed, or failed only where the product is known to (grid/cells.ts, KNOWN), and 1 otherwise.

import { writeFileSync } from "node:fs";
import { ACTIONS, ACTION_NAMES, KNOWN, POINTS, POINT_NAMES, cellId, inGrid, walkCell, type Action, type Cell, type CellOutcome, type Point } from "./grid/cells.ts";
import { startGridModel } from "./grid/model.ts";
import { PATHS, PATH_NAMES, setUpPath, type PathId, type PathSetup } from "./grid/paths.ts";
import { makeThrowaway, type Throwaway } from "./throwaway.ts";

const args = process.argv.slice(2);
const has = (flag: string) => args.includes(flag);
const list = (flag: string) => (has(flag) ? (args[args.indexOf(flag) + 1] ?? "").split(",").filter(Boolean) : []);
const verbose = has("--verbose");
const say = (line: string) => console.log(`grid: ${line}`);

const cells: Cell[] = PATHS.flatMap((path) => POINTS.flatMap((point) => ACTIONS.filter((action) => inGrid(path, point, action)).map((action) => ({ path, point, action, id: cellId(path, point, action) }))));
function chosen(): Cell[] | string {
  const paths = list("--path"), points = list("--point"), actions = list("--action"), ids = list("--cell");
  const bad = [...paths.filter((p) => !PATHS.includes(p as PathId)), ...points.filter((p) => !POINTS.includes(p as Point)), ...actions.filter((a) => !ACTIONS.includes(a as Action)), ...ids.filter((i) => !cells.some((c) => c.id === i))];
  if (bad.length) return `nothing called ${bad.join(", ")}. Paths: ${PATHS.join(", ")}. Points: ${POINTS.join(", ")}. Things done: ${ACTIONS.join(", ")}. Cells are named like ${cells[0]!.id}.`;
  return cells.filter((c) => (!paths.length || paths.includes(c.path)) && (!points.length || points.includes(c.point)) && (!actions.length || actions.includes(c.action)) && (!ids.length || ids.includes(c.id)));
}

type Result = CellOutcome | { cell: Cell; skipped: string };

async function main(): Promise<number> {
  const todo = chosen();
  if (typeof todo === "string") { console.error(`grid: ${todo}`); return 2; }
  if (has("--list")) { for (const c of todo) console.log(`${c.id.padEnd(22)} ${PATH_NAMES[c.path]}, ${POINT_NAMES[c.point]}: ${ACTION_NAMES[c.action]}`); for (const [id, what] of Object.entries(KNOWN)) console.log(`known ${id}: ${what}`); return 0; }

  const model = await startGridModel({ log: verbose ? (l) => console.log(`  ‹ ${l}`) : undefined });
  const results: Result[] = [];
  let t: Throwaway | null = null;
  let setup: PathSetup | null = null;
  let left: string[] = [];
  let kept = "";

  let ending = false;
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => {
    if (ending) return;
    ending = true;
    say(`${sig}: stopping the outpost and removing it`);
    void (async () => { await t?.close(); setup?.close(); await model.close(); process.exit(130); })();
  });

  let seen = 0;
  const show = verbose ? setInterval(() => {
    for (const e of t?.outpost.events.slice(seen) ?? []) {
      const { type, seq, boot, time: _time, emoji: _e, depth: _d, ...rest } = e as Record<string, unknown>;
      console.log(`  · ${boot}/${seq} ${type} ${JSON.stringify(rest).slice(0, 240)}`);
    }
    seen = t?.outpost.events.length ?? 0;
  }, 100) : null;

  const began = Date.now();
  try {
    for (const path of PATHS) {
      const mine = todo.filter((c) => c.path === path);
      if (!mine.length) continue;
      setup = setUpPath(path, model.url);
      if (setup.skip) {
        say(`${PATH_NAMES[path]}: not walked here: ${setup.skip}`);
        for (const cell of mine) results.push({ cell, skipped: setup.skip });
        setup.close(); setup = null;
        continue;
      }
      const started = Date.now();
      seen = 0;
      let failedHere = false;
      try {
        t = await makeThrowaway({ env: setup.env, name: `Grid ${path} ${Math.random().toString(36).slice(2, 6)}`, log: verbose ? (l) => console.log(`  | ${l}`) : undefined });
        say(`${PATH_NAMES[path]}: Outpost ${t.outpost.name} on :${t.outpost.port}, in ${t.tmp}`);
        await t.chart.signIn();
        const up = await t.outpost.launch();
        if (up.status !== 200) throw new Error(`the outpost didn't launch: ${JSON.stringify(up).slice(0, 300)}`);
        t.notePid(t.outpost.pid());
        await setup.ready(t);
        for (const cell of mine) {
          const o = await walkCell({ t, model, path: setup }, cell);
          results.push(o);
          const mark = !o.ok ? "FAIL" : o.known.length ? "know" : "ok  ";
          say(`${mark} ${cell.id.padEnd(22)} ${(o.ms / 1000).toFixed(1).padStart(5)}s  ${o.checks} checks${o.ok ? "" : `\n      ${o.failed}`}`);
          for (const k of o.known) say(`      known ${k}`);
          for (const n of o.notes) say(`      note: ${n}`);
          if (!o.ok) {
            failedHere = true;
            if (verbose || has("--keep")) for (const l of t.said(12)) console.log(`  | ${l}`);
          }
        }
      } catch (e) {
        failedHere = true;
        const why = e instanceof Error ? e.message : String(e);
        console.error(`grid: ${PATH_NAMES[path]}: couldn't be set up or carried on: ${why}`);
        for (const l of t?.said(15) ?? []) console.log(`  | ${l}`);
        for (const cell of mine) if (!results.some((r) => r.cell.id === cell.id)) results.push({ cell, ok: false, ms: 0, checks: 0, failed: `not reached: ${why}`, known: [], notes: [] });
      } finally {
        const keep = has("--keep") && failedHere && !!t;
        const closed = await t?.close(keep);
        if (keep) kept = t!.tmp;
        left.push(...(closed?.left ?? []));
        const stray = setup.alive();
        if (stray.length) left.push(`${stray.length} CLI process${stray.length === 1 ? "" : "es"} started for a run on ${PATH_NAMES[path]} (${stray.join(", ")})`);
        for (const pid of stray) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
        setup.close();
        t = null; setup = null;
      }
      say(`${PATH_NAMES[path]}: ${mine.length} cell${mine.length === 1 ? "" : "s"} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
  } finally {
    if (show) clearInterval(show);
    await model.close();
  }

  // ---------- The grid, as a table ----------
  const word = (r: Result | undefined) => (!r ? "·" : "skipped" in r ? "not walked" : !r.ok ? "FAILS" : r.known.length ? `known ${r.known.map((k) => k.split(":")[0]).join(" ")}` : "passes");
  console.log("");
  for (const path of PATHS) {
    if (!results.some((r) => r.cell.path === path)) continue;
    console.log(`  ${PATH_NAMES[path]}`);
    console.log(`    ${"".padEnd(26)}${ACTIONS.map((a) => a.padEnd(13)).join("")}`);
    for (const point of POINTS) console.log(`    ${POINT_NAMES[point].padEnd(26)}${ACTIONS.map((a) => word(results.find((r) => r.cell.id === cellId(path, point, a))).padEnd(13)).join("")}`);
  }
  const walked = results.filter((r): r is CellOutcome => !("skipped" in r));
  const failed = walked.filter((r) => !r.ok), known = walked.filter((r) => r.ok && r.known.length), skipped = results.length - walked.length;
  console.log("");
  say(`${walked.filter((r) => r.ok && !r.known.length).length} of ${results.length} cells pass` + (known.length ? `, ${known.length} fail only where the product is known to (${[...new Set(known.flatMap((r) => r.known.map((k) => k.split(":")[0])))].join(", ")})` : "") + (failed.length ? `, ${failed.length} FAIL (${failed.map((r) => r.cell.id).join(", ")})` : "") +
    (skipped ? `, ${skipped} not walked` : "") + `, in ${((Date.now() - began) / 1000).toFixed(1)}s`);
  if (has("--json")) {
    const file = args[args.indexOf("--json") + 1];
    if (file) writeFileSync(file, JSON.stringify(results.map((r) => ("skipped" in r ? { ...r.cell, outcome: "not walked", why: r.skipped } : { ...r.cell, outcome: !r.ok ? "fails" : r.known.length ? "known" : "passes", ms: r.ms, checks: r.checks, failed: r.failed, known: r.known, notes: r.notes })), null, 2) + "\n");
  }
  if (kept) say(`kept for a look: ${kept} (remove it when you're done)`);
  for (const l of left) console.error(`grid: left behind: ${l}`);
  return failed.length || left.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
