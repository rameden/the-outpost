// Serving mission control's built page: the camp's key is never written into it, only real built
// files of known types are served, and the page's policy allows no inline code. And the tour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withOutpost } from "../../config/outpost.ts";
import { uiPage, uiAsset, isAppPath, uiCsp, UI_CSP, splashPage, SPLASH_CSP, SPLASH_FILE, partsPage, PARTS_CSP, PARTS_FILE, ASSET_CACHE } from "./ui-files.service.ts";
import { withFilms } from "../../../scripts/tour-films.ts";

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

test("the tour is the repo's docs page, under a policy that reaches nothing of the camp", () => {
  const page = splashPage()!;
  assert.ok(page, `${SPLASH_FILE} exists`);
  // As published (the public site) it names no outpost; the server fills in its own (withOutpost),
  // which the logo reads from this meta.
  assert.match(page, /<title>Outpost<\/title>/);
  assert.match(page, /<meta name="outpost" content="">/);
  assert.match(withOutpost(page, "Work"), /<title>Outpost: Work<\/title>[\s\S]*<meta name="outpost" content="Work">/);
  // It wears the theme picked in mission control (the same saved choice), set before anything is drawn,
  // and carries both of mission control's palettes.
  assert.ok(page.indexOf("localStorage.getItem('camp-theme')") < page.indexOf("<style>"), "the saved theme is applied in the head, ahead of the styles");
  assert.match(page, /:root\[data-theme="dark"\]/);
  assert.match(page, /:root:not\(\[data-theme="light"\]\)/);
  const css = ["tokens.css", "palettes.css"].map((file) => readFileSync(new URL(`../../../ui/src/styles/${file}`, import.meta.url), "utf8")).join("");
  for (const token of ["--bg: #f5efe4", "--accent: #99590c", "--bg: #13110f", "--accent: #f0a640"]) {
    assert.ok(page.includes(token) && css.includes(token), `${token} is the same in the tour and in mission control`);
  }
  // The other palettes too, light side and dark: the paper, the ink and the accent are the same in both.
  assert.ok(page.indexOf("localStorage.getItem('camp-palette')") < page.indexOf("<style>"));
  const shared = ["--bg", "--surface", "--surface-2", "--border", "--border-strong", "--text", "--muted", "--faint", "--accent", "--accent-soft", "--accent-ink"];
  const blocks = (text: string, selector: string) => text.split(selector).slice(1).map((rest) => rest.slice(0, rest.indexOf("}")));
  const value = (block: string, name: string) => block.match(new RegExp(`${name}: (#[0-9a-f]{6});`))?.[1];
  for (const palette of ["harbor", "moss", "heather", "ochre"]) {
    assert.match(page, new RegExp(`<option value="${palette}">`), `the tour offers ${palette}`);
    for (const selector of [`:root[data-palette="${palette}"] {`, `:root[data-palette="${palette}"]:not([data-theme="light"]) {`, `:root[data-palette="${palette}"][data-theme="dark"] {`]) {
      const [inTour] = blocks(page, selector), [inCamp] = blocks(css, selector);
      assert.ok(inTour && inCamp, `${selector} is in both`);
      for (const name of shared) {
        assert.ok(value(inCamp, name), `${selector} sets ${name}`);
        assert.equal(value(inTour, name), value(inCamp, name), `${name} in ${selector}`);
      }
    }
  }
  assert.equal(splashPage(join(dist, "missing.html")), null);
  // What it may ask the outpost for is a font or a picture (/fonts/ and /shots/, which answer with
  // nothing else: site-files.service.ts), and a film to put in a frame (/films/, the same service).
  // No script or style from anywhere, no request its script could make, and no font written into the page.
  const policy = new Map(SPLASH_CSP.split("; ").map((d) => d.split(" ")).map(([name, ...sources]) => [name, sources]));
  assert.deepEqual([...policy.keys()], ["default-src", "script-src", "style-src", "font-src", "img-src", "frame-src", "base-uri", "form-action", "frame-ancestors"]);
  assert.deepEqual([...policy].filter(([, sources]) => sources.includes("'self'")).map(([name]) => name), ["font-src", "img-src", "frame-src"], "the outpost's own address for fonts, pictures and a frame, and for nothing else");
  assert.deepEqual(policy.get("font-src"), ["'self'", "https://fonts.gstatic.com"]);
  assert.deepEqual(policy.get("img-src"), ["'self'", "data:"]);
  assert.deepEqual(policy.get("script-src"), ["'unsafe-inline'"]);
  assert.deepEqual(policy.get("style-src"), ["'unsafe-inline'", "https://fonts.googleapis.com"]);
  // frame-src 'self' and nothing more: the rebuilt Tour plays a film in a frame, and a film is a
  // page of its own that the outpost serves beside it (/films/<name>.html). Only the outpost's own
  // address may be framed, so no page from anywhere else; and of the outpost's own pages only a
  // film agrees to it, since each of the others answers frame-ancestors 'none' (the app's page,
  // the Tour itself and the Parts Catalog), which the browser holds whatever this policy allows.
  // What a film may do once framed is its own policy's business (SITE_FILM_CSP): nothing but draw.
  assert.deepEqual(policy.get("frame-src"), ["'self'"]);
  for (const other of [UI_CSP, SPLASH_CSP, PARTS_CSP]) assert.match(other, /frame-ancestors 'none'$/, "no other page of the outpost can be put in that frame");
  assert.doesNotMatch(SPLASH_CSP, /connect-src|media-src|object-src|worker-src|child-src|unsafe-eval|\*/, "no requests back to the camp");
  // The old Tour, which is still the one served, asks for nothing the policy has stopped allowing:
  // its stylesheet and fonts are Google's, its pictures are in the page, and it links nothing else.
  for (const [, href] of page.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]*)"/g)) assert.match(href, /^https:\/\/fonts\.googleapis\.com\//);
  for (const [, src] of page.matchAll(/<img\b[^>]*\ssrc="([^"]{0,40})/g)) assert.match(src, /^data:image\//);
  assert.doesNotMatch(page, /@font-face|<script\b[^>]*\ssrc=|url\(\s*["']?data:font/);
  assert.match(SPLASH_CSP, /default-src 'none'/);
  assert.match(SPLASH_CSP, /form-action 'none'/);
  assert.match(SPLASH_CSP, /frame-ancestors 'none'/);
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

test("the tour's films are drawn by the page itself, so its policy needs nothing new", () => {
  const page = splashPage()!;
  // One films section, with a tab each for six films, and its own link in the top bar.
  assert.match(page, /<section id="films">/);
  assert.match(page, /<a href="#films">/, "the top bar links to it");
  for (const key of ["sky", "ticket", "night"]) {
    assert.match(page, new RegExp(`<template id="film-${key}-stage">`), `the ${key} film's stage is in the page`);
    assert.match(page, new RegExp(`id="film-tab-${key}" aria-controls="film-${key}"`), `the ${key} film has its tab`);
  }
  assert.match(page, /\{ id: 'films', keys: \['sky', 'whole', 'ticket', 'audit', 'night', 'mark'\] \}/, "the Films section plays the six films it shows");
  assert.equal(page.slice(page.indexOf("<!-- films:start -->"), page.indexOf("<!-- films:end -->")).match(/role="tab"/g)?.length, 6, "Films has six tabs");
  assert.match(page, /<p class="lede">Six short films, drawn live in this page\./, "and its lede counts six");
  // The trail map and the constellation are shown on their own, beside what they show, with no tab.
  for (const [key, where] of [["trail", "orbit-trail"], ["stars", "kit-memory"]]) {
    assert.match(page, new RegExp(`<template id="film-${key}-stage">`));
    const at = page.indexOf(`<!-- film-${key}:start -->`);
    assert.ok(at > page.indexOf(`id="${where}"`) && at > 0, `the ${key} film is in ${where}`);
    assert.doesNotMatch(page, new RegExp(`id="film-tab-${key}"`));
  }
  // The old Videos section is gone.
  assert.doesNotMatch(page, /id="videos"/);
  // They are the pages in docs/films/, written in by `npm run tour:films`: a film changed there and not written in again fails here.
  assert.ok(withFilms(page) === page, "docs/index.html has the films as they are in docs/films/ (run `npm run tour:films`)");
  // Writing them in twice is the same as once, and a tour without them gets them.
  const bare = page.slice(0, page.indexOf("<!-- films-code:start -->")) + page.slice(page.indexOf("<!-- films-code:end -->") + "<!-- films-code:end -->\n".length);
  assert.ok(withFilms(bare) === page, "the films' code is put back where it was");
  // Nothing to fetch: no media files, no frames, no requests from the films' code.
  assert.doesNotMatch(page, /<(video|audio|iframe|source)\b/i);
  // The screenshots are written into the page itself (data: addresses), so they fetch nothing either: the Tour is
  // served with img-src data: only (SPLASH_CSP), and the site deploys this one file. Each says what it shows.
  for (const img of page.match(/<img\b[^>]*>/gi) ?? []) {
    assert.match(img, /\ssrc="data:image\/webp;base64,/, "a picture in the Tour is inlined");
    assert.match(img, /\salt="[^"]{20,}"/, "and has alt text");
  }
  assert.doesNotMatch(page, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource/);
  // The films take the page's colours; the few they need beyond those are set for light and for dark.
  const extra = [...page.matchAll(/--bad: (#[0-9a-f]{6});/g)].map((m) => m[1]);
  assert.deepEqual(extra, ["#a94630", "#e88468", "#e88468"], "light, then dark by the system, then dark by choice");
});

test("the page's own addresses are the page; the camp's paths and the tour keep theirs", () => {
  for (const at of ["/home", "/all", "/new", "/c/abc", "/p/site", "/p/site/new", "/projects", "/tickets", "/activity", "/activity/jobs", "/memory/member/scout", "/settings/models", "/browser"]) assert.ok(isAppPath(at), at);
  for (const at of ["/", "/api/state", "/api/c", "/assets/index.js", "/events", "/splash", "/parts", "/hub.html", "/oauth2/start", "/cats", "/c/../api/state"]) assert.ok(!isAppPath(at), at);
});
