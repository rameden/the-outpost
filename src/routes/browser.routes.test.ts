// The browser's routes are for this machine only: asked through a relay or a tunnel, every one of
// them is refused before anything is done; asked from here, looking never starts Chrome. The
// browser's routes on a port of this test's own, with OUTPOST_CHROME pointing nowhere.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createServer } from "node:net";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("browser-routes");
const port = await new Promise<number>((ok) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});
process.env.CAMP_PORT = String(port);
process.env.OUTPOST_CHROME = "/nowhere/chrome"; // whatever happens, no Chrome is started by this test

const { listener } = await import("./router.ts");
const { browserRoutes } = await import("./browser.routes.ts");
const { TOKEN } = await import("../services/outposts/key.service.ts");

const server = http.createServer(listener(browserRoutes));
await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
after(() => { server.close(); server.closeAllConnections(); });

const RELAY = { "x-forwarded-for": "203.0.113.9" }; // what a proxy adds
async function ask(method: "GET" | "POST", path: string, body?: unknown, away = false): Promise<[number, any]> {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { "x-camp-token": TOKEN, ...(away ? RELAY : {}), ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  return [r.status, await r.json().catch(() => null)];
}

test("every browser route is refused from another machine", async () => {
  const gets = ["/api/browser", "/api/browser/stream", "/api/browser/thumb?tab=nope", "/api/browser/servers", "/api/browser/bookmarks", "/api/browser/elsewhere"];
  const posts = ["/api/browser/dialog", "/api/browser/bookmarks/add", "/api/browser/bookmarks/rename", "/api/browser/bookmarks/remove", "/api/browser/bookmarks/move", "/api/browser/open", "/api/browser/close", "/api/browser/front", "/api/browser/navigate", "/api/browser/history", "/api/browser/input", "/api/browser/resize", "/api/browser/screenshot", "/api/browser/emulate", "/api/browser/elsewhere", "/api/browser"];
  for (const path of gets) assert.equal((await ask("GET", path, undefined, true))[0], 403, `GET ${path}`);
  for (const path of posts) assert.equal((await ask("POST", path, { url: "https://example.com" }, true))[0], 403, `POST ${path}`);
});

test("from here, the state says what's missing, and nothing is started", async () => {
  const [status, state] = await ask("GET", "/api/browser");
  assert.equal(status, 200);
  assert.equal(state.available, false);
  assert.match(state.reason, /OUTPOST_CHROME/);
  assert.equal(state.running, false);
  assert.deepEqual(state.tabs, []);
  assert.deepEqual(state.driver, { kind: "you" });
  assert.deepEqual(state.bookmarks, []);
});

test("without Chrome, opening is a 503 with the reason; a tab that isn't there is a 404; text that isn't an address is a 400", async () => {
  const [status, body] = await ask("POST", "/api/browser/open", {});
  assert.equal(status, 503);
  assert.match(body.error, /OUTPOST_CHROME/);
  assert.deepEqual(await ask("POST", "/api/browser/front", { tab: "nope" }), [404, { error: "That tab has closed." }]);
  // Answering a dialog: on a tab that isn't there a 404, and an answer that is neither OK nor Cancel a 400.
  assert.deepEqual(await ask("POST", "/api/browser/dialog", { tab: "nope", accept: true }), [404, { error: "That tab has closed." }]);
  assert.deepEqual(await ask("POST", "/api/browser/dialog", { tab: "nope", accept: "yes" }), [400, { error: "accept is true (OK) or false (Cancel)." }]);
  assert.deepEqual(await ask("POST", "/api/browser/navigate", { tab: "nope", url: "javascript:alert(1)" }), [400, { error: "Not an address" }]);
  assert.deepEqual(await ask("POST", "/api/browser/open", { url: "file:///etc/passwd" }), [400, { error: "Not an address" }]);
  assert.equal((await ask("GET", "/api/browser/stream?tab=nope"))[0], 404);
  assert.deepEqual(await ask("POST", "/api/browser/screenshot", { tab: "nope", full: true }), [404, { error: "That tab has closed." }]);
});

test("a small picture of a tab that isn't there is a 404, with the key in the address as an <img> sends it, and starts nothing", async () => {
  assert.deepEqual(await ask("GET", "/api/browser/thumb?tab=nope"), [404, { error: "That tab has closed." }]);
  assert.deepEqual(await ask("GET", "/api/browser/thumb"), [404, { error: "That tab has closed." }]);
  const keyed = await fetch(`http://127.0.0.1:${port}/api/browser/thumb?tab=nope&t=${TOKEN}`);
  assert.equal(keyed.status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/browser/thumb?tab=nope`)).status, 401, "not without the key");
  assert.equal((await ask("GET", "/api/browser"))[1].running, false);
});

test("the dev servers are asked without starting Chrome; emulating a tab that isn't there is a 404, and a size there isn't a 400", async () => {
  const [status, body] = await ask("GET", "/api/browser/servers");
  assert.equal(status, 200);
  assert.ok(Array.isArray(body.servers));
  assert.equal((await ask("GET", "/api/browser"))[1].running, false);
  assert.deepEqual(await ask("POST", "/api/browser/emulate", { tab: "nope", size: "phone" }), [404, { error: "That tab has closed." }]);
  assert.deepEqual(await ask("POST", "/api/browser/emulate", { tab: "nope", size: "watch" }), [400, { error: 'size is "fit", "phone" or "tablet".' }]);
  assert.deepEqual(await ask("POST", "/api/browser/emulate", { tab: "nope", scheme: "sepia" }), [400, { error: 'scheme is "auto", "light" or "dark".' }]);
});

test("bookmarks: added, renamed, moved and removed from here, each answering the list, which the state carries too; Chrome isn't started", async () => {
  const add = async (url: string, title?: string) => (await ask("POST", "/api/browser/bookmarks/add", { url, title }))[1].bookmarks;
  await add("http://localhost:5173/", "App");
  const list = await add("https://example.com/");
  assert.deepEqual(list.map((b: any) => [b.url, b.title]), [["http://localhost:5173/", "App"], ["https://example.com/", "example.com"]]);
  const [app, site] = list;
  assert.deepEqual(await ask("POST", "/api/browser/bookmarks/add", { url: "javascript:alert(1)" }), [400, { error: "Only web pages (http and https) can be bookmarked." }]);
  assert.equal((await ask("POST", "/api/browser/bookmarks/rename", { id: site.id, title: "Example" }))[1].bookmarks[1].title, "Example");
  assert.deepEqual((await ask("POST", "/api/browser/bookmarks/move", { id: site.id, to: 0 }))[1].bookmarks.map((b: any) => b.id), [site.id, app.id]);
  assert.deepEqual((await ask("POST", "/api/browser/bookmarks/remove", { id: app.id }))[1].bookmarks.map((b: any) => b.id), [site.id]);
  assert.deepEqual(await ask("POST", "/api/browser/bookmarks/remove", { id: app.id }), [404, { error: "That bookmark has gone." }]);
  const [, got] = await ask("GET", "/api/browser/bookmarks");
  assert.deepEqual(got.bookmarks.map((b: any) => b.title), ["Example"]);
  const [, state] = await ask("GET", "/api/browser");
  assert.deepEqual(state.bookmarks, got.bookmarks);
  assert.equal(state.running, false);
});

test("a change to the bookmarks is sent to an open stream as a new state", async () => {
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${port}/api/browser/stream`, { headers: { "x-camp-token": TOKEN }, signal: ac.signal });
  const reader = r.body!.getReader();
  let seen = "";
  const until = async (re: RegExp) => { while (!re.test(seen)) { const { value, done } = await reader.read(); if (done) break; seen += new TextDecoder().decode(value); } };
  await until(/event: state/);
  await ask("POST", "/api/browser/bookmarks/add", { url: "https://streamed.example/", title: "Streamed" });
  await until(/Streamed/);
  assert.match(seen, /event: state\ndata: .*"title":"Streamed"/);
  ac.abort();
});
