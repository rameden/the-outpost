// Upload links by themselves: what one lets through, once, and for how long.
import { test } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { holdsReportLink } from "./reportlinks.service.ts";
import { claimReportLink, forgetReportLinksForTests, LINK_HOURS, makeReportLink, MAX_TRIES, REPORT_INBOX, reportLinks, revokeReportLink, settleReportLink } from "./reportlinks.service.ts";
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
  assert.equal(claimReportLink(req("a".repeat(32)), T0), null, "shut: the router answers as it does for no key");
  const a = tokenOf(makeReportLink("first", "https://mae.example.com", T0).link), b = tokenOf(makeReportLink("second", "https://mae.example.com", T0).link);
  assert.throws(() => claimReportLink(req(), T0), (e: any) => e.status === 401 && /isn't waiting for a report/.test(e.message), "no token");
  assert.equal(status(() => claimReportLink(req("a".repeat(32)), T0)), 401, "a wrong one");
  assert.equal(status(() => claimReportLink(req(`${a}x`), T0)), 401);
  const first = claimReportLink(req(a), T0)!;
  assert.equal(first.name, "first");
  assert.equal(status(() => claimReportLink(req(a), T0)), 409, "while its upload is under way it lets no other in");
  settleReportLink(first.id, true, first.claim);
  assert.equal(status(() => claimReportLink(req(a), T0)), 401, "used");
  assert.deepEqual(reportLinks(T0).map((l) => l.name), ["second"]);
  const second = claimReportLink(req(b), T0)!;
  assert.equal(second.name, "second");
  settleReportLink(second.id, true, second.claim);
  assert.equal(claimReportLink(req(b), T0), null, "and with none left it's shut again");
});

test("an upload that comes to nothing leaves its link good for another try, a few times over", () => {
  forgetReportLinksForTests();
  const t = tokenOf(makeReportLink("flaky", "https://mae.example.com", T0).link);
  // The connection dropped, the report couldn't be read, the store was full: the link waits on.
  for (let i = 1; i < MAX_TRIES; i++) {
    const held = claimReportLink(req(t), T0 + i)!;
    assert.equal(held.name, "flaky", `try ${i}`);
    settleReportLink(held.id, false, held.claim);
    assert.deepEqual(reportLinks(T0).map((l) => l.name), ["flaky"]);
  }
  const last = claimReportLink(req(t), T0 + 100)!;
  settleReportLink(last.id, false, last.claim);
  assert.equal(claimReportLink(req(t), T0 + 200), null, `after ${MAX_TRIES} it's taken back`);

  // An upload that never ends doesn't hold its link for ever.
  const stuck = tokenOf(makeReportLink("stuck", "https://mae.example.com", T0).link);
  const slow = claimReportLink(req(stuck), T0)!;
  assert.equal(status(() => claimReportLink(req(stuck), T0 + 60_000)), 409);
  const next = claimReportLink(req(stuck), T0 + 11 * 60_000)!;
  assert.equal(next.name, "stuck");
  assert.deepEqual([holdsReportLink(slow.id, slow.claim), holdsReportLink(next.id, next.claim)], [false, true], "the link is the second upload's now: the first one's report, arriving at last, isn't taken in");
  // …and if it said it was taken in all the same, that wouldn't use the link up under the upload that has it.
  settleReportLink(slow.id, true, slow.claim);
  assert.deepEqual(reportLinks(T0).map((l) => l.name), ["stuck"]);
  assert.equal(holdsReportLink(next.id, next.claim), true);
  // The one that never ended fails at last, with the next one under way: it lets go of nothing but its own hold, which is long gone.
  settleReportLink(slow.id, false, slow.claim);
  assert.equal(status(() => claimReportLink(req(stuck), T0 + 11 * 60_000 + 1)), 409, "the upload under way still holds the link");
  settleReportLink(next.id, false, next.claim);
  assert.equal(claimReportLink(req(stuck), T0 + 11 * 60_000 + 2)?.name, "stuck", "and its own failing lets it go");
});

test("a link runs out after a day, can be taken back, and there are only so many at once", () => {
  forgetReportLinksForTests();
  const day = LINK_HOURS * 3_600_000;
  const old = tokenOf(makeReportLink("old", "https://mae.example.com", T0).link);
  const made = makeReportLink("newer", "https://mae.example.com", T0 + day - 1000);
  assert.equal(status(() => claimReportLink(req(old), T0 + day)), 401, "expired");
  assert.deepEqual(reportLinks(T0 + day).map((l) => l.name), ["newer"]);
  assert.deepEqual(revokeReportLink(made.links.find((l) => l.name === "newer")!.id, T0 + day), []);
  assert.equal(claimReportLink(req(tokenOf(made.link)), T0 + day), null, "taken back");
  for (let i = 0; i < 10; i++) makeReportLink(`n${i}`, "https://mae.example.com", T0);
  assert.equal(status(() => makeReportLink("one too many", "https://mae.example.com", T0)), 409);
});

test("an upload that says it's too big is turned away with its link still good, and knocking is limited", () => {
  forgetReportLinksForTests();
  const t = tokenOf(makeReportLink("big", "https://mae.example.com", T0).link);
  assert.equal(status(() => claimReportLink(req(t, MAX_REPORT_ARCHIVE + 1), T0)), 413);
  assert.equal(reportLinks(T0).length, 1);
  for (let i = 0; i < 10; i++) assert.equal(status(() => claimReportLink(req(i % 2 ? "b".repeat(32) : undefined), T0 + i)), 401);
  assert.equal(status(() => claimReportLink(req("b".repeat(32)), T0 + 20)), 429, "the eleventh knock in a minute with no link's token is refused");
  assert.equal(status(() => claimReportLink(req(), T0 + 21)), 429);
  assert.equal(claimReportLink(req(t), T0 + 30)?.name, "big", "junk knocks don't shut the real upload out: its token gets through all the same");
  assert.equal(status(() => claimReportLink(req("b".repeat(32)), T0 + 61_000)), 401, "and a minute on, a wrong one is just wrong again");
});

test("one link takes in one report: an upload that has lost the link, or whose link was used meanwhile, doesn't hold it", () => {
  forgetReportLinksForTests();
  const t = tokenOf(makeReportLink("once", "https://mae.example.com", T0).link);
  const first = claimReportLink(req(t), T0)!;
  const second = claimReportLink(req(t), T0 + 11 * 60_000)!; // (the first has been sending for eleven minutes)
  assert.deepEqual([holdsReportLink(first.id, first.claim), holdsReportLink(second.id, second.claim)], [false, true]);
  settleReportLink(second.id, true, second.claim);
  assert.deepEqual([holdsReportLink(first.id, first.claim), holdsReportLink(second.id, second.claim), reportLinks(T0).length], [false, false, 0], "used: neither has it");
  assert.equal(holdsReportLink("no-such-link", 1), false);
});
