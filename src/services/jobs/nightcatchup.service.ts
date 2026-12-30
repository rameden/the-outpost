// The nightly catch-up: once a day, at the time you set, the linked folders that are git
// repositories are brought up to what their remotes have (projects/linkcatchup.service.ts: a fetch,
// then fast-forwards only). Off unless you turn it on (Settings → Automatic work). The same catch-up
// is there to ask for by hand: of every folder from that row, of one from its panel in Settings →
// Folders and from its branch picker.
//
// It waits for nothing: a folder a run is working in, or one with edits that aren't committed, is
// left as it is that night and said so. Not while everything is paused, which is tried again each
// minute for CATCH_UP_WITHIN and then left for the next day. An outpost that was down at the time
// does it as it comes up, if that's within the same while.
//
// camp/night/catch-up.json is the last catch-up of every folder, by hand or by the clock: what the
// Settings row says, and what tells a day's catch-up it has been done. One of a single folder is
// answered to whoever asked and isn't that record.
//
// camp/night/catch-up-folders.json is each folder's own last catch-up, whichever kind it was in: what
// its panel in Settings → Folders says. A folder that's unlinked is dropped from it at the next
// catch-up, and one linked again somewhere else doesn't get the old folder's.
//
// The time is this machine's own, as the nightly restart's is.

import { mkdirSync } from "node:fs";
import { posix } from "node:path";
import { NIGHT_DIR } from "./nightshift.service.js";
import { lastTime } from "./nightrestart.service.js";
import { readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { failed } from "../../stores/errlog.store.js";
import { isPaused } from "../../stores/pause.store.js";
import { emit } from "../run/events.service.js";
import { drive, type Drive } from "../outposts/settings.service.js";
import { catchUpLine, catchUpLinks, type LinkCaughtUp } from "../projects/linkcatchup.service.js";
import { loadLinks, type LinkLastCaughtUp } from "../projects/links.service.js";

const RECORD = posix.join(NIGHT_DIR, "catch-up.json");
const EACH = posix.join(NIGHT_DIR, "catch-up-folders.json");
export const CATCH_UP_WITHIN = 2 * 3_600_000; // how long after its time it may still come

export type CaughtUpLinks = { at: string; by: "night" | "you"; folders: LinkCaughtUp[] };

// ---------- The catch-up ----------
// One at a time, whoever asks: two gits moving branches in one repository would trip over each
// other's locks. A catch-up of every folder that's asked for while one is going is that one.
let turn: Promise<unknown> = Promise.resolve();
let all: Promise<CaughtUpLinks> | null = null;
let waiting = 0;
const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  waiting++;
  const mine = turn.then(work, work).finally(() => { waiting--; });
  turn = mine.catch(() => {});
  return mine;
};
// One is under way or waiting its turn: a restart now would end a git part-way (ticks.service.ts).
export const catchingUp = (): boolean => waiting > 0;
export function catchUpNow(by: CaughtUpLinks["by"], only?: string, run: typeof catchUpLinks = catchUpLinks, now = new Date()): Promise<CaughtUpLinks> {
  const go = async (): Promise<CaughtUpLinks> => {
    const done: CaughtUpLinks = { at: now.toISOString(), by, folders: await run(only) };
    if (!only) keep(done);
    keepEach(done);
    return done;
  };
  if (only) return inTurn(go);
  return all ??= inTurn(go).finally(() => { all = null; });
}

// ---------- The watch ----------
// at, since: the time that's set, and from when it counts: any time, for the first look of a
// process, or the moment it was set (one set for ten minutes ago means tomorrow's).
let watch: { at: string; since: number } | null = null;
let seen = false; // the setting has been looked at since the process began

// Called every minute (ticks.service.ts). Resolves once it has caught up or found that it doesn't.
export async function catchUpTick(o: { now?: Date; drive?: Drive; paused?: boolean; run?: () => Promise<CaughtUpLinks> } = {}): Promise<void> {
  const now = o.now ?? new Date(), d = o.drive ?? drive(), at = d.catchUpAt ?? "03:30";
  const first = !seen;
  seen = true;
  if (!d.catchUp) { watch = null; return; }
  if (watch?.at !== at) watch = { at, since: first ? 0 : now.getTime() };
  const slot = lastTime(now, at);
  if (slot <= Math.max(watch.since, Date.parse(kept()?.at ?? "") || 0) || now.getTime() - slot >= CATCH_UP_WITHIN) return;
  if (o.paused ?? isPaused()) return;
  watch.since = now.getTime(); // once, whatever becomes of it
  const done = await (o.run ?? (() => catchUpNow("night", undefined, catchUpLinks, now)))();
  // Said in the conversation only when there's something to know: a folder moved, or one couldn't be read.
  if (done.folders.some((f) => f.moved || !f.ok)) emit({ type: "notice", who: "Linked folders", emoji: "🌙", depth: 0, text: `Nightly catch-up: ${catchUpLine(done.folders)}` });
}
export function resetCatchUpForTests() { watch = null; seen = false; turn = Promise.resolve(); all = null; waiting = 0; }

// ---------- What the Settings row says ----------
const isFolder = (f: any): f is LinkCaughtUp => !!f && typeof f.link === "string" && typeof f.ok === "boolean" && typeof f.moved === "number" && Array.isArray(f.said) && f.said.every((s: unknown) => typeof s === "string");
function kept(): CaughtUpLinks | null {
  const r = readJsonOr(RECORD, null) as { at?: unknown; by?: unknown; folders?: unknown } | null;
  if (typeof r?.at !== "string" || !Number.isFinite(Date.parse(r.at)) || !Array.isArray(r.folders)) return null;
  return { at: r.at, by: r.by === "night" ? "night" : "you", folders: r.folders.filter(isFolder).map((f) => ({ link: f.link, ok: f.ok, branch: typeof f.branch === "string" ? f.branch : "", moved: f.moved, files: f.files === true, ...(f.left === true ? { left: true } : {}), said: f.said })) };
}
// (The record is for the row, and for not catching up twice in a day: one that can't be written holds nothing up.)
function keep(r: CaughtUpLinks) {
  try { mkdirSync(NIGHT_DIR, { recursive: true }); writeJsonAtomic(RECORD, r); } catch (e) { failed("the catch-up's record", e); }
}

// ---------- What each folder's panel says ----------
// path: where the link pointed when it was caught up.
type KeptFolder = LinkLastCaughtUp & { path: string };
const isUncompared = (u: unknown): u is NonNullable<LinkLastCaughtUp["uncompared"]> => u === "remote" || u === "detached" || u === "upstream" || u === "own"; // (a record kept before this was has none)
const isKept = (f: any): f is KeptFolder => isFolder({ ...f, link: "" }) && typeof f.path === "string" && typeof f.at === "string" && Number.isFinite(Date.parse(f.at));
const eachKept = (): Record<string, unknown> => {
  const r = readJsonOr(EACH, null);
  return r && typeof r === "object" && !Array.isArray(r) ? r as Record<string, unknown> : {};
};
function keepEach(done: CaughtUpLinks) {
  if (!done.folders.length) return;
  try {
    const paths = new Map(loadLinks().map((l) => [l.name, l.path]));
    const now: Record<string, KeptFolder> = {};
    for (const [name, f] of Object.entries(eachKept())) if (isKept(f) && paths.get(name) === f.path) now[name] = f;
    for (const f of done.folders) {
      const path = paths.get(f.link);
      if (path !== undefined) now[f.link] = { at: done.at, by: done.by, path, ok: f.ok, branch: f.branch, moved: f.moved, left: f.left === true, said: f.said, ...(f.uncompared ? { uncompared: f.uncompared } : {}) };
    }
    mkdirSync(NIGHT_DIR, { recursive: true });
    writeJsonAtomic(EACH, now);
  } catch (e) { failed("the folders' catch-up record", e); }
}
// Read once for a list of links: each one's last catch-up, undefined for one that has had none as it's linked now.
export function lastCaughtUp(): (link: { name: string; path: string }) => LinkLastCaughtUp | undefined {
  const each = eachKept();
  return (link) => {
    const f = each[link.name];
    if (!isKept(f) || f.path !== link.path) return undefined;
    return { at: f.at, by: f.by === "night" ? "night" : "you", ok: f.ok, branch: typeof f.branch === "string" ? f.branch : "", moved: f.moved, left: f.left === true, said: f.said, ...(isUncompared(f.uncompared) ? { uncompared: f.uncompared } : {}) };
  };
}

// The last catch-up of every folder: when, who asked, what it came to in a line, and each folder's lines.
export function catchUpPage(): { catchUp?: { at: string; by: CaughtUpLinks["by"]; line: string; folders: { link: string; ok: boolean; said: string[] }[] } } {
  const r = kept();
  return r ? { catchUp: { at: r.at, by: r.by, line: catchUpLine(r.folders), folders: r.folders.map((f) => ({ link: f.link, ok: f.ok, said: f.said })) } } : {};
}
