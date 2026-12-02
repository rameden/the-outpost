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
after(async () => {
  server.close(); server.closeAllConnections();
  (await import("../tools/tools.tool.ts")).rl.close(); // (asking for the dev servers loads the terminals, and with them the terminal's prompt)
});

const RELAY = { "x-forwarded-for": "203.0.113.9" }; // what a relay's proxy adds
async function ask(method: "GET" | "POST", path: string, body?: unknown, away = false): Promise<[number, any]> {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { "x-camp-token": TOKEN, ...(away ? RELAY : {}), ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  return [r.status, await r.json().catch(() => null)];
}

test("every browser route is refused from another machine", async () => {
  const gets = ["/api/browser", "/api/browser/stream", "/api/browser/servers", "/api/browser/elsewhere"];
  const posts = ["/api/browser/open", "/api/browser/close", "/api/browser/front", "/api/browser/navigate", "/api/browser/history", "/api/browser/input", "/api/browser/resize", "/api/browser/screenshot", "/api/browser/emulate", "/api/browser/elsewhere", "/api/browser"];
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
});

test("without Chrome, opening is a 503 with the reason; a tab that isn't there is a 404; text that isn't an address is a 400", async () => {
  const [status, body] = await ask("POST", "/api/browser/open", {});
  assert.equal(status, 503);
  assert.match(body.error, /OUTPOST_CHROME/);
  assert.deepEqual(await ask("POST", "/api/browser/front", { tab: "nope" }), [404, { error: "That tab has closed." }]);
  assert.deepEqual(await ask("POST", "/api/browser/navigate", { tab: "nope", url: "javascript:alert(1)" }), [400, { error: "Not an address" }]);
  assert.deepEqual(await ask("POST", "/api/browser/open", { url: "file:///etc/passwd" }), [400, { error: "Not an address" }]);
  assert.equal((await ask("GET", "/api/browser/stream?tab=nope"))[0], 404);
  assert.deepEqual(await ask("POST", "/api/browser/screenshot", { tab: "nope", full: true }), [404, { error: "That tab has closed." }]);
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
