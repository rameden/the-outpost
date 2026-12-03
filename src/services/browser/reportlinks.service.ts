// Upload links: how a bug report gets in from someone who has no key to this outpost. You make
// one in the Browser panel ("Ask for a bug report") and send it to them; they paste it into the
// recorder extension, which posts the report's archive to POST /api/report-inbox with the link's
// token. That route is the one thing here answered without the key, so what lets a request
// through it is kept as narrow as it can be, and all of it is here (claimReportLink, which the
// route table names as the route's rule):
//
//   - with no link waiting, the route answers exactly as the gate does for an address that
//     doesn't exist: there's nothing to find;
//   - the token is 24 random bytes, kept here only as its hash, good for one report and for a day,
//     and it opens nothing else: no route reads anything by it;
//   - a link is used up when its report has been taken in, not when the upload starts: a dropped
//     connection, a report that can't be read or a store that's full leaves it good for another
//     try (MAX_TRIES of them). While one upload is under way it lets no other in, so two can't
//     both pass on one link;
//   - a knock with no waiting link's token counts against a limit, from everyone together; one
//     with a link's token never does, so junk can't shut the real upload out;
//   - an upload that says it's bigger than a report may be is turned away before it's read.
//
// Links are kept in memory only: restarting the outpost takes back every one that's waiting.

import { createHash, randomBytes } from "node:crypto";
import type http from "node:http";
import type { ReportLink } from "../../shared/bugreport.js";
import { refuse } from "../../utils/http.js";
import { redact } from "../../utils/redact.js";
import { flatTrim } from "../../utils/text.js";
import { MAX_REPORT_ARCHIVE } from "./reportimport.service.js";

export const REPORT_INBOX = "/api/report-inbox";
export const LINK_HOURS = 24;
const MAX_WAITING = 10;
const KNOCKS = 10, PER_MS = 60_000; // from everyone together: through the relay every sender looks the same
export const MAX_TRIES = 5; // uploads on one link that came to nothing, before it's taken back
const BUSY_MS = 10 * 60_000; // an upload that never ended stops holding its link after this

type Waiting = ReportLink & { until: number; busy?: number; claim?: number; tries: number };
const waiting = new Map<string, Waiting>(); // the token's hash → the link
let knocks: number[] = [];

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const tidy = (now: number) => { for (const [h, l] of waiting) if (l.until <= now) waiting.delete(h); };
const shown = ({ id, name, made, expires }: Waiting): ReportLink => ({ id, name, made, expires });

// The links still waiting for their report, oldest first.
export function reportLinks(now = Date.now()): ReportLink[] {
  tidy(now);
  return [...waiting.values()].map(shown);
}

// A new link, for the address the other person reaches this outpost at (your relay's). name: what
// you call it, so a report that arrives says which asking it answers.
export function makeReportLink(name: unknown, origin: unknown, now = Date.now()): { link: string; hours: number; links: ReportLink[] } {
  tidy(now);
  if (waiting.size >= MAX_WAITING) throw refuse(409, `${MAX_WAITING} links are already waiting for a report: take one back first.`);
  let at: URL;
  try { at = new URL(String(origin ?? "").trim()); } catch { throw refuse(400, "Give the address your teammate reaches this outpost at, like https://mae.example.com."); }
  if (!/^https?:$/.test(at.protocol) || at.username || at.password) throw refuse(400, "That address should start with https:// (or http://) and hold no sign-in.");
  const token = randomBytes(24).toString("base64url");
  waiting.set(hashOf(token), { id: randomBytes(6).toString("hex"), name: flatTrim(redact(String(name ?? "")), 80), made: new Date(now).toISOString(), expires: new Date(now + LINK_HOURS * 3_600_000).toISOString(), until: now + LINK_HOURS * 3_600_000, tries: 0 });
  // (The token rides after the #, which a browser never sends anywhere if the link is opened.)
  return { link: `${at.origin}${REPORT_INBOX}#${token}`, hours: LINK_HOURS, links: reportLinks(now) };
}

export function revokeReportLink(id: unknown, now = Date.now()): ReportLink[] {
  for (const [h, l] of waiting) if (l.id === id) waiting.delete(h);
  return reportLinks(now);
}

// The rule of the one route a link opens: answers the link the request holds, held for this
// upload, or refuses. Whoever is let in says how it ended (settleReportLink): the link is used up
// only by a report that was taken in. Null with no link waiting: the route is shut, and the router
// answers as it does for no key.
export type ClaimedLink = ReportLink & { claim: number };
export function claimReportLink(req: http.IncomingMessage, now = Date.now()): ClaimedLink | null {
  tidy(now);
  if (!waiting.size) return null;
  const m = /^Bearer ([A-Za-z0-9_-]{20,64})$/.exec(String(req.headers.authorization ?? ""));
  const link = m ? waiting.get(hashOf(m[1])) : undefined;
  if (!link) {
    // Only a knock that names no waiting link is counted: the real upload is never behind these.
    knocks = knocks.filter((t) => now - t < PER_MS);
    if (knocks.length >= KNOCKS) throw refuse(429, "Too many uploads at once: try again in a minute.");
    knocks.push(now);
    throw refuse(401, "That upload link isn't waiting for a report: it was used, it ran out, or it was taken back. Ask for a new one.");
  }
  if (Number(req.headers["content-length"] ?? 0) > MAX_REPORT_ARCHIVE) throw refuse(413, `That report is over ${MAX_REPORT_ARCHIVE / 1024 / 1024} MB, which is more than one may be.`);
  if (link.busy !== undefined && now - link.busy < BUSY_MS) throw refuse(409, "A report is already being sent in through that link: wait for it to finish.");
  link.busy = now;
  link.claim = ++claims;
  return { ...shown(link), claim: link.claim };
}
let claims = 0;

// How an upload a link let in ended. Taken in: the link is used up. Anything else (the connection
// dropped, the report couldn't be read, there was no room): it waits for another try, a few times.
// claim: which hold of the link this upload had (what claimReportLink answered). One that fails
// long after its hold ran out, with another upload by then under way, doesn't let go of that one's.
// Does this upload still have the link? Asked once its report has arrived whole and before it's
// taken in: an upload that outlasted its hold has lost the link to the next one, or the link has
// been used, and its report isn't taken in as well (a link is good for one).
export function holdsReportLink(id: string, claim: number): boolean {
  for (const l of waiting.values()) if (l.id === id) return l.claim === claim;
  return false;
}

export function settleReportLink(id: string, takenIn: boolean, claim: number): void {
  for (const [h, l] of waiting) {
    if (l.id !== id) continue;
    if (l.claim !== claim) continue;
    if (takenIn) waiting.delete(h);
    else if (++l.tries >= MAX_TRIES) waiting.delete(h);
    else { delete l.busy; delete l.claim; }
  }
}

export function forgetReportLinksForTests(): void { waiting.clear(); knocks = []; }
