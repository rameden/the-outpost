// Upload links: how a bug report gets in from someone who has no key to this outpost. You make
// one in the Browser panel ("Ask for a bug report") and send it to them; they paste it into the
// recorder extension, which posts the report's archive to POST /api/report-inbox with the link's
// token. That route is the one thing here answered without the key, so what lets a request
// through it is kept as narrow as it can be, and all of it is here (claimReportLink, which the
// route table names as the route's rule):
//
//   - with no link waiting, the route answers exactly as the gate does for an address that
//     doesn't exist: there's nothing to find;
//   - the token is 24 random bytes, kept here only as its hash, good for one upload and for a day,
//     and it opens nothing else: no route reads anything by it;
//   - every knock while links are waiting counts against a limit, right token or not;
//   - an upload that says it's bigger than a report may be is turned away before its link is used.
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
// What the gate answers a request with no key (routes/router.ts), word for word.
const GATE = "Missing or wrong camp token";

type Waiting = ReportLink & { until: number };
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
  waiting.set(hashOf(token), { id: randomBytes(6).toString("hex"), name: flatTrim(redact(String(name ?? "")), 80), made: new Date(now).toISOString(), expires: new Date(now + LINK_HOURS * 3_600_000).toISOString(), until: now + LINK_HOURS * 3_600_000 });
  // (The token rides after the #, which a browser never sends anywhere if the link is opened.)
  return { link: `${at.origin}${REPORT_INBOX}#${token}`, hours: LINK_HOURS, links: reportLinks(now) };
}

export function revokeReportLink(id: unknown, now = Date.now()): ReportLink[] {
  for (const [h, l] of waiting) if (l.id === id) waiting.delete(h);
  return reportLinks(now);
}

// The rule of the one route a link opens: answers the link the request holds, used up, or refuses.
export function claimReportLink(req: http.IncomingMessage, now = Date.now()): ReportLink {
  tidy(now);
  if (!waiting.size) throw refuse(401, GATE);
  knocks = knocks.filter((t) => now - t < PER_MS);
  if (knocks.length >= KNOCKS) throw refuse(429, "Too many uploads at once: try again in a minute.");
  knocks.push(now);
  const m = /^Bearer ([A-Za-z0-9_-]{20,64})$/.exec(String(req.headers.authorization ?? ""));
  const hash = m ? hashOf(m[1]) : "";
  const link = waiting.get(hash);
  if (!link) throw refuse(401, "That upload link isn't waiting for a report: it was used, it ran out, or it was taken back. Ask for a new one.");
  if (Number(req.headers["content-length"] ?? 0) > MAX_REPORT_ARCHIVE) throw refuse(413, `That report is over ${MAX_REPORT_ARCHIVE / 1024 / 1024} MB, which is more than one may be.`);
  waiting.delete(hash);
  return shown(link);
}

export function forgetReportLinksForTests(): void { waiting.clear(); knocks = []; }
