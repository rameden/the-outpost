// The one route answered without the key: POST /api/report-inbox, which an upload link opens for
// one report (src/routes/inbox.routes.ts, services/browser/reportlinks.service.ts). Against a real
// server: what gets through, what doesn't, and that it hands nothing back.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../helpers/sandbox.ts";
import { fakeJpeg } from "../helpers/jpeg.ts";
import { GATE, startRouteServer } from "../helpers/route-server.ts";
import type { BugReport } from "../../src/shared/bugreport.ts";
import { packReport } from "../../src/shared/reportpack.ts";

const camp = enterSandbox("report-inbox");
const s = await startRouteServer(camp);
const INBOX = "/api/report-inbox";

const at = "https://app.example.com/orders";
const report: BugReport = {
  version: 1, id: "br-theirs000", title: "Save does nothing", created: "2026-12-01T10:00:00.000Z", duration: 3000,
  start: { url: at, title: "Orders" }, end: { url: at, title: "Orders" }, viewport: { width: 1280, height: 800, scale: 1 }, scheme: "auto", userAgent: "Chrome",
  steps: [{ n: 1, at: 0, url: at, kind: "navigate", to: at, how: "start", shot: "1.jpg" }], console: [], network: [],
};
const archive = Buffer.from(packReport(report, [["1.jpg", fakeJpeg()]]));
const upload = async (token: string | null, body: Buffer | string = archive, init: { method?: string; headers?: Record<string, string> } = {}) => {
  const r = await fetch(`${s.at}${INBOX}`, { method: init.method ?? "POST", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/zip", ...init.headers }, ...((init.method ?? "POST") === "POST" ? { body: body as BodyInit } : {}) });
  return { status: r.status, json: await r.json().catch(() => null) as any };
};
const link = async (name: string) => { const r = await s.post("/api/browser/report/link", { name, origin: "https://mae.example.com" }); assert.equal(r.status, 200, r.text); return String(r.json.link).split("#")[1]; };
const reports = async () => (await s.get("/api/browser/reports")).json.reports as { title: string; from?: string }[];

test("until a link is made the inbox is shut: it answers as any address does without the key", async () => {
  for (const token of [null, "a".repeat(32)]) assert.deepEqual(await upload(token), { status: 401, json: GATE });
  // The camp's own key isn't what opens it either.
  assert.deepEqual(await upload(null, archive, { headers: { "x-camp-token": s.token } }), { status: 401, json: GATE });
  assert.deepEqual(await reports(), []);
});

test("a link lets one report in, once: no token, a wrong one, another method and a used one are turned away", async () => {
  const first = await link("the save bug"), spare = await link("spare");
  const none = await upload(null);
  assert.equal(none.status, 401);
  assert.match(none.json.error, /isn't waiting for a report/);
  assert.equal((await upload("b".repeat(32))).status, 401, "a wrong token");
  assert.equal((await upload(null, archive, { headers: { "x-camp-token": first } })).status, 401, "the token isn't a key");
  // Only a POST: a GET or a PUT of the same address, token and all, is not this route.
  for (const method of ["GET", "PUT", "DELETE"]) assert.deepEqual(await upload(first, archive, { method }), { status: 401, json: GATE }, method);
  assert.equal((await s.send("GET", `${INBOX}?t=${first}`, { key: null })).status, 401);
  assert.deepEqual(await reports(), [], "and none of that kept anything");

  const got = await upload(first);
  assert.deepEqual(got, { status: 200, json: { ok: true } }, "it says it arrived, and nothing else");
  const kept = await reports();
  assert.deepEqual(kept.map((r) => [r.title, r.from]), [["Save does nothing", "link"]]);
  const full = (await s.get(`/api/browser/report?id=${(kept[0] as any).id}`)).json.report as BugReport;
  assert.deepEqual([full.from?.via, full.from?.name, full.id === "br-theirs000"], ["link", "the save bug", false]);

  const again = await upload(first);
  assert.equal(again.status, 401, "used");
  assert.equal((await reports()).length, 1);
  assert.deepEqual((await s.get("/api/browser/report/links")).json.links.map((l: any) => l.name), ["spare"]);

  // The token reads nothing: not the reports, not a report, not anything behind the key.
  for (const path of ["/api/browser/reports", "/api/browser/report/links", "/api/state", INBOX]) {
    const r = await fetch(`${s.at}${path}`, { headers: { authorization: `Bearer ${spare}`, "x-camp-token": spare } });
    assert.equal(r.status, 401, path);
  }
  // Taken back, a link is as if it had never been.
  const links = (await s.get("/api/browser/report/links")).json.links;
  await s.post("/api/browser/report/link/revoke", { id: links[0].id });
  assert.deepEqual(await upload(spare), { status: 401, json: GATE });
});

test("an upload that's too big is refused, and one that isn't a report uses the link up and keeps nothing", async () => {
  const big = await link("big");
  // (Said with node's own http, which sends the header as given: the answer comes before any body is sent.)
  const said = await new Promise<number>((ok, no) => {
    const u = new URL(s.at);
    const q = http.request({ host: u.hostname, port: u.port, path: INBOX, method: "POST", headers: { authorization: `Bearer ${big}`, "content-type": "application/zip", "content-length": String(40 * 1024 * 1024) } }, (res) => { ok(res.statusCode ?? 0); res.resume(); q.destroy(); });
    q.on("error", no);
    q.flushHeaders();
  });
  assert.equal(said, 413, "by what it says its size is, before anything is read");
  assert.deepEqual((await s.get("/api/browser/report/links")).json.links.map((l: any) => l.name), ["big"], "and its link is still good");
  // Sent without saying its size (in pieces), it's still stopped at the limit.
  const pieces = new ReadableStream({ start(c) { for (let i = 0; i < 34; i++) c.enqueue(new Uint8Array(1024 * 1024)); c.close(); } });
  const r = await fetch(`${s.at}${INBOX}`, { method: "POST", headers: { authorization: `Bearer ${big}`, "content-type": "application/zip" }, body: pieces, duplex: "half" } as RequestInit).then((x) => x.status, () => 413);
  assert.equal(r, 413);
  assert.equal((await upload(big)).status, 401, "that upload was the link's one");

  const junk = await link("junk");
  const bad = await upload(junk, "this is not a zip");
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /isn't a bug report's file/);
  assert.equal((await reports()).length, 1, "nothing new was kept");
});

test("making, listing and taking back links needs the key", async () => {
  for (const [method, path] of [["POST", "/api/browser/report/link"], ["GET", "/api/browser/report/links"], ["POST", "/api/browser/report/link/revoke"], ["POST", "/api/browser/report/import"]]) {
    const got = await s.send(method, path, { key: null, ...(method === "POST" ? { body: "{}" } : {}) });
    assert.deepEqual([got.status, got.json], [401, GATE], path);
  }
  const imported = await s.post("/api/browser/report/import", { name: "from-a-teammate.zip", data: archive.toString("base64") });
  assert.equal(imported.status, 200, imported.text);
  assert.deepEqual([imported.json.report.title, imported.json.report.from], ["Save does nothing", "file"]);
  assert.equal((await s.post("/api/browser/report/import", { name: "x.zip", data: Buffer.from("nope").toString("base64") })).status, 400);
});
