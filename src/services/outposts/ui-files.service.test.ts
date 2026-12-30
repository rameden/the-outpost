// Serving mission control's built page: the camp's key is never written into it, only real built
// files of known types are served, and the page's policy allows no inline code. And the Tour, the
// Films page and the Parts Catalog, as an outpost serves them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withOutpost } from "../../config/outpost.ts";
import { uiPage, uiAsset, isAppPath, uiCsp, UI_CSP, splashPage, SPLASH_CSP, SPLASH_FILE, filmsPage, FILMS_FILE, partsPage, PARTS_CSP, PARTS_FILE, ASSET_CACHE } from "./ui-files.service.ts";

const dist = mkdtempSync(join(tmpdir(), "outpost-ui-"));
mkdirSync(join(dist, "assets"));
writeFileSync(join(dist, "index.html"), [
  '<meta name="camp-token" content="__CAMP_TOKEN__">',
  '<script type="module" crossorigin src="/assets/index-abc123.js"></script>',
  '<link rel="stylesheet" crossorigin href="/assets/style-def456.css">',
  '<a href="https://example.com/assets/elsewhere.js">not ours</a>',
].join("\n"));
writeFileSync(join(dist, "assets", "index-abc123.js"), "console.log('camp')");
writeFileSync(join(dist, "assets", "style-def456.css"), "body{}");
writeFileSync(join(dist, "assets", "outpost-sans-regular-ghi789.woff2"), "wOF2");
writeFileSync(join(dist, "assets", "notes.txt"), "not a page asset");
writeFileSync(join(dist, "assets", "index-abc123.js.br"), "BR");
writeFileSync(join(dist, "assets", "index-abc123.js.gz"), "GZ");
writeFileSync(join(dist, "secret.js"), "outside assets/");

test("the page is served as built: the camp's key is never written into it or onto a link", () => {
  const page = uiPage(dist)!;
  assert.match(page, /src="\/assets\/index-abc123\.js"/);
  assert.match(page, /href="\/assets\/style-def456\.css"/);
  assert.match(page, /href="https:\/\/example\.com\/assets\/elsewhere\.js"/);
  assert.doesNotMatch(page, /[?&]t=/);
});

test("no build yet: no page", () => {
  assert.equal(uiPage(join(dist, "missing")), null);
});

test("assets are served with the right type", () => {
  assert.equal(uiAsset("/assets/index-abc123.js", dist)?.type, "text/javascript; charset=utf-8");
  assert.equal(uiAsset("/assets/style-def456.css", dist)?.type, "text/css; charset=utf-8");
  assert.equal(uiAsset("/assets/outpost-sans-regular-ghi789.woff2", dist)?.type, "font/woff2");
  assert.equal(uiAsset("/assets/index-abc123.js", dist)?.body.toString(), "console.log('camp')");
});

test("the build's compressed copy goes to a browser that takes it, brotli first", () => {
  const as = (enc: string) => { const a = uiAsset("/assets/index-abc123.js", dist, enc)!; return [a.encoding ?? "none", a.body.toString(), a.type]; };
  assert.deepEqual(as("gzip, deflate, br"), ["br", "BR", "text/javascript; charset=utf-8"]);
  assert.deepEqual(as("gzip"), ["gzip", "GZ", "text/javascript; charset=utf-8"]);
  assert.deepEqual(as("br;q=0, gzip;q=0.5"), ["gzip", "GZ", "text/javascript; charset=utf-8"]);
  assert.deepEqual(as(""), ["none", "console.log('camp')", "text/javascript; charset=utf-8"]);
  // No copy beside it: the file itself, whatever the browser takes.
  assert.equal(uiAsset("/assets/style-def456.css", dist, "br")?.encoding, undefined);
  // The copies aren't files of their own.
  assert.equal(uiAsset("/assets/index-abc123.js.br", dist, "br"), null);
});

test("built files are kept for good: their names change with what's in them", () => {
  assert.match(ASSET_CACHE, /immutable/);
  assert.match(ASSET_CACHE, /max-age=31536000/);
});

test("nothing outside the built assets folder, and nothing of an unknown type", () => {
  for (const path of [
    "/assets/../secret.js", "/assets/%2e%2e/secret.js", "/assets/..%2fsecret.js", "/assets/../index.html",
    "/assets/notes.txt", "/assets/missing.js", "/assets/", "/assets", "/secret.js", "/assets/%zz.js", "/assets/index-abc123.js%00.css",
  ]) assert.equal(uiAsset(path, dist), null, path);
});

test("the page's policy allows only the camp's own scripts and styles", () => {
  assert.ok(!UI_CSP.includes("unsafe-inline") && !UI_CSP.includes("unsafe-eval"));
  assert.match(UI_CSP, /default-src 'none'/);
  assert.match(UI_CSP, /script-src 'self'/);
  assert.match(UI_CSP, /style-src 'self'/);
  assert.match(UI_CSP, /frame-ancestors 'none'/);
  // Read aloud plays each part from a blob: URL, which media-src must allow (default-src 'none' would block it).
  assert.match(UI_CSP, /media-src 'self' blob:/);
  // The page's typeface (ui/src/styles/fonts.css) is a built asset, so font-src must allow the camp itself.
  assert.match(UI_CSP, /font-src 'self'/);
  // The file viewer shows a PDF, and an HTML file as a page, in a frame of the camp's own.
  assert.match(UI_CSP, /frame-src 'self'/);
});

test("the terminal's style rules get a per-launch nonce, and nothing else is loosened", () => {
  const csp = uiCsp("abcDEF123456_-abcDEF12");
  assert.match(csp, /style-src 'self' 'nonce-abcDEF123456_-abcDEF12';/);
  assert.match(csp, /script-src 'self';/, "scripts are untouched");
  assert.ok(!csp.includes("unsafe-inline") && !csp.includes("unsafe-eval"));
  assert.equal(uiCsp(""), UI_CSP, "no nonce, no exception");
  assert.equal(uiCsp("x'; script-src *"), UI_CSP, "a value that isn't a nonce is never put into the policy");
  writeFileSync(join(dist, "index.html"), '<meta name="camp-style-nonce" content="__CAMP_NONCE__">');
  assert.match(uiPage(dist, "abcDEF123456_-abcDEF12")!, /<meta name="camp-style-nonce" content="abcDEF123456_-abcDEF12">/);
});

test("the Tour and the Films page are the repo's built pages, under a policy that reaches nothing of the camp", () => {
  const page = splashPage()!, raw = readFileSync(SPLASH_FILE, "utf8");
  assert.ok(page, `${SPLASH_FILE} exists`);
  assert.match(raw, /^<!doctype html>\n<!-- Written by scripts\/site-build\.ts from docs\/site\//, "it is the page the build writes (tests/integration/site-build.test.ts holds it to its source)");
  // As built it names no outpost; the server fills in its own (withOutpost), which the page's
  // script reads from this meta and writes beside the logo.
  assert.match(page, /<title>Outpost: the Tour<\/title>/);
  assert.match(page, /<meta name="outpost" content="">/);
  assert.match(withOutpost(page, "Work"), /<title>Outpost: Work<\/title>[\s\S]*<meta name="outpost" content="Work">/);
  // It wears the theme picked in mission control (the same saved choices), set before anything is drawn.
  for (const key of ["camp-theme", "camp-palette", "camp-palette-dark"]) {
    const at = page.indexOf(`localStorage.getItem("${key}")`);
    assert.ok(at > 0 && at < page.indexOf("<style>"), `${key} is read in the head, ahead of the styles`);
  }
  // The file links the Films page as the file beside it in docs/; served, that page is /films,
  // and a link to one film on it keeps its place.
  const filmLinks = (html: string) => [...html.matchAll(/href="(\/?films(?:\.html)?(?:#[a-z-]+)?)"/g)].map((m) => m[1]);
  assert.deepEqual(filmLinks(raw), ["films.html#one-ticket", "films.html#night-shift", "films.html"]);
  assert.deepEqual(filmLinks(page), ["/films#one-ticket", "/films#night-shift", "/films"]);
  assert.equal(page.replaceAll('href="/films', 'href="films.html'), raw, "and nothing else of the page is changed");
  assert.equal(splashPage(join(dist, "missing.html")), null);
  // The Films page: the file links the Tour as index.html, and served that is /splash.
  const films = filmsPage()!, rawFilms = readFileSync(FILMS_FILE, "utf8");
  assert.ok(films, `${FILMS_FILE} exists`);
  assert.match(films, /<title>Outpost: the films<\/title>/);
  assert.equal(rawFilms.match(/href="index\.html"/g)?.length, 2);
  assert.equal(films.match(/href="\/splash"/g)?.length, 2);
  assert.doesNotMatch(films, /href="index\.html"/);
  assert.equal(films.replaceAll('href="/splash"', 'href="index.html"'), rawFilms);
  assert.equal(filmsPage(join(dist, "missing.html")), null);
  // What either may ask the outpost for is a font or a picture (/fonts/ and /shots/, which answer with
  // nothing else: site-files.service.ts), and a film to put in a frame (/films/, the same service).
  // No script, style or font from anywhere else, no request its script could make, and no font
  // written into the page. The one picture written in is the page's icon, which is what data: is for.
  const policy = new Map(SPLASH_CSP.split("; ").map((d) => d.split(" ")).map(([name, ...sources]) => [name, sources]));
  assert.deepEqual([...policy.keys()], ["default-src", "script-src", "style-src", "font-src", "img-src", "frame-src", "base-uri", "form-action", "frame-ancestors"]);
  assert.deepEqual([...policy].filter(([, sources]) => sources.includes("'self'")).map(([name]) => name), ["font-src", "img-src", "frame-src"], "the outpost's own address for fonts, pictures and a frame, and for nothing else");
  assert.deepEqual(policy.get("default-src"), ["'none'"]);
  assert.deepEqual(policy.get("font-src"), ["'self'"]);
  assert.deepEqual(policy.get("img-src"), ["'self'", "data:"]);
  assert.deepEqual(policy.get("script-src"), ["'unsafe-inline'"]);
  assert.deepEqual(policy.get("style-src"), ["'unsafe-inline'"]);
  // frame-src 'self' and nothing more: the Tour and the Films page play a film in a frame, and a
  // film is a page of its own that the outpost serves beside them (/films/<name>.html). Only the
  // outpost's own address may be framed, so no page from anywhere else; and of the outpost's own
  // pages only a film agrees to it, since each of the others answers frame-ancestors 'none' (the
  // app's page, the Tour, the Films page and the Parts Catalog), which the browser holds whatever
  // this policy allows. What a film may do once framed is its own policy's business (SITE_FILM_CSP): nothing but draw.
  assert.deepEqual(policy.get("frame-src"), ["'self'"]);
  for (const other of [UI_CSP, SPLASH_CSP, PARTS_CSP]) assert.match(other, /frame-ancestors 'none'$/, "no other page of the outpost can be put in that frame");
  assert.doesNotMatch(SPLASH_CSP, /connect-src|media-src|object-src|worker-src|child-src|unsafe-eval|\*|https?:/, "no requests back to the camp, and no other host for anything");
  // Neither page asks another host for anything: no stylesheet, script or font of anyone else's,
  // and the only data: address is the icon.
  for (const html of [page, films]) {
    assert.doesNotMatch(html, /<link\b[^>]*rel="stylesheet"|<script\b[^>]*\ssrc=|url\(\s*["']?data:font|@import/);
    assert.deepEqual([...html.matchAll(/(?:src|href)="(data:[^;"]*)/g)].map((m) => m[1]), ["data:image/svg+xml"]);
    assert.doesNotMatch(html, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource/);
  }
  assert.match(SPLASH_CSP, /form-action 'none'/);
});

test("the Parts Catalog's site is one file that asks for nothing, with its links pointed at this outpost's tour and the public landing page", () => {
  const page = partsPage()!;
  assert.ok(page, `${PARTS_FILE} exists`);
  // (The page is 1.6 MB, so these say what they looked for instead of printing it.)
  const has = (text: string, what: RegExp) => what.test(text);
  assert.ok(has(page, /<title>The Parts Catalog<\/title>/), "its title");
  // Its links to the pages beside it in docs/ are plain links in the page, so they can be pointed elsewhere.
  const raw = readFileSync(PARTS_FILE, "utf8");
  assert.ok(has(raw, /<a data-to="tour" href="index\.html">/) && has(raw, /<a data-to="promo" href="landing\.html">/), "the file links to the pages beside it");
  assert.ok(has(page, /<a data-to="tour" href="\/splash">/) && has(page, /<a data-to="promo" href="https:\/\/outpostmae\.app\/">/), "served, it links to /splash and the public page");
  // Everything it shows is in the file, which is all its policy allows: no stylesheet or script of
  // its own fetched from anywhere, and every font written in.
  assert.ok(!has(raw, /^<link[^>]+rel="stylesheet"|^<script[^>]*\ssrc=/m), "no stylesheet or script to fetch");
  assert.ok(!has(raw, /url\("?fonts\//), "every font is in the file");
  assert.equal(partsPage(join(tmpdir(), "no-such-parts.html")), null);
  assert.doesNotMatch(PARTS_CSP, /connect-src|'self'|https?:/, "no requests back to the camp, or to anywhere");
  assert.match(PARTS_CSP, /default-src 'none'/);
  assert.match(PARTS_CSP, /form-action 'none'/);
  assert.match(PARTS_CSP, /frame-ancestors 'none'/);
});

test("the page's own addresses are the page; the camp's paths and the tour keep theirs", () => {
  for (const at of ["/home", "/all", "/new", "/c/abc", "/p/site", "/p/site/new", "/projects", "/tickets", "/activity", "/activity/jobs", "/memory/member/scout", "/settings/models", "/browser"]) assert.ok(isAppPath(at), at);
  for (const at of ["/", "/api/state", "/api/c", "/assets/index.js", "/events", "/splash", "/films", "/films/whole-sky.html", "/parts", "/hub.html", "/oauth2/start", "/cats", "/c/../api/state"]) assert.ok(!isAppPath(at), at);
});
