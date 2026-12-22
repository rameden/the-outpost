// Thin pins for the routes that show and keep files: the wiki, the file search, a linked folder's
// tree, links, and uploads. Status and top-level keys as they are today, not whether they're right.
// The one folder linked is made here, outside the camp (a folder inside it can't be linked), and
// removed when the file ends.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, shape, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-files");
const s = await startRouteServer(camp);
const folder = mkdtempSync(join(tmpdir(), "routes-files-linked-"));
after(() => rmSync(folder, { recursive: true, force: true }));
writeFileSync(join(folder, "notes.md"), "# Notes\n\nA line to find.\n");

test("a wiki page: saved, read, removed, and the ones that aren't there", async () => {
  const saved = await s.post("/api/wiki/save", { create: true, section: "notes", title: "Route pin", summary: "A page", text: "Words." });
  assert.deepEqual(shape(saved), { status: 200, keys: ["ok", "page"] });
  const path = saved.json.page.path as string;
  await pins(s, [
    ["POST", "/api/wiki/save", {}, 400, ["error"]],
    ["GET", `/api/wiki?path=${encodeURIComponent(path)}`, null, 200, ["path", "text"]],
    ["GET", "/api/wiki?path=nope.md", null, 404, ["error"]],
    ["POST", "/api/wiki/remove", { path }, 200, ["ok"]],
    ["POST", "/api/wiki/remove", { path: "nope.md" }, 400, ["error"]],
  ]);
});

test("the file search, and the tree of a folder that isn't linked or isn't open to it", async () => {
  await pins(s, [
    ["GET", "/api/files?q=x", null, 200, ["files"]],
    ["GET", "/api/tree?link=nope", null, 404, ["error"]],
    ["GET", "/api/tree/file?link=nope&path=a", null, 404, ["error"]],
    ["GET", "/api/tree/find?link=nope&q=a", null, 404, ["error"]],
    ["GET", "/api/tree/diff?link=nope&path=a", null, 404, ["error"]],
    ["GET", "/api/tree/raw?link=nope&path=a.png", null, 404, ["error"]],
    ["GET", "/api/tree/video?link=nope&path=a.mp4", null, 404, ["error"]],
    ["GET", "/api/tree/pdf?link=nope&path=a.pdf", null, 404, ["error"]],
    // A path under /api/tree it doesn't know still asks for the link first.
    ["GET", "/api/tree/x?link=nope", null, 404, ["error"]],
    ["GET", "/api/tree?link=@camp&path=x", null, 400, ["error"]],
  ]);
});

test("a folder linked, its tree, and the link taken away", async () => {
  await pins(s, [
    // A folder inside the outpost's own is referenced with @path, not linked.
    ["POST", "/api/links", { path: join(camp, "elsewhere") }, 400, ["error"]],
    ["POST", "/api/links/remove", { name: "nope" }, 404, ["ok"]],
  ]);
  const link = await s.post("/api/links", { path: folder });
  assert.equal(link.status, 200, link.text);
  const name = encodeURIComponent(link.json.name);
  await pins(s, [
    ["GET", `/api/tree?link=${name}`, null, 200, ["changed", "entries", "root"]],
    ["GET", `/api/tree/file?link=${name}&path=notes.md`, null, 200, ["abs", "path", "size", "text", "version"]],
    // Your own edit: refused when the file isn't what the page read, written when you say so anyway.
    ["POST", `/api/tree/file?link=${name}&path=notes.md`, { text: "# Mine\n", was: "0000000000000000" }, 409, ["error", "now"]],
    ["POST", `/api/tree/file?link=${name}&path=notes.md`, { text: "# Mine\n" }, 409, ["error", "now"]],
    ["POST", `/api/tree/file?link=${name}&path=notes.md`, { text: "# Notes\n\nA line to find.\n", over: true }, 200, ["abs", "path", "size", "text", "version"]],
    ["POST", `/api/tree/file?link=${name}&path=nope.md`, { text: "x", was: "" }, 404, ["error"]],
    ["POST", "/api/tree/file?link=@camp&path=wiki/x.md", { text: "x", was: "" }, 400, ["error"]],
    ["GET", `/api/tree/find?link=${name}&q=notes`, null, 200, ["files"]],
    ["POST", "/api/links/verify", { name: link.json.name, commands: ["npm test"] }, 200, ["ok"]],
    ["POST", "/api/links/setup", { name: link.json.name, commands: ["npm ci"] }, 200, ["ok"]],
    ["POST", "/api/links/hooks", { name: link.json.name, hooks: [{ event: "PostEdit", command: "npx prettier --write \"$OUTPOST_FILES\"" }, { event: "Nope", command: "x" }] }, 200, ["ok"]],
    ["POST", "/api/links/hooks", { name: "nope", hooks: [] }, 404, ["ok"]],
  ]);
  // A video for the viewer to play: all of it, or the part a Range header asks for, whatever its size.
  writeFileSync(join(folder, "clip.mp4"), "0123456789");
  const clip = (range?: string) => fetch(`${s.at}/api/tree/video?link=${link.json.name}&path=clip.mp4`, { headers: { "x-camp-token": s.token, ...(range ? { range } : {}) } });
  const whole = await clip();
  assert.deepEqual([whole.status, whole.headers.get("content-type"), whole.headers.get("accept-ranges"), await whole.text()], [200, "video/mp4", "bytes", "0123456789"]);
  const part = await clip("bytes=2-5");
  assert.deepEqual([part.status, part.headers.get("content-range"), await part.text()], [206, "bytes 2-5/10", "2345"]);
  const past = await clip("bytes=10-");
  assert.deepEqual([past.status, past.headers.get("content-range")], [416, "bytes */10"]);
  assert.equal((await s.get(`/api/tree/video?link=${link.json.name}&path=notes.md`)).status, 400, "only a video");
  // A PDF: told apart from other files, and sent for the browser's viewer the same way.
  writeFileSync(join(folder, "paper.pdf"), "%PDF-1.4\0rest");
  assert.deepEqual(shape(await s.get(`/api/tree/file?link=${link.json.name}&path=paper.pdf`)), { status: 200, keys: ["abs", "path", "pdf", "size"] });
  const pdf = await fetch(`${s.at}/api/tree/pdf?link=${link.json.name}&path=paper.pdf`, { headers: { "x-camp-token": s.token, range: "bytes=0-3" } });
  assert.deepEqual([pdf.status, pdf.headers.get("content-type"), await pdf.text()], [206, "application/pdf", "%PDF"]);
  assert.equal((await s.get(`/api/tree/pdf?link=${link.json.name}&path=notes.md`)).status, 400, "only a PDF");
  const saved = (await s.get("/api/state")).json.links.find((l: { name: string }) => l.name === link.json.name);
  assert.deepEqual([saved.verify, saved.setup, saved.hooks], [["npm test"], ["npm ci"], [{ event: "PostEdit", command: "npx prettier --write \"$OUTPOST_FILES\"" }]]);
  // The hooks its repository declares: trusted as the file is (by its sha256), not as it was.
  assert.equal(saved.repoHooks, null);
  mkdirSync(join(folder, ".outpost"));
  writeFileSync(join(folder, ".outpost", "hooks.json"), JSON.stringify({ hooks: [{ event: "Stop", command: "npm run lint" }] }));
  const repo = (await s.get("/api/state")).json.links.find((l: { name: string }) => l.name === link.json.name).repoHooks;
  assert.deepEqual([repo.state, repo.hooks, repo.dropped], ["untrusted", [{ event: "Stop", command: "npm run lint" }], 0]);
  await pins(s, [
    ["POST", "/api/links/hooks/trust", { name: link.json.name, sha256: "0".repeat(64) }, 409, ["error"]],
    ["POST", "/api/links/hooks/trust", { name: link.json.name, sha256: repo.sha256 }, 200, ["ok"]],
    ["POST", "/api/links/hooks/trust", { name: "nope", sha256: null }, 404, ["ok"]],
  ]);
  assert.equal((await s.get("/api/state")).json.links.find((l: { name: string }) => l.name === link.json.name).repoHooks.state, "trusted");
  await pins(s, [
    ["POST", "/api/links/remove", { name: link.json.name }, 200, ["ok"]],
  ]);
});

test("uploads: how much is kept, clearing it, how long it's kept", async () => {
  await pins(s, [
    ["GET", "/api/uploads/usage", null, 200, ["batches", "bytes", "clearable", "files", "keepDays", "olderThanDays"]],
    ["GET", "/api/uploads/usage?days=3", null, 200, ["batches", "bytes", "clearable", "files", "keepDays", "olderThanDays"]],
    ["POST", "/api/uploads/clear", { days: 30 }, 200, ["cleared", "ok"]],
    ["POST", "/api/uploads/keep", { days: 30 }, 200, ["keepDays", "ok"]],
    ["POST", "/api/uploads/keep", { days: 0 }, 400, ["error"]],
    ["POST", "/api/uploads/keep", { days: null }, 200, ["keepDays", "ok"]],
    // A zip is unpacked only when it is one (a real zip isn't built here: no zip tool in the deps).
    ["POST", "/api/upload/zip", {}, 400, ["error"]],
    ["POST", "/api/upload/zip", { name: "x.zip", data: Buffer.from("not a zip").toString("base64") }, 400, ["error"]],
  ]);
});

// A file sent as the page sends it: the request's body is the file, its name in a header.
const upload = (body: Uint8Array | string, headers: Record<string, string>, key?: string | null) =>
  s.send("POST", "/api/upload", { body: body as string, key, headers: { "content-type": "application/octet-stream", ...headers } });

test("an upload is the request's body, saved under the name in its header", async () => {
  const bytes = new Uint8Array(300_000).map((_, i) => i % 251);
  const first = await upload(bytes, { "x-upload-name": encodeURIComponent("../Großes Bild?.bin") });
  assert.deepEqual(shape(first), { status: 200, keys: ["batch", "image", "name", "path", "size"] });
  assert.equal(first.json.size, bytes.length);
  assert.equal(first.json.name, "Gro_es Bild_.bin", "cleaned as any upload's name is");
  assert.deepEqual(new Uint8Array(readFileSync(join(camp, first.json.path))), bytes);
  // Its batch and its place in a folder, the same way.
  const second = await upload("<h1>Home</h1>", { "x-upload-name": "home.html", "x-upload-batch": first.json.batch, "x-upload-path": encodeURIComponent("site/../pages/home.html") });
  assert.equal(second.json.path, join("camp", "uploads", first.json.batch, "site", "pages", "home.html"));
  assert.deepEqual(readdirSync(join(camp, "camp", "uploads", first.json.batch)).sort(), ["Gro_es Bild_.bin", "site"]);
});

test("an upload with no name, a name that isn't one, or no key is turned down", async () => {
  assert.deepEqual(shape(await upload("x", {})), { status: 400, keys: ["error"] });
  assert.deepEqual(shape(await upload("x", { "x-upload-name": "%E0%A4%A" })), { status: 400, keys: ["error"] });
  assert.deepEqual(shape(await upload("x", { "x-upload-name": ".." })), { status: 400, keys: ["error"] });
  assert.equal((await upload("x", { "x-upload-name": "a.txt" }, null)).status, 401);
});

test("an upload over the cap is refused before it's read, and says what to do instead", async () => {
  // The length a 2 GB file would say, with no such body behind it: node's own fetch won't lie
  // about a length, so this one request is written by hand.
  const { request } = await import("node:http");
  const got = await new Promise<{ status: number; text: string }>((ok, no) => {
    const req = request(`${s.at}/api/upload`, { method: "POST", headers: { "x-camp-token": s.token, "content-type": "application/octet-stream", "x-upload-name": "huge.bin", "content-length": String(2 * 1024 ** 3) } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => { ok({ status: res.statusCode ?? 0, text }); req.destroy(); });
    });
    req.on("error", no);
    req.write("the first of it");
  });
  assert.equal(got.status, 413);
  assert.match(JSON.parse(got.text).error, /over 1024\.0 MB.*@.*desktop app/);
  assert.ok(!readdirSync(join(camp, "camp", "uploads")).some((b) => existsSync(join(camp, "camp", "uploads", b, "huge.bin"))));
});

test("a path attached where it is: what it is, or why not", async () => {
  writeFileSync(join(folder, "big.bin"), "0123456789");
  const file = await s.post("/api/upload/path", { path: join(folder, "big.bin") });
  assert.deepEqual(shape(file), { status: 200, keys: ["kind", "name", "path", "size"] });
  assert.deepEqual([file.json.kind, file.json.name, file.json.size], ["file", "big.bin", 10]);
  assert.deepEqual((await s.post("/api/upload/path", { path: folder })).json.kind, "folder");
  await pins(s, [
    ["POST", "/api/upload/path", { path: join(folder, "gone.bin") }, 400, ["error"]],
    ["POST", "/api/upload/path", { path: "big.bin" }, 400, ["error"]],
    ["POST", "/api/upload/path", {}, 400, ["error"]],
  ]);
  // Only from the outpost's own machine: a path means nothing from anywhere else.
  const away = await s.send("POST", "/api/upload/path", { body: JSON.stringify({ path: folder }), headers: { "x-forwarded-for": "203.0.113.9" } });
  assert.equal(away.status, 403);
});

test("an HTML page held for the viewer's frame: let in by its name, sandboxed, with the files beside it", async () => {
  const link = (await s.post("/api/links", { path: folder })).json.name as string;
  mkdirSync(join(folder, "site", "assets"), { recursive: true });
  writeFileSync(join(folder, "site", "index.html"), "<p>on disk</p>");
  writeFileSync(join(folder, "site", "assets", "site.css"), "p { color: red }");
  writeFileSync(join(folder, ".env"), "KEY=1");
  await pins(s, [
    ["POST", `/api/preview?link=${link}&path=site/index.html`, { text: "<p>Hi</p>" }, 200, ["page"]],
    ["POST", `/api/preview?link=${link}&path=nope.html`, { text: "x" }, 404, ["error"]],
  ]);
  const { page } = (await s.post(`/api/preview?link=${link}&path=site/index.html`, { text: "<h1>Hello</h1><script>1</script>" })).json;
  assert.match(page, /^\/api\/preview\/[A-Za-z0-9_-]+\/site\/index\.html$/);
  // No key: a key in the frame's address would be the page's own scripts' to read. The text is
  // what was sent (changes not saved yet), not what's on disk.
  const shown = await fetch(`${s.at}${page}`);
  assert.equal(shown.status, 200);
  assert.equal(await shown.text(), "<h1>Hello</h1><script>1</script>");
  assert.match(shown.headers.get("content-type") ?? "", /^text\/html/);
  const csp = shown.headers.get("content-security-policy") ?? "";
  assert.match(csp, /^sandbox allow-scripts;/);
  assert.ok(!csp.includes("allow-same-origin"), "never the camp's own origin");
  // What it links to beside it, by a relative path: sandboxed too.
  const css = await fetch(new URL("assets/site.css", `${s.at}${page}`));
  assert.deepEqual([css.status, css.headers.get("content-type"), await css.text()], [200, "text/css; charset=utf-8", "p { color: red }"]);
  assert.match(css.headers.get("content-security-policy") ?? "", /^sandbox allow-scripts;/);
  // Never a secret, never out of the folder, never under a name that isn't held.
  assert.equal((await fetch(new URL("../.env", `${s.at}${page}`))).status, 404);
  assert.equal((await fetch(`${s.at}${page.replace(/site\/index\.html$/, "..%2F..%2Fetc%2Fhosts")}`)).status, 404);
  assert.equal((await fetch(`${s.at}/api/preview/nope/site/index.html`)).status, 404);
  // Holding one takes the key, like any other POST.
  assert.equal((await fetch(`${s.at}/api/preview?link=${link}&path=site/index.html`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
  await s.post("/api/links/remove", { name: link });
});
