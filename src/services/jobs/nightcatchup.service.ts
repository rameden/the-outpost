// The nightly catch-up: once a day, at the time you set, the linked folders that are git
// repositories are brought up to what their remotes have (projects/linkcatchup.service.ts: a fetch,
// then fast-forwards only). Off unless you turn it on (Settings → Automatic work). The same catch-up
// is there to ask for by hand, from that row and from a linked folder's branch picker.
//
// It waits for nothing: a folder a run is working in, or one with edits that aren't committed, is
// left as it is that night and said so. Not while everything is paused, which is tried again each
// minute for CATCH_UP_WITHIN and then left for the next day. An outpost that was down at the time
// does it as it comes up, if that's within the same while.
//
// camp/night/catch-up.json is the last catch-up of every folder, by hand or by the clock: what the
// Settings row says, and what tells a day's catch-up it has been done. One of a single folder is
// answered to whoever asked and not kept.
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

const RECORD = posix.join(NIGHT_DIR, "catch-up.json");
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
  return { at: r.at, by: r.by === "night" ? "night" : "you", folders: r.folders.filter(isFolder).map((f) => ({ link: f.link, ok: f.ok, branch: typeof f.branch === "string" ? f.branch : "", moved: f.moved, files: f.files === true, said: f.said })) };
}
// (The record is for the row, and for not catching up twice in a day: one that can't be written holds nothing up.)
function keep(r: CaughtUpLinks) {
  try { mkdirSync(NIGHT_DIR, { recursive: true }); writeJsonAtomic(RECORD, r); } catch (e) { failed("the catch-up's record", e); }
}
// The last catch-up of every folder: when, who asked, what it came to in a line, and each folder's lines.
export function catchUpPage(): { catchUp?: { at: string; by: CaughtUpLinks["by"]; line: string; folders: { link: string; ok: boolean; said: string[] }[] } } {
  const r = kept();
  return r ? { catchUp: { at: r.at, by: r.by, line: catchUpLine(r.folders), folders: r.folders.map((f) => ({ link: f.link, ok: f.ok, said: f.said })) } } : {};
}
