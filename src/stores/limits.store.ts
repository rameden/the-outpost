// Your Claude plan's usage limits, as Claude Code reports them during subscription runs: the
// 5-hour and weekly windows, how full each is, and when it resets. When a window is used up the
// camp pauses instead of failing: queued expeditions and scheduled jobs wait for the reset. A limit
// that is one model's alone (the weekly Opus limit) holds back that model's work and nothing else.
// Kept in camp/limits.json so a restart (or a `watch --once` run) still knows about a pause.

import { statSync } from "node:fs";
import { changingFile, readJsonOr, writeJsonAtomic } from "../utils/atomic.js";
import { emit } from "../services/run/events.service.js";
import { campRuntime } from "../services/outposts/settings.service.js";
import { campFile } from "../config/paths.js";

export const LIMITS_PATH = campFile("limits.json");
export type PlanLimit = {
  type: string;                                   // five_hour, seven_day, seven_day_opus…
  status: "allowed" | "allowed_warning" | "rejected";
  utilization?: number;                           // 0–1
  resetsAt?: number;                              // ms since epoch
  seen: number;                                   // when Claude Code last reported it
  measured?: number;                              // when its utilization was last read from your plan's own usage figures
};
// Extra usage: once a plan window is used up, Claude Code can carry on by drawing on credit.
// Amounts are in the currency's own units (dollars, not cents).
export type Credit = {
  enabled?: boolean;                              // whether your plan can draw on credit at all
  limit?: number | null;                          // the monthly cap (null: no cap)
  used?: number | null;                           // spent on credit this month
  currency?: string;                              // USD, EUR…
  measured?: number;                              // when these figures were last read from your plan
  inUse?: boolean;                                // the crew is running on credit right now
  until?: number;                                 // …until this (the reset of the window that ran out)
  out?: boolean;                                  // credit is used up (or can't cover more work)
  seen?: number;                                  // when Claude Code last said anything about it
};
type Saved = { limits: Record<string, PlanLimit>; resumed?: number; credit?: Credit };

// Kept until the file changes: `npm run watch` and mission control both write it, and each must
// see what the other noted (a pause one of them hit holds for both).
let cache: Saved | null = null;
let cacheKey = "";
let unsaved = false; // the cache holds something the file doesn't: its last save failed
const fileKey = () => { try { const st = statSync(LIMITS_PATH); return `${process.cwd()}|${st.mtimeMs}:${st.size}`; } catch { return `${process.cwd()}|none`; } };
function load(): Saved {
  const key = fileKey();
  if (cache && cacheKey === key) return cache;
  // Can't be opened: what was last known holds (a pause does), and it's read again next time.
  let opened = true;
  const known = cacheKey.startsWith(`${process.cwd()}|`) ? cache : null;
  const file = (readJsonOr(LIMITS_PATH, null, () => { opened = false; return known; }) as Saved | null) ?? { limits: {} };
  file.limits ??= {};
  unsaved &&= !!known; // what was noted in another outpost's folder isn't this one's
  cache = unsaved && known && opened ? newestOf(known, file) : file;
  cacheKey = opened ? key : `${process.cwd()}|unread`;
  return cache;
}
// What's known here but couldn't be saved, put together with what the file says: the later word on
// each. So a limit that was refused holds on a full disk, and goes into the file with the next save
// that works, without undoing what another process noted meanwhile.
function newestOf(known: Saved, file: Saved): Saved {
  const limits = { ...file.limits };
  for (const [type, l] of Object.entries(known.limits)) if (!limits[type] || l.seen >= limits[type].seen) limits[type] = l;
  const said = (c?: Credit) => Math.max(c?.seen ?? 0, c?.measured ?? 0);
  const credit = known.credit && said(known.credit) >= said(file.credit) ? known.credit : file.credit;
  const resumed = Math.max(known.resumed ?? 0, file.resumed ?? 0);
  return { ...file, limits, ...(credit ? { credit } : {}), ...(resumed ? { resumed } : {}) };
}
function save(s: Saved) {
  cache = s;
  // Called as Claude Code speaks, in the middle of a run: a limit that can't be written down is
  // still known here, and is no reason for the run to fail. The next load reads the file again (it
  // may be one that couldn't be read) and adds to it what wasn't saved.
  try { writeJsonAtomic(LIMITS_PATH, s); cacheKey = fileKey(); unsaved = false; }
  catch (err) { unsaved = true; cacheKey = `${process.cwd()}|unread`; console.error(`⚠️  Your plan's limits couldn't be saved: ${(err as Error).message}`); }
}

const LABELS: Record<string, string> = {
  five_hour: "5-hour limit", seven_day: "weekly limit", seven_day_opus: "weekly Opus limit",
  seven_day_sonnet: "weekly Sonnet limit", overage: "extra usage",
};
// "model:Fable" is a weekly limit of its own for one model.
export const limitLabel = (type: string) => LABELS[type] ?? (type.startsWith("model:") ? `weekly ${type.slice(6)} limit` : type.replace(/_/g, " "));

// A run on Fable that meets its weekly limit is told "seven_day_overage_included", while the plan's
// own figures call that window "Fable". It's kept under the one name, so it holds Fable's work alone
// and the figures lift it once there's room.
const keptAs = (type: string) => type === "seven_day_overage_included" ? "model:Fable" : type;

// Which model a limit is for, or null when it's the whole plan's. A type this code doesn't know is
// taken for the whole plan's: work that waits when it needn't is better than work sent to be refused.
const oneModels = (type: string): string | null =>
  type === "seven_day_opus" ? "opus" : type === "seven_day_sonnet" ? "sonnet" : type.startsWith("model:") ? type.slice(6).trim().toLowerCase() || null : null;
// Whether a limit stands in the way of work on this model; with no model, of work on any at all.
// (A model named with where it's from, "copilot:claude-…", isn't on the Claude plan, and Auto picks
// one there's room on. A limit names its model as a person would, "Fable" or "Opus 5.5", and a
// model's id has dashes there.)
function holds(type: string, model?: string): boolean {
  const name = oneModels(type)?.replace(/[\s.]+/g, "-");
  if (name === undefined) return true;
  if (model === undefined) return false;
  const on = model.trim().toLowerCase().replace(/\[1m\]$/, "");
  // Which model Claude Code's own default is isn't known here, so any one model's limit may be its.
  if (!on || on === "default") return true;
  if (on === "auto" || on.includes(":")) return false;
  // Opus while it plans, Sonnet after: a run needs both.
  if (on === "opusplan") return /^(opus|sonnet)(-|$)/.test(name);
  // An alias ("opus") is whichever version Claude Code takes it for, so a limit on one version may be its too.
  return on.includes(name) || name.startsWith(`${on}-`);
}

// From Claude Code's rate_limit_event. Times may arrive in seconds; utilization as 0–1 or 0–100.
const ms = (t: unknown) => typeof t === "number" ? (t < 1e12 ? t * 1000 : t) : undefined;
export function noteRateLimit(info: { status?: string; resetsAt?: number; rateLimitType?: string; utilization?: number; isUsingOverage?: boolean; overageStatus?: string; overageDisabledReason?: string }) {
  if (!info || (info.status !== "allowed" && info.status !== "allowed_warning" && info.status !== "rejected")) return;
  const type = keptAs(info.rateLimitType ?? "five_hour");
  const resetsAt = ms(info.resetsAt);
  noteCreditEvent(info, resetsAt);
  const utilization = typeof info.utilization === "number" ? (info.utilization > 1 ? info.utilization / 100 : info.utilization) : undefined;
  // Still running on extra usage: the plan window is full, but work isn't blocked.
  const status = info.status === "rejected" && info.isUsingOverage ? "allowed_warning" : info.status;
  // Read, changed and saved under the file's lock: a run in another process (the watcher, the
  // terminal) notes its own limits in the same file, and each would put back what it had read.
  const changed = changingFile(LIMITS_PATH, () => {
    const s = load();
    const before = s.limits[type];
    // Most events say only "allowed", with no figure. The figure we have is kept only while it's
    // still about the same window, and never a "used up" that the window has since moved past:
    // otherwise a limit that reset shows as 100% used for the rest of the day.
    // (The two sources name a window's reset to different precision, so "the same" is within a minute.)
    const sameWindow = !!before && (resetsAt === undefined || (before.resetsAt !== undefined && Math.abs(before.resetsAt - resetsAt) < 60_000));
    const kept = sameWindow && !(before!.status === "rejected" && status !== "rejected") ? before!.utilization : undefined;
    const next: PlanLimit = { type, status, utilization: utilization ?? (status === "rejected" ? 1 : kept), resetsAt: resetsAt ?? before?.resetsAt, seen: Date.now(),
      ...(utilization === undefined && kept !== undefined && before?.measured ? { measured: before.measured } : {}) };
    const changed = !before || before.status !== next.status || !sameWindow ||
      Math.round((before.utilization ?? 0) * 100) !== Math.round((next.utilization ?? 0) * 100);
    save({ ...s, limits: { ...s.limits, [type]: next } });
    return changed;
  });
  if (changed) emit({ type: "changed", what: "limits" });
}

// What a run event says about credit: whether this run is drawing on it, and whether it ran out.
function noteCreditEvent(info: { isUsingOverage?: boolean; overageStatus?: string; overageDisabledReason?: string }, resetsAt?: number) {
  const out = info.overageStatus === "rejected" || info.overageDisabledReason === "out_of_credits";
  if (info.isUsingOverage === undefined && !out) return;
  const changed = changingFile(LIMITS_PATH, () => {
    const s = load();
    const before = s.credit ?? {};
    const inUse = !!info.isUsingOverage && !out;
    const next: Credit = { ...before, inUse, until: inUse ? resetsAt ?? before.until : undefined, out, seen: Date.now() };
    if (before.inUse === next.inUse && !!before.out === out && before.until === next.until) return false;
    save({ ...s, credit: next });
    return true;
  });
  if (changed) emit({ type: "changed", what: "limits" });
}

// Extra usage as your plan reports it (Claude Code's usage read): amounts arrive in minor units
// (cents for USD), so they're turned into the currency's own units here.
export type ExtraUsage = { is_enabled?: boolean; monthly_limit?: number | null; used_credits?: number | null; currency?: string | null };
export function noteCredit(extra: ExtraUsage | null | undefined, now = Date.now()) {
  if (!extra || typeof extra !== "object") return;
  const currency = typeof extra.currency === "string" && /^[A-Z]{3}$/.test(extra.currency) ? extra.currency : "USD";
  let digits = 2;
  try { digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2; } catch { /* unknown code: cents */ }
  const unit = (n: unknown) => typeof n === "number" ? n / 10 ** digits : null;
  const limit = unit(extra.monthly_limit), used = unit(extra.used_credits);
  const out = !!extra.is_enabled && limit !== null && used !== null && used >= limit;
  changingFile(LIMITS_PATH, () => {
    const s = load();
    save({ ...s, credit: { ...s.credit, enabled: !!extra.is_enabled, limit, used, currency, measured: now, out: out || (s.credit?.out && !extra.is_enabled) || undefined } });
  });
  emit({ type: "changed", what: "limits" });
}

// Credit as the UI shows it: null when your plan has none and isn't using any.
export function creditState(now = Date.now()) {
  const c = load().credit;
  if (!c) return null;
  const inUse = !!c.inUse && (!c.until || c.until > now);
  if (!c.enabled && !inUse && !c.out) return null;
  const left = c.limit != null && c.used != null ? Math.max(0, c.limit - c.used) : null;
  return { inUse, until: inUse ? c.until ?? null : null, out: !!c.out, limit: c.limit ?? null, used: c.used ?? null, left, currency: c.currency ?? "USD", measured: c.measured ?? null };
}

// Your plan's own usage figures (what `/usage` shows in Claude Code): each window, how full, and
// when it resets. These are the real numbers; the events above mostly say only "still allowed".
// A window you've been told is used up stays used up until the figures say there's room again.
export type UsageWindow = { type: string; utilization: number; resetsAt?: number }; // utilization 0–1
export function noteUsage(windows: UsageWindow[], now = Date.now()) {
  if (!windows.length) return;
  changingFile(LIMITS_PATH, () => {
    const s = load();
    const limits = { ...s.limits };
    for (const w of windows) {
      const before = limits[w.type];
      if (before?.status === "rejected" && before.seen > now) continue; // refused since these were read
      const u = Math.max(0, Math.min(1, w.utilization));
      const status: PlanLimit["status"] = before?.status === "rejected" && u >= 1 ? "rejected" : u >= 0.8 ? "allowed_warning" : "allowed";
      limits[w.type] = { type: w.type, status, utilization: u, resetsAt: w.resetsAt ?? before?.resetsAt, seen: now, measured: now };
    }
    // A used-up window with extra usage on means the crew is on credit until it resets; no used-up
    // window means it isn't on credit any more.
    const full = windows.filter((w) => w.utilization >= 1);
    const credit = s.credit && (full.length ? (s.credit.enabled ? { ...s.credit, inUse: true, until: Math.max(...full.map((w) => w.resetsAt ?? 0)) || s.credit.until } : s.credit) : { ...s.credit, inUse: false, until: undefined });
    save({ ...s, limits, ...(credit ? { credit } : {}) });
  });
  emit({ type: "changed", what: "limits" });
}
// When the figures were last read (0: never).
export const usageMeasuredAt = () => Math.max(0, ...Object.values(load().limits).map((l) => l.measured ?? 0));

// Current windows (ones whose reset time has passed are dropped).
export function planLimits(now = Date.now()): PlanLimit[] {
  return Object.values(load().limits).filter((l) => !l.resetsAt || l.resetsAt > now);
}

// If a window is used up: when work can start again (ms). Otherwise null. With no model it's the
// limits that stop everything; with one, that model's own as well, so whoever knows which model the
// work is for asks with it.
// A rejection with no reset time holds for 5 minutes. "Try anyway" (resumeNow) clears the pause
// until Claude Code reports the limit again.
export function pausedUntil(now = Date.now(), model?: string): number | null {
  if (campRuntime() !== "claude-code") return null;
  return planUsedUpUntil(now, model);
}
// The same for something on the plan whatever the crew runs on (Velocity's Outrider, with no key).
export function planUsedUpUntil(now = Date.now(), model?: string): number | null {
  return Math.max(0, ...inForce(now, model).map(lasts)) || null;
}
const lasts = (l: PlanLimit) => l.resetsAt ?? l.seen + 5 * 60_000;
function inForce(now: number, model?: string): PlanLimit[] {
  const s = load();
  return Object.values(s.limits).filter((l) => l.status === "rejected" && !(s.resumed && s.resumed >= l.seen) && lasts(l) > now && holds(l.type, model));
}

export function resumeNow() {
  changingFile(LIMITS_PATH, () => save({ ...load(), resumed: Date.now() }));
  emit({ type: "changed", what: "limits" });
}

// model: as it was given to pausedUntil, so the limits named are the ones that hold this work.
export function pauseMessage(until: number, model?: string): string {
  const blocked = inForce(Date.now(), model).map((l) => limitLabel(l.type));
  const at = new Date(until).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  return `Your Claude plan's ${blocked.join(" and ") || "usage limit"}${USED_UP}${at}.`;
}
// Whether that's what a run stopped on: its error is the message above, or its reply has it in it.
// It goes by the message's own words, so a reply that quotes the whole sentence would pass for it,
// and Claude Code's failures, which are reworded to it while a limit is in force, always do.
const USED_UP = " is used up. It resets ";
export const saysUsedUp = (text: string) => text.includes("Your Claude plan's ") && text.includes(USED_UP);

export function resetLimitsForTests() { cache = { limits: {} }; unsaved = false; }
