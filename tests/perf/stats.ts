// The pure parts of the perf run: a number's five samples kept as a median and a spread, a run's
// file, and the table that compares two runs. Nothing here reads the clock, the disk or the page,
// so stats.test.ts runs it under node --test like the rest.

// One number of a run: what each pass measured, and what that comes to.
//   better: which way is an improvement ("lower" for a time or a byte count, "higher" for a frame rate)
//   unit:   ms, KB, count, %, /min… (only for the table)
export type Better = "lower" | "higher";
export type Metric = {
  unit: string;
  better: Better;
  samples: number[];
  median: number;
  min: number;
  max: number;
  q1: number;
  q3: number;
  note?: string;
};

// A step that failed, and in which pass.
export type Failure = { pass: number; step: string; why: string };
export const failureLine = (f: Failure) => `${f.pass ? `pass ${f.pass}: ` : ""}"${f.step}" failed: ${f.why}`;

// A run on disk: notes/hardening/perf/<date>-<commit>.json.
export type Run = {
  version: 1;
  date: string;              // when the run started (ISO)
  commit: string;            // the short commit the page and server were built from
  scriptCommit?: string;     // the last commit of tests/perf/: two runs compare only when it's the same
  dirty: boolean;            // the tree had changes under src/ or ui/ that aren't committed
  passes: number;
  machine: Record<string, unknown>;
  load: { before: number[]; passes: { start: number; end: number }[]; max: number };
  comparable: boolean;       // false when a pass started with the machine's load (1 minute) over LOAD_LIMIT
  notes: string[];           // anything the run says about itself: what it left out
  failures?: Failure[];      // the steps that failed; a file from before this field has them in its notes (failuresOf)
  metrics: Record<string, Metric>;
};

export const LOAD_LIMIT = 5;

// What failed in a run. Files written before `failures` was kept say it in their notes, in failureLine's words.
export function failuresOf(run: Pick<Run, "notes" | "failures">): Failure[] {
  if (run.failures) return run.failures;
  return (run.notes ?? []).flatMap((n): Failure[] => {
    const m = /^pass (\d+): "(.+?)" failed: ([\s\S]*)$/.exec(n);
    if (m) return [{ pass: Number(m[1]), step: m[2], why: m[3] }];
    return n.startsWith("the run stopped: ") ? [{ pass: 0, step: "the run", why: n }] : [];
  });
}

// The value at fraction p of the sorted samples, read between neighbours (the same rule as numpy's default).
export function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}
export const median = (xs: number[]) => quantile([...xs].sort((a, b) => a - b), 0.5);

// Samples that weren't taken (a step that failed in one pass) are left out, not counted as zero.
export function summarize(samples: (number | null | undefined)[], unit: string, better: Better = "lower", note?: string): Metric {
  const kept = samples.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const sorted = [...kept].sort((a, b) => a - b);
  const round = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : NaN);
  return {
    unit, better, samples: kept.map(round),
    median: round(quantile(sorted, 0.5)), min: round(sorted[0] ?? NaN), max: round(sorted.at(-1) ?? NaN),
    q1: round(quantile(sorted, 0.25)), q3: round(quantile(sorted, 0.75)),
    ...(note ? { note } : {}),
  };
}

// The run's load: comparable only when no reading went over the limit.
export const comparableLoad = (readings: number[], limit = LOAD_LIMIT) => readings.every((x) => x <= limit);

// How far apart a number's passes landed (max - min). One sample, or the same every time: 0.
export const spread = (m: Pick<Metric, "min" | "max">) => (Number.isFinite(m.max - m.min) ? m.max - m.min : 0);

// Two runs' medians differ by more than either run's spread: the change is past what the passes
// themselves vary by. A number that never varies (a file's size) moves past its spread with any
// change of 0.1% or more; under that it's rounding (a rate per minute over a window a few ms long).
export const NOISE = 0.001;
export function pastSpread(before: Pick<Metric, "median" | "min" | "max">, after: Pick<Metric, "median" | "min" | "max">): boolean {
  if (!Number.isFinite(before.median) || !Number.isFinite(after.median)) return false;
  return Math.abs(after.median - before.median) > Math.max(spread(before), spread(after), Math.abs(before.median) * NOISE);
}

export type Verdict = "better" | "worse" | "same" | "new" | "gone" | "—";
export type Row = { key: string; unit: string; before: number | null; after: number | null; change: number | null; pct: number | null; past: boolean; verdict: Verdict; short: string };

type Measured = Pick<Run, "metrics"> & { passes?: number };
// How many of the passes that should have taken a number did, when some didn't ("1 of 5"); "" when all did.
// The soak is run in the last pass only.
function shortOf(key: string, run: Measured): string {
  if (run.passes === undefined) return "";
  const want = key.startsWith("soak.") ? 1 : run.passes, got = run.metrics[key]?.samples.length ?? 0;
  return got < want ? `${got} of ${want}` : "";
}

export function compareRuns(a: Measured, b: Measured): Row[] {
  const keys = [...new Set([...Object.keys(a.metrics), ...Object.keys(b.metrics)])].sort();
  return keys.map((key): Row => {
    const x = a.metrics[key], y = b.metrics[key];
    const ok = (m?: Metric) => !!m && Number.isFinite(m.median);
    const sa = shortOf(key, a), sb = shortOf(key, b);
    const short = sa || sb ? `${sa || "all"} → ${sb || "all"}` : "";
    if (!ok(x) && !ok(y)) return { key, unit: (x ?? y)!.unit, before: null, after: null, change: null, pct: null, past: false, verdict: "—", short };
    if (!ok(x)) return { key, unit: y!.unit, before: null, after: y!.median, change: null, pct: null, past: false, verdict: "new", short };
    if (!ok(y)) return { key, unit: x!.unit, before: x!.median, after: null, change: null, pct: null, past: false, verdict: "gone", short };
    const change = y!.median - x!.median;
    const past = pastSpread(x!, y!);
    const better = (y!.better ?? x!.better) === "higher" ? change > 0 : change < 0;
    return {
      key, unit: y!.unit, before: x!.median, after: y!.median,
      change: Math.round(change * 1000) / 1000,
      pct: x!.median !== 0 ? Math.round((change / Math.abs(x!.median)) * 1000) / 10 : null,
      past, verdict: !past ? "same" : better ? "better" : "worse", short,
    };
  });
}

const num = (x: number | null) => (x === null ? "—" : Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2));
// The comparison as a plain table, one line a number: before, after, the change, whether it's past the
// spread, and, for a number some passes didn't take, how many did in each run.
export function formatCompare(rows: Row[], o: { onlyMoved?: boolean } = {}): string {
  const shown = o.onlyMoved ? rows.filter((r) => r.past || r.verdict === "new" || r.verdict === "gone") : rows;
  const head = ["metric", "unit", "before", "after", "change", "%", "past spread", "passes short"];
  const body = shown.map((r) => [r.key, r.unit, num(r.before), num(r.after), r.change === null ? "—" : (r.change > 0 ? "+" : "") + num(r.change), r.pct === null ? "—" : `${r.pct > 0 ? "+" : ""}${r.pct}%`, r.past ? r.verdict : r.verdict === "same" ? "no" : r.verdict, r.short]);
  const widths = head.map((h, i) => Math.max(h.length, ...body.map((l) => l[i].length)));
  const line = (l: string[]) => l.map((c, i) => (i === 0 || i === 1 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ").trimEnd();
  return [line(head), widths.map((w) => "-".repeat(w)).join("  "), ...body.map(line)].join("\n");
}

// The whole of --compare: what to print, and the code to end with. A run with a failed step is said
// first, and ends it with 1 unless `anyway`: what that step measures is missing or rests on fewer passes.
export function compareReport(a: { file: string; run: Run }, b: { file: string; run: Run }, o: { onlyMoved?: boolean; anyway?: boolean } = {}): { text: string; code: number } {
  const out: string[] = [];
  const sides = [["before", a], ["after", b]] as const;
  const failed = sides.map(([when, x]) => ({ when, list: failuresOf(x.run) })).filter((x) => x.list.length);
  if (failed.length) {
    out.push(`FAILED STEPS in the run ${failed.map((f) => f.when).join(" and the run ")}: the numbers those steps take are missing, or come from fewer passes.`);
    for (const f of failed) for (const l of f.list) out.push(`  ${f.when}: ${failureLine(l)}`);
    out.push(o.anyway ? "" : "This ends with 1 for that; --anyway to go on.\n");
  }
  for (const [when, { file, run }] of sides) out.push(`${`${when}:`.padEnd(8)}${file} (${run.commit}, ${run.date}, ${run.passes} passes${run.comparable ? "" : `, NOT COMPARABLE: load over ${LOAD_LIMIT}`})`);
  out.push("");
  if (a.run.scriptCommit !== b.run.scriptCommit) out.push(`NOTE: the two runs used different commits of tests/perf/ (${a.run.scriptCommit} and ${b.run.scriptCommit}): run both ends again with the same script.\n`);
  const rows = compareRuns(a.run, b.run);
  out.push(formatCompare(rows, o));
  const n = (v: Verdict) => rows.filter((r) => r.verdict === v).length, short = rows.filter((r) => r.short).length;
  out.push(`\n${n("better")} better and ${n("worse")} worse past the spread, ${n("same")} the same.`);
  if (short) out.push(`${short} of the numbers weren't taken in every pass: the last column says in how many.`);
  return { text: out.join("\n"), code: failed.length && !o.anyway ? 1 : 0 };
}

// One run's numbers as a markdown table: median, and the spread as min–max.
export function formatRun(run: Pick<Run, "metrics">): string {
  const lines = ["| metric | unit | median | min–max | n |", "|---|---|---|---|---|"];
  for (const [k, m] of Object.entries(run.metrics).sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`| ${k} | ${m.unit} | ${num(Number.isFinite(m.median) ? m.median : null)} | ${m.samples.length ? `${num(m.min)}–${num(m.max)}` : "—"} | ${m.samples.length} |`);
  }
  return lines.join("\n");
}

// Server time per route: "GET /api/conversation?id=x" and "GET /api/conversation?id=y" are one route; so is every /assets/ file.
export function routeOf(method: string, url: string): string {
  const path = url.split("?")[0].split("#")[0];
  if (path.startsWith("/assets/")) return `${method} /assets/*`;
  if (/^\/(c|p)\/[^/]+/.test(path)) return `${method} /${path.split("/")[1]}/:id`;
  return `${method} ${path}`;
}

// A JS file's bytes no function that ran touched, from CDP's precise coverage (Profiler.takePreciseCoverage):
// every range painted in order, outer before inner, so an inner range's count wins over its function's.
export function unusedJsBytes(length: number, functions: { ranges: { startOffset: number; endOffset: number; count: number }[] }[]): number {
  const ranges = functions.flatMap((f) => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const used = new Uint8Array(length);
  for (const r of ranges) used.fill(r.count > 0 ? 1 : 0, Math.max(0, r.startOffset), Math.min(length, r.endOffset));
  let unused = 0;
  for (let i = 0; i < length; i++) if (!used[i]) unused++;
  return unused;
}

// A stylesheet's bytes no rule that matched covers (CSS.stopRuleUsageTracking): its length less the union of used rules.
export function unusedCssBytes(length: number, rules: { startOffset: number; endOffset: number; used: boolean }[]): number {
  const used = rules.filter((r) => r.used).sort((a, b) => a.startOffset - b.startOffset);
  let covered = 0, reach = 0;
  for (const r of used) {
    const s = Math.max(r.startOffset, reach), e = Math.min(r.endOffset, length);
    if (e > s) covered += e - s;
    reach = Math.max(reach, r.endOffset);
  }
  return Math.max(0, length - covered);
}
