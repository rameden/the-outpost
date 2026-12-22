import { test } from "node:test";
import assert from "node:assert/strict";
import { askedFor, askerOf, heldPage, holdPage, pageAddress, PREVIEW_CSP } from "./pagepreview.service.ts";

const page = { text: "<p>one</p>", root: "/repo", path: "docs/index.html" };

test("a page is held under a name nobody could guess, for ten minutes", () => {
  const id = holdPage(page, "loopback", 1_000);
  assert.match(id, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(holdPage(page, "loopback", 1_000), id, "each holding has its own name");
  assert.deepEqual(heldPage(id, "loopback", 1_000 + 60_000), page);
  assert.equal(heldPage(id, "loopback", 1_000 + 11 * 60_000), null, "let go once it's old");
  assert.equal(heldPage(id, "loopback", 1_000), null, "and not found again");
  assert.equal(heldPage("nope", "loopback"), null);
});

test("a name answers only the address that held it", () => {
  const id = holdPage(page, askerOf("::ffff:127.0.0.1")!);
  assert.deepEqual(heldPage(id, askerOf("::1")!), page, "this machine's addresses are one");
  assert.deepEqual(heldPage(id, askerOf("127.0.0.1")!), page);
  assert.equal(heldPage(id, askerOf("192.168.1.20")!), null, "another machine that learned the name gets nothing");
});

test("someone who came through a proxy on this machine is whoever the proxy says, never this machine", () => {
  const by = (headers: Record<string, string>, proxied: string[] = []) => askerOf("127.0.0.1", headers, proxied);
  const you = by({ "x-forwarded-for": "203.0.113.9" })!;
  const id = holdPage(page, you);
  assert.deepEqual(heldPage(id, by({ "x-forwarded-for": "203.0.113.9" })!), page);
  assert.equal(heldPage(id, by({})!), null, "this machine isn't the visitor");
  const own = holdPage(page, by({})!);
  for (const headers of [
    { "x-forwarded-for": "198.51.100.7" },
    { "x-forwarded-for": "203.0.113.9, 198.51.100.7" }, // your address made up, theirs added by the proxy
    { "x-forwarded-for": "198.51.100.7", "cf-connecting-ip": "203.0.113.9" },
    { "x-forwarded-for": "127.0.0.1" },
  ] as Record<string, string>[]) {
    assert.equal(heldPage(id, by(headers)!), null, JSON.stringify(headers));
    assert.equal(heldPage(own, by(headers)!), null, JSON.stringify(headers));
  }
  assert.notEqual(askerOf("192.168.1.20", { "x-forwarded-for": "203.0.113.9" }), you, "nor a machine at home that sends the header itself");
  // A proxy that names nobody: known by its headers, or only by the name it's asked for by.
  assert.equal(by({ "x-forwarded-host": "outpost.example.com" }), null);
  assert.equal(by({ host: "outpost.example.com" }, ["outpost.example.com"]), null);
  assert.equal(by({ host: "Outpost.example.com:443" }, ["outpost.example.com"]), null);
  assert.equal(by({ host: "localhost:4747" }, ["outpost.example.com"]), "loopback");
});

test("only so many are held: the oldest go first", () => {
  const first = holdPage(page, "loopback", 5_000);
  for (let i = 0; i < 30; i++) holdPage(page, "loopback", 5_000);
  assert.equal(heldPage(first, "loopback", 5_000), null);
});

test("the frame's address is the name and the file's path, so what it links to by a relative path is found beside it", () => {
  const at = pageAddress("abc", "docs/my page.html");
  assert.equal(at, "/api/preview/abc/docs/my%20page.html");
  assert.deepEqual(askedFor(at), { id: "abc", path: "docs/my page.html" });
  assert.deepEqual(askedFor(new URL("../assets/site.css", `http://camp${at}`).pathname), { id: "abc", path: "assets/site.css" });
  assert.equal(askedFor("/api/preview/abc"), null);
  assert.equal(askedFor("/api/preview/abc/%E0%A4%A"), null, "a path that doesn't decode");
});

test("the page runs sandboxed, apart from the camp, and sends nothing by script or form", () => {
  assert.match(PREVIEW_CSP, /^sandbox allow-scripts;/);
  assert.ok(!PREVIEW_CSP.includes("allow-same-origin"));
  assert.match(PREVIEW_CSP, /connect-src 'none'/);
  assert.match(PREVIEW_CSP, /form-action 'none'/);
});
