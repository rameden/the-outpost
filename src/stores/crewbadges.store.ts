// The crew's badges, as earned: camp/crew-badges.json.
//
// What's counted (services/crew/badgecount.service.ts) is worked out from the quest log each time.
// What's earned is written down here once and never taken back, so a change to what a badge takes,
// or a record that was cut back, costs nobody a badge they had.
//
// It's filed by handle, as a crew member's memory and history are. A member you removed keeps their
// entry, and adding them back with the same handle picks it up. One thing moves an entry aside
// (`past`): the camp's own crew growing into a handle that someone you added had, since the camp's
// own member takes the handle and none of what the other earned.
//
// It holds handles, badge ids, dates and run ids: nothing of what was asked or answered.

import { campFile } from "../config/paths.js";
import { readJsonOr, writeJsonAtomic } from "../utils/atomic.js";

export const CREW_BADGES_PATH = campFile("crew-badges.json");

// seen: you've had it in front of you (or it was already earned when badges were first counted).
export type KeptBadge = { badge: string; step: number; at: string; run?: string; seen?: true };
// custom: earned by a crew member you added. since: lines of the log that ended before this aren't
// theirs (they were someone's who had the handle before).
export type KeptMember = { custom?: true; since?: string; earned: KeptBadge[] };
export type PastMember = KeptMember & { id: string; until: string };
export type BadgeLedger = { members: Record<string, KeptMember>; past: PastMember[] };

const HANDLE = /^[a-z][a-z0-9]{1,19}$/;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const isTime = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));

function badgeFrom(v: unknown): KeptBadge | null {
  const o = obj(v);
  if (typeof o.badge !== "string" || !/^[a-z][a-z0-9]{0,29}$/.test(o.badge) || !Number.isInteger(o.step) || (o.step as number) < 1 || (o.step as number) > 9 || !isTime(o.at)) return null;
  return { badge: o.badge, step: o.step as number, at: o.at, ...(typeof o.run === "string" && o.run ? { run: o.run.slice(0, 200) } : {}), ...(o.seen === true ? { seen: true as const } : {}) };
}
function memberFrom(v: unknown): KeptMember {
  const o = obj(v);
  const earned = (Array.isArray(o.earned) ? o.earned : []).map(badgeFrom).filter((b): b is KeptBadge => b !== null);
  return { ...(o.custom === true ? { custom: true as const } : {}), ...(isTime(o.since) ? { since: o.since } : {}), earned };
}

// The badges as kept, each part read as it should be (a file written by hand still reads), or null
// when there's no file yet: badges have never been counted here.
export function readLedger(): BadgeLedger | null {
  const raw = readJsonOr(CREW_BADGES_PATH, null);
  if (raw === null || typeof raw !== "object") return null;
  const o = obj(raw);
  const members: Record<string, KeptMember> = {};
  for (const [id, m] of Object.entries(obj(o.members))) if (HANDLE.test(id)) members[id] = memberFrom(m);
  const past = (Array.isArray(o.past) ? o.past : []).flatMap((p): PastMember[] => {
    const r = obj(p);
    return typeof r.id === "string" && HANDLE.test(r.id) && isTime(r.until) ? [{ ...memberFrom(r), id: r.id, until: r.until }] : [];
  });
  return { members, past };
}

export function writeLedger(ledger: BadgeLedger) {
  writeJsonAtomic(CREW_BADGES_PATH, { version: 1, members: ledger.members, past: ledger.past });
}
