// The key's gate, route by route: every route on the list (tests/fixtures/routes.json) that isn't
// public answers 401 to a request with no key, a wrong key, or the key in the address where it
// isn't taken there, before its handler sees anything. The public ones answer for themselves.
// Safe to send to every route: the gate comes before any handler, so nothing here does anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { GATE, startRouteServer } from "../helpers/route-server.ts";
import { FIXTURE, type Route } from "../../scripts/route-inventory.ts";

const routes = JSON.parse(readFileSync(FIXTURE, "utf8")) as Route[];
const camp = enterSandbox("route-auth");
const s = await startRouteServer(camp);

// A request for the route: a prefix gets something under it, a page address one of its own.
const pathOf = (r: Route) => (r.match === "prefix" ? `${r.path}${r.path.endsWith("/") ? "" : "/"}x` : r.match === "segment" ? `${r.path}/x` : r.path);
const methodOf = (r: Route) => (r.method === "ANY" ? "GET" : r.method);
const ask = (r: Route, key: string | null, query = "") => s.send(methodOf(r), `${pathOf(r)}${query}`, { key, ...(methodOf(r) === "POST" ? { body: "{}" } : {}) });

const wrongSameLength = () => s.token.replace(/./g, (c) => (c === "0" ? "1" : "0"));

test("every route behind the gate turns away no key and a wrong one", async () => {
  // No count here: two PRs that each add a route would bump it to the same number and both merge.
  // Which routes are public is pinned by name in route-inventory.test.ts; this only makes sure the
  // loop below has the gate's everyday routes to try, so it can't pass by trying nothing.
  const gated = routes.filter((r) => !r.public);
  for (const known of ["GET /api/state", "POST /api/send"]) assert.ok(gated.some((r) => `${r.method} ${r.path}` === known), `${known} is behind the gate`);
  for (const r of gated) {
    for (const key of [null, "", "nope", wrongSameLength(), `${s.token}x`]) {
      const got = await ask(r, key);
      assert.equal(got.status, 401, `${r.method} ${pathOf(r)} with key ${JSON.stringify(key)}`);
      assert.deepEqual(got.json, GATE, `${r.method} ${pathOf(r)}`);
    }
  }
});

test("the key in the address opens only the GETs that take it there, and only when it's right", async () => {
  for (const r of routes.filter((x) => !x.public)) {
    const wrong = await ask(r, null, `?t=${wrongSameLength()}`);
    assert.equal(wrong.status, 401, `${r.method} ${pathOf(r)} with a wrong ?t=`);
    const right = await ask(r, null, `?t=${s.token}`);
    if (r.keyInAddress) assert.notEqual(right.status, 401, `${r.method} ${r.path} takes ?t=`);
    else assert.deepEqual([right.status, right.json], [401, GATE], `${r.method} ${pathOf(r)} doesn't take ?t=`);
  }
  // A POST to a path that takes it on a GET doesn't.
  const upload = await s.send("POST", `/api/upload?t=${s.token}`, { key: null, body: "{}" });
  assert.deepEqual([upload.status, upload.json], [401, GATE]);
});

test("a method a route doesn't answer is still turned away at the gate", async () => {
  for (const [method, path] of [["PUT", "/api/state"], ["DELETE", "/api/notes"], ["GET", "/api/send"], ["POST", "/api/state"], ["PATCH", "/api/nothing-here"]]) {
    const got = await s.send(method, path, { key: null, ...(method === "GET" ? {} : { body: "{}" }) });
    assert.deepEqual([got.status, got.json], [401, GATE], `${method} ${path}`);
  }
});

test("the public routes answer without a key, each for itself", async () => {
  const pub = routes.filter((r) => r.public); // which ones: pinned by name in route-inventory.test.ts
  for (const r of pub) {
    if (r.path === "/api/login") continue; // below: it has a 401 of its own
    for (const key of [null, "nope"]) {
      const got = await ask(r, key);
      assert.notEqual(got.status, 401, `${r.method} ${pathOf(r)} with key ${JSON.stringify(key)}`);
      assert.notDeepEqual(got.json, GATE);
    }
  }
  // The page at "/" and at each of its own addresses: the same page, or word that it isn't built.
  for (const path of ["/", ...pub.filter((r) => r.match === "segment").map((r) => `${r.path}/x`)]) {
    const got = await s.get(path, null);
    assert.ok([200, 503].includes(got.status), `${path}: ${got.status}`);
  }
  assert.equal((await s.get("/assets/nothing-like-this.js", null)).status, 404);
  // The Tour and the Films page: the repo's built pages, each under the one policy that lets a page
  // ask this outpost for a font, a picture and a film to frame, and ask nobody else for anything.
  // The Tour is dressed (the outpost's name, its pack) and links the Films page at /films; the
  // Films page links the Tour at /splash.
  const PAGE_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  const tour = await fetch(`${s.at}/splash`), tourPage = await tour.text();
  assert.deepEqual([tour.status, tour.headers.get("content-type"), tour.headers.get("content-security-policy")], [200, "text/html; charset=utf-8", PAGE_POLICY]);
  assert.match(tourPage, /<title>Outpost: [^<]+<\/title>[^]*<meta name="outpost" content="[^"]+">[^]*<script type="application\/json" id="outpost-pack">\{"id":"/);
  assert.match(tourPage, /href="\/films#one-ticket"[^]*href="\/films"/);
  assert.doesNotMatch(tourPage, /href="films\.html|<link\b[^>]*rel="stylesheet"/);
  const filmsPage = await fetch(`${s.at}/films`), filmsHtml = await filmsPage.text();
  assert.deepEqual([filmsPage.status, filmsPage.headers.get("content-type"), filmsPage.headers.get("content-security-policy")], [200, "text/html; charset=utf-8", PAGE_POLICY]);
  assert.match(filmsHtml, /<title>Outpost: the films<\/title>/);
  assert.match(filmsHtml, /href="\/splash"/);
  assert.doesNotMatch(filmsHtml, /href="index\.html"|id="outpost-pack"/);
  for (const name of filmsHtml.match(/href="films\/[a-z-]+\.html"/g)!) assert.equal((await fetch(`${s.at}/${name.slice(6, -1)}`)).status, 200, `${name}, which the Films page plays`);
  // The Tour's fonts and screenshots: by name, with their type, and nothing else under either address.
  // Neither is a page, so neither carries a policy.
  for (const [path, type] of [["/shots/plan-light.webp", "image/webp"], ["/shots/plan-dark.webp", "image/webp"], ["/fonts/outpost-sans-regular.woff2", "font/woff2"], ["/fonts/outpost-display-bold.woff2", "font/woff2"]]) {
    const got = await fetch(`${s.at}${path}`);
    assert.deepEqual([got.status, got.headers.get("content-type"), got.headers.get("x-content-type-options"), got.headers.get("cache-control")], [200, type, "nosniff", "public, max-age=86400"], path);
    // A font may be read from any origin (a film in the Tour's sandboxed frame has none of its own); a picture says nothing.
    assert.equal(got.headers.get("access-control-allow-origin"), path.startsWith("/fonts/") ? "*" : null, path);
    assert.deepEqual(Buffer.from(await got.arrayBuffer()), readFileSync(new URL(`../../${path.startsWith("/shots/") ? "docs/shots" : "ui/src/styles/fonts"}/${path.split("/")[2]}`, import.meta.url)), path);
  }
  // A film: a page, under the policy that lets it draw, load nothing but this outpost's fonts and be framed by this outpost only.
  for (const path of ["/films/whole-sky.html", "/films/whole-sky.html?embed", "/films/ground-to-sky.html"]) {
    const got = await fetch(`${s.at}${path}`);
    assert.deepEqual([got.status, got.headers.get("content-type"), got.headers.get("x-content-type-options"), got.headers.get("cache-control")], [200, "text/html; charset=utf-8", "nosniff", "public, max-age=86400"], path);
    assert.equal(got.headers.get("content-security-policy"), "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'", path);
    assert.equal(got.headers.get("access-control-allow-origin"), null, path);
    assert.deepEqual(Buffer.from(await got.arrayBuffer()), readFileSync(new URL(`../../docs/films/${path.split("/")[2].split("?")[0]}`, import.meta.url)), path);
  }
  for (const path of ["/films/..%2Findex.html", "/films/..%2F..%2Fcamp%2Fsettings.json", "/films/stars-to-mark-dark.gif", "/films/no-such-film.html", "/films/Whole-Sky.html", "/films/", "/films/whole-sky.html/x", "/films/deeper%2Fwhole-sky.html"]) {
    const got = await s.get(path, null);
    assert.equal(got.status, 404, path);
    assert.deepEqual(got.json, { error: "Not found" }, path);
  }
  assert.deepEqual((await s.get("/films/../index.html", null)).json, GATE);
  // (The Tour and the Films page are the pages allowed to frame one: their policy, above, says the outpost's own address and no other.)
  for (const path of ["/shots/..%2F..%2Fcamp%2Fsettings.json", "/fonts/..%2F..%2F..%2F..%2Foutpost.json", "/shots/deeper%2Fplan-light.webp", "/fonts/OFL.txt", "/fonts/outpost-sans-bold.woff2", "/shots/no-such-shot.webp", "/shots/", "/shots/plan-light.webp/x"]) {
    const got = await s.get(path, null);
    assert.equal(got.status, 404, path);
    assert.deepEqual(got.json, { error: "Not found" }, path);
  }
  // An address with dots a browser folds is another address by the time it's asked: the key's gate has it.
  for (const path of ["/shots/../index.html", "/shots/%2e%2e/camp/settings.json", "/fonts/../../outpost.json"]) assert.deepEqual((await s.get(path, null)).json, GATE, path);
  const parts = await s.get("/parts", null);
  assert.ok([200, 404].includes(parts.status), `/parts: ${parts.status}`);
  // Google's way back, with no sign-in of the camp's to finish: a page that says it wasn't linked.
  const back = await s.get("/oauth/google", null);
  assert.equal(back.status, 200);
  assert.match(back.type, /^text\/html/);
  assert.match(back.text, /wasn't linked/);
  // An MCP server's way back, the same: nothing to finish, so a page that says nobody was signed in.
  const mcp = await s.get("/oauth/mcp", null);
  assert.equal(mcp.status, 200);
  assert.match(mcp.type, /^text\/html/);
  assert.match(mcp.text, /Not signed in/);
});

test("signing in needs no key: a good code gets one, a used or wrong one its own 401", async () => {
  const link = await s.post("/api/login/link", {});
  assert.equal(link.status, 200);
  const code = String(link.json.link).match(/#k=([0-9a-f]+)/)?.[1];
  assert.ok(code, link.json.link);
  const first = await s.post("/api/login", { code }, null);
  assert.deepEqual([first.status, Object.keys(first.json)], [200, ["token"]]);
  assert.equal(first.json.token, s.token);
  const again = await s.post("/api/login", { code }, null);
  assert.equal(again.status, 401);
  assert.notDeepEqual(again.json, GATE, "the handler's own refusal, not the gate's");
  const none = await s.post("/api/login", {}, null);
  assert.equal(none.status, 401);
  assert.notDeepEqual(none.json, GATE);
});
