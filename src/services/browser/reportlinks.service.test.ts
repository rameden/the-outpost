// Upload links by themselves: what one lets through, once, and for how long.
import { test } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { claimReportLink, forgetReportLinksForTests, LINK_HOURS, makeReportLink, REPORT_INBOX, reportLinks, revokeReportLink } from "./reportlinks.service.ts";
import { MAX_REPORT_ARCHIVE } from "./reportimport.service.ts";

const req = (token?: string, length = 1000) => ({ headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-length": String(length) } }) as unknown as http.IncomingMessage;
const tokenOf = (link: string) => link.split("#")[1];
const status = (fn: () => unknown) => { try { fn(); return 200; } catch (e: any) { return e.status as number; } };
const T0 = Date.parse("2026-12-02T12:00:00.000Z");

test("a link is the outpost's inbox at the address given, with a token after the #, and is listed without it", () => {
  forgetReportLinksForTests();
  const made = makeReportLink("  the save bug  ", "https://mae.example.com/some/page?x=1", T0);
  assert.match(made.link, /^https:\/\/mae\.example\.com\/api\/report-inbox#[A-Za-z0-9_-]{32}$/);
  assert.equal(made.hours, LINK_HOURS);
  assert.deepEqual(made.links.map((l) => [l.name, l.made, l.expires]), [["the save bug", "2026-12-02T12:00:00.000Z", "2026-12-03T12:00:00.000Z"]]);
  assert.ok(!JSON.stringify(reportLinks(T0)).includes(tokenOf(made.link)), "the list never holds the token");
  for (const bad of ["", "mae.example.com", "ftp://mae.example.com", "https://user:pw@mae.example.com", "javascript:alert(1)"]) assert.equal(status(() => makeReportLink("x", bad, T0)), 400, bad);
  assert.equal(REPORT_INBOX, "/api/report-inbox");
});

test("with no link waiting the route answers as the key's gate does; with one, only its token gets through, once", () => {
  forgetReportLinksForTests();
  assert.throws(() => claimReportLink(req("a".repeat(32)), T0), (e: any) => e.status === 401 && e.message === "Missing or wrong camp token");
  const a = tokenOf(makeReportLink("first", "https://mae.example.com", T0).link), b = tokenOf(makeReportLink("second", "https://mae.example.com", T0).link);
  assert.throws(() => claimReportLink(req(), T0), (e: any) => e.status === 401 && /isn't waiting for a report/.test(e.message), "no token");
  assert.equal(status(() => claimReportLink(req("a".repeat(32)), T0)), 401, "a wrong one");
  assert.equal(status(() => claimReportLink(req(`${a}x`), T0)), 401);
  assert.equal(claimReportLink(req(a), T0).name, "first");
  assert.equal(status(() => claimReportLink(req(a), T0)), 401, "used");
  assert.deepEqual(reportLinks(T0).map((l) => l.name), ["second"]);
  assert.equal(claimReportLink(req(b), T0).name, "second");
  assert.throws(() => claimReportLink(req(b), T0), (e: any) => e.message === "Missing or wrong camp token", "and with none left it's shut again");
});

test("a link runs out after a day, can be taken back, and there are only so many at once", () => {
  forgetReportLinksForTests();
  const day = LINK_HOURS * 3_600_000;
  const old = tokenOf(makeReportLink("old", "https://mae.example.com", T0).link);
  const made = makeReportLink("newer", "https://mae.example.com", T0 + day - 1000);
  assert.equal(status(() => claimReportLink(req(old), T0 + day)), 401, "expired");
  assert.deepEqual(reportLinks(T0 + day).map((l) => l.name), ["newer"]);
  assert.deepEqual(revokeReportLink(made.links.find((l) => l.name === "newer")!.id, T0 + day), []);
  assert.throws(() => claimReportLink(req(tokenOf(made.link)), T0 + day), (e: any) => e.message === "Missing or wrong camp token", "taken back");
  for (let i = 0; i < 10; i++) makeReportLink(`n${i}`, "https://mae.example.com", T0);
  assert.equal(status(() => makeReportLink("one too many", "https://mae.example.com", T0)), 409);
});

test("an upload that says it's too big is turned away with its link still good, and knocking is limited", () => {
  forgetReportLinksForTests();
  const t = tokenOf(makeReportLink("big", "https://mae.example.com", T0).link);
  assert.equal(status(() => claimReportLink(req(t, MAX_REPORT_ARCHIVE + 1), T0)), 413);
  assert.equal(reportLinks(T0).length, 1);
  for (let i = 0; i < 8; i++) assert.equal(status(() => claimReportLink(req("b".repeat(32)), T0 + i)), 401);
  assert.equal(status(() => claimReportLink(req("b".repeat(32)), T0 + 10)), 401, "the tenth knock in a minute");
  assert.equal(status(() => claimReportLink(req(t), T0 + 20)), 429, "the eleventh is refused, right token or not");
  assert.equal(reportLinks(T0).length, 1, "and the link isn't used up by it");
  assert.equal(claimReportLink(req(t), T0 + 61_000).name, "big", "a minute on, it gets through");
});
