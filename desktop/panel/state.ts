// What the panel shows: the panel is the indicator in the top bar of an always-on Linux box that
// runs Outpost under systemd (scripts/keep/keep.sh's job), and the small dashboard it opens
// (desktop/panel/main.ts). It shows the jobs systemd keeps running, the checkout they run from, the
// outposts on the star chart with the runs going in each, and the machine.
//
// The facts come from three places, each read by main.ts and handed in here as text or plain
// values: systemctl (the jobs), the star chart's own routes while it answers (/api/outposts,
// /api/update: scripts/launch.ts) and each outpost's camp/queue.json (the runs going in it), and
// the machine (/proc/meminfo, the thermal zones, statfs).
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/state.test.ts).

import { CAMP_ROLE, JOB_PREFIX } from "../../src/config/jobnames.ts";
import type { UpdateStatus } from "../../src/services/outposts/update.service.ts";
import type { Asking } from "./actions.ts";

// The jobs are <LABEL>.<role>.service: chart (scripts/keep/keep.sh), and any other. Outposts are
// started by the star chart and nothing else, so a camp job (one outpost run as a job of its own,
// from before the chart started them) isn't shown: the panel never offers to start one.
export const LABEL = JOB_PREFIX;
const NOT_SHOWN = new RegExp(`(^|\\.)${CAMP_ROLE}$`);

export type Unit = {
  id: string;           // app.outpostmae.chart.service
  role: string;         // chart
  active: string;       // active, inactive, failed, activating, deactivating, reloading
  sub: string;          // running, dead, exited, auto-restart…
  since: number | null; // when it became active (ms since the epoch), null when it isn't
  dir: string;          // its WorkingDirectory: the checkout it runs
};

export type Outpost = { id: string; name: string; port: number; dir: string; running: boolean; starting: boolean; ours: boolean; runs: string[]; queued: number };

export type Machine = { load: number; cores: number; memUsed: number; memTotal: number; diskUsed: number; diskTotal: number; tempC: number | null; upMs: number };

export type Said = { ok: boolean; text: string };

export type PanelState = {
  host: string;
  at: number;                 // when this was read
  units: Unit[];
  port: number;               // the star chart's
  answering: boolean;         // the star chart answers on it
  code: UpdateStatus | null;  // the checkout, as the chart (or the panel itself) sees it
  outposts: Outpost[];
  machine: Machine;
  doing: string;              // what's going now ("Pulling…"), "" when nothing
  said: Said | null;          // what the last thing done said
  asking: Asking | null;      // on the kiosk's screen: the question waiting for a tap (actions.ts, askingFor)
};

// Where the chart's key may be (camp/.chart-key under each): the checkout the chart's job runs, then
// the panel's own. They differ when the panel was installed from another checkout than the chart's.
export const keyDirs = (units: Unit[], here: string): string[] =>
  [...new Set([units.find((u) => u.role === "chart")?.dir, here].filter((d): d is string => !!d))];

export const roleOf = (id: string) => id.replace(/\.service$/, "").slice(LABEL.length + 1);

// `systemctl --user list-unit-files --no-legend --plain 'app.outpostmae.*'`: the jobs this machine
// has, loaded or not (a stopped job isn't loaded, so `show` with a pattern would miss it).
export function unitFilesFrom(out: string): string[] {
  return out.split("\n").map((l) => l.trim().split(/\s+/)[0] ?? "").filter((id) => id.startsWith(`${LABEL}.`) && id.endsWith(".service"));
}

// The properties `show` is asked for, and the units it says them of. `show` prints each unit as
// key=value lines, the units apart by a blank line. When a unit went active is read from the
// monotonic clock (microseconds since boot), which needs no time zone: uptime and now turn it into
// a time.
export const SHOW_PROPS = "Id,ActiveState,SubState,ActiveEnterTimestampMonotonic,WorkingDirectory";

export function unitsFrom(out: string, upS: number, now: number): Unit[] {
  return out.split(/\n\s*\n/).flatMap((block) => {
    const p: Record<string, string> = {};
    for (const line of block.split("\n")) { const i = line.indexOf("="); if (i > 0) p[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
    if (!p.Id?.startsWith(`${LABEL}.`) || NOT_SHOWN.test(roleOf(p.Id))) return [];
    const mono = Number(p.ActiveEnterTimestampMonotonic) || 0;
    const up = p.ActiveState === "active" && mono > 0;
    return [{ id: p.Id, role: roleOf(p.Id), active: p.ActiveState ?? "unknown", sub: p.SubState ?? "", since: up ? Math.round(now - (upS * 1000 - mono / 1000)) : null, dir: p.WorkingDirectory ?? "" }];
  }).sort((a, b) => order(a.role) - order(b.role) || a.role.localeCompare(b.role));
}
const ORDER = ["chart"];
const order = (role: string) => (ORDER.includes(role) ? ORDER.indexOf(role) : ORDER.length);

// Where a unit's output goes: its StandardOutput=append:<file> line (`systemctl --user cat`).
export function logFileIn(unitText: string): string | null {
  const m = /^StandardOutput=(?:append|file):(.+)$/m.exec(unitText);
  return m ? m[1].trim() : null;
}

// The star chart's GET /api/outposts, kept only where it's what was asked for. The runs are read
// later, from each outpost's own queue.
export function outpostsFrom(raw: unknown): Outpost[] {
  const list = (raw as { outposts?: unknown } | null)?.outposts;
  if (!Array.isArray(list)) return [];
  return list.flatMap((o: Record<string, unknown> | null) => o && typeof o.id === "string" && typeof o.name === "string" && typeof o.dir === "string"
    ? [{ id: o.id, name: o.name.slice(0, 60), port: Number(o.port) || 0, dir: o.dir, running: o.running === true, starting: o.starting === true, ours: o.ours === true, runs: [], queued: 0 }]
    : []);
}

// An outpost's camp/queue.json (src/stores/queuefile.store.ts): the labels of the runs going, and
// how many wait.
export const QUEUE_FILE = ["camp", "queue.json"] as const;
export function queueFrom(raw: unknown): { runs: string[]; queued: number } {
  const q = raw as { running?: unknown; queued?: unknown } | null;
  const label = (w: unknown) => { const l = (w as { label?: unknown } | null)?.label; return typeof l === "string" && l.trim() ? l.trim().slice(0, 80) : "A run"; };
  return { runs: Array.isArray(q?.running) ? q.running.map(label) : [], queued: Array.isArray(q?.queued) ? q.queued.length : 0 };
}

// /proc/meminfo's MemTotal and MemAvailable, in bytes: used is what isn't available.
export function memoryFrom(meminfo: string): { used: number; total: number } | null {
  const kb = (key: string) => { const m = new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, "m").exec(meminfo); return m ? Number(m[1]) * 1024 : null; };
  const total = kb("MemTotal"), free = kb("MemAvailable");
  return total && free !== null ? { used: total - free, total } : null;
}

// The machine's temperature: the CPU package's zone when there is one, else the hottest. Each zone
// is its type and its reading in millidegrees.
export function temperatureFrom(zones: { type: string; milli: string }[]): number | null {
  const read = zones.map((z) => ({ type: z.type.trim(), c: Number(z.milli.trim()) / 1000 })).filter((z) => Number.isFinite(z.c) && z.c > 0 && z.c < 150);
  if (!read.length) return null;
  const pkg = read.find((z) => z.type === "x86_pkg_temp");
  return Math.round(pkg ? pkg.c : Math.max(...read.map((z) => z.c)));
}

export type Colour = "green" | "amber" | "red" | "grey";
export type Light = { colour: Colour; line: string };

// The indicator's colour, and the line beside it (the tray's tooltip and the menu's first line).
// Red: the star chart's job is down or a job failed. Amber: it's coming up or going down, it's up
// but not answering, or the checkout wants something (behind, a restart due, not on main). Green:
// all well. Grey: there's no chart job here to watch.
export function lightOf(s: Pick<PanelState, "units" | "answering" | "code" | "doing">): Light {
  const chart = s.units.find((u) => u.role === "chart");
  if (!chart) return { colour: "grey", line: "No star chart job on this machine" };
  const failed = s.units.filter((u) => u.active === "failed");
  if (failed.length) return { colour: "red", line: `${list(failed.map((u) => u.role))} failed` };
  if (s.doing) return { colour: "amber", line: s.doing };
  if (chart.active !== "active") {
    return chart.active === "activating" || chart.sub === "auto-restart" ? { colour: "amber", line: "Star chart starting…" } : { colour: "red", line: "Star chart stopped" };
  }
  if (!s.answering) return { colour: "amber", line: "Star chart running, not answering yet" };
  const c = s.code;
  if (c?.branch && c.branch !== "main") return { colour: "amber", line: `On ${c.branch}, not main` };
  if (c?.underway) return { colour: "amber", line: "An update is under way" };
  if (c?.unfinished) return { colour: "amber", line: "The last update didn't finish: pull again" };
  if (c?.restart) return { colour: "amber", line: "Restart to run the code here now" };
  if (c?.behind) return { colour: "amber", line: `${c.behind} ${c.behind === 1 ? "commit" : "commits"} to pull` };
  return { colour: "green", line: "Star chart running" };
}

const list = (xs: string[]) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// "3h 12m", "4m", "2d 5h": how long, for a job's uptime and the machine's.
export function howLong(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

// "3.1/16 GB"
export const gigabytes = (used: number, total: number) => `${(used / 2 ** 30).toFixed(1)}/${Math.round(total / 2 ** 30)} GB`;

export const runsGoing = (outposts: Outpost[]) => outposts.reduce((n, o) => n + o.runs.length, 0);
