// The files the Tour loads from beside it: the four fonts it's set in, the screenshots in
// docs/shots and the films in docs/films, by name, and nothing else whatever the address says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { siteFile, SITE_FONTS, SITE_FONTS_DIR, SITE_SHOTS_DIR, SITE_SHOT, SITE_FILMS, SITE_FILMS_DIR, SITE_FILM_CSP, SITE_FONT_ORIGIN, SITE_FILE_CACHE } from "./site-files.service.ts";
import { SPLASH_CSP, UI_CSP, PARTS_CSP } from "./ui-files.service.ts";

// A checkout in small: the three folders, each with a neighbour that must never be served.
const root = mkdtempSync(join(tmpdir(), "outpost-site-files-"));
const folders = { fonts: join(root, "ui", "fonts"), shots: join(root, "docs", "shots"), films: join(root, "docs", "films") };
mkdirSync(folders.fonts, { recursive: true });
mkdirSync(join(folders.films, "deeper"), { recursive: true });
mkdirSync(join(folders.shots, "deeper"), { recursive: true });
mkdirSync(join(root, "camp"));
for (const name of SITE_FONTS) writeFileSync(join(folders.fonts, name), `wOF2 ${name}`);
writeFileSync(join(folders.fonts, "outpost-sans-bold.woff2"), "a cut the pages don't use");
writeFileSync(join(folders.fonts, "OFL.txt"), "the licence");
writeFileSync(join(folders.shots, "plan-light.webp"), "RIFF light");
writeFileSync(join(folders.shots, "plan-dark.webp"), "RIFF dark");
writeFileSync(join(folders.shots, "notes.txt"), "not a picture");
writeFileSync(join(folders.shots, "Plan.webp"), "a capital");
writeFileSync(join(folders.shots, "deeper", "inner.webp"), "in a folder");
writeFileSync(join(root, "docs", "index.html"), "the Tour");
writeFileSync(join(root, "camp", "settings.json"), '{"key":"secret"}');
writeFileSync(join(root, "camp", "secret.webp"), "a camp's picture");
symlinkSync(join(root, "camp", "secret.webp"), join(folders.shots, "linked.webp"));
symlinkSync(join(root, "camp", "settings.json"), join(folders.fonts, SITE_FONTS[0] + ".link"));
// The films: every one on the list but two, a page that isn't a film, a picture kept beside them,
// and one listed name that is only a link to something of a camp's.
const LINKED_FILM = "trail-map.html", MISSING_FILM = "night-shift.html";
for (const name of SITE_FILMS) if (name !== LINKED_FILM && name !== MISSING_FILM) writeFileSync(join(folders.films, name), `<!doctype html><title>${name}</title>`);
writeFileSync(join(folders.films, "draft.html"), "a film nobody listed");
writeFileSync(join(folders.films, "stars-to-mark-dark.gif"), "GIF89a");
writeFileSync(join(folders.films, "deeper", "whole-sky.html"), "in a folder");
writeFileSync(join(root, "camp", "notes.html"), "<p>a camp's own page</p>");
symlinkSync(join(root, "camp", "notes.html"), join(folders.films, LINKED_FILM));

const got = (path: string) => siteFile(path, folders);

test("each font the pages use and each screenshot is served, with its type", () => {
  for (const name of SITE_FONTS) {
    const file = got(`/fonts/${name}`)!;
    assert.equal(file.type, "font/woff2");
    assert.equal(file.body.toString(), `wOF2 ${name}`);
  }
  assert.deepEqual([got("/shots/plan-light.webp")!.type, got("/shots/plan-light.webp")!.body.toString()], ["image/webp", "RIFF light"]);
  assert.equal(got("/shots/plan-dark.webp")!.body.toString(), "RIFF dark");
  // In the checkout itself: every font on the list is there, and every picture in docs/shots is one it would serve.
  for (const name of SITE_FONTS) assert.deepEqual(siteFile(`/fonts/${name}`)?.body, readFileSync(join(SITE_FONTS_DIR, name)), name);
  const shots = readdirSync(SITE_SHOTS_DIR);
  assert.ok(shots.length >= 8);
  for (const name of shots) {
    assert.match(name, SITE_SHOT, `${name} in docs/shots has a name the Tour could link`);
    assert.deepEqual(siteFile(`/shots/${name}`)?.body, readFileSync(join(SITE_SHOTS_DIR, name)));
  }
  assert.equal(SITE_FONTS.length, 4);
  assert.match(SITE_FILE_CACHE, /^public, max-age=\d+$/);
  assert.doesNotMatch(SITE_FILE_CACHE, /immutable/, "a screenshot taken again keeps its name, so it isn't kept for good");
});

test("nothing else is: no climbing out, no other folder, nothing of a camp, no name that isn't on the list", () => {
  const refused = [
    // Out of the folder, as written and however it's spelled.
    "/shots/../index.html", "/shots/../../camp/settings.json", "/shots/..%2F..%2Fcamp%2Fsecret.webp", "/shots/%2e%2e/index.html",
    "/shots/..\\..\\camp\\secret.webp", "/fonts/../../docs/index.html", "/fonts/..%2Fshots%2Fplan-light.webp", "/shots//plan-light.webp",
    "/shots/./plan-light.webp", "/shots/plan-light.webp/", "/shots/plan-light.webp%00.txt", "/shots/plan-light.webp\0",
    // Another folder, or a folder inside one of the two.
    "/camp/settings.json", "/camp/secret.webp", "/docs/shots/plan-light.webp", "/ui/src/styles/fonts/outpost-sans-regular.woff2",
    "/shots/deeper/inner.webp", "/shots/deeper%2Finner.webp", "/shots/camp/secret.webp", "/fonts/shots/plan-light.webp",
    // A link out of the folder isn't a file in it.
    "/shots/linked.webp", `/fonts/${SITE_FONTS[0]}.link`,
    // A name that isn't a picture's, or a font that isn't one of the four.
    "/shots/notes.txt", "/shots/Plan.webp", "/shots/PLAN-LIGHT.WEBP", "/shots/plan-light.png", "/shots/plan-light", "/shots/.webp", "/shots/-plan.webp",
    "/shots/plan_light.webp", "/shots/plan light.webp", "/shots/plan-light.webp?x", "/shots/no-such-shot.webp",
    "/fonts/outpost-sans-bold.woff2", "/fonts/OFL.txt", "/fonts/outpost-sans-regular.woff", "/fonts/Outpost-Sans-Regular.woff2", "/fonts/plan-light.webp",
    "/shots/outpost-sans-regular.woff2",
    // Not under either address at all.
    "/shots/", "/shots", "/fonts/", "/", "", "/shotsplan-light.webp", "/assets/plan-light.webp", "shots/plan-light.webp",
  ];
  for (const path of refused) assert.equal(got(path), null, JSON.stringify(path));
  // And the same asked of the checkout itself, where there is a real camp/ and a real docs/.
  for (const path of ["/shots/../index.html", "/shots/..%2F..%2Fcamp%2Fsettings.json", "/fonts/OFL.txt", "/fonts/outpost-sans-bold.woff2", "/shots/../../outpost.json"]) assert.equal(siteFile(path), null, path);
  // A folder that's missing answers nothing, and doesn't throw.
  assert.equal(siteFile("/shots/plan-light.webp", { fonts: join(root, "gone"), shots: join(root, "gone"), films: join(root, "gone") }), null);
  assert.equal(siteFile("/films/whole-sky.html", { fonts: join(root, "gone"), shots: join(root, "gone"), films: join(root, "gone") }), null);
});

test("a film is served by its exact name, as a page, with the policy it has to go out under", () => {
  const film = got("/films/whole-sky.html")!;
  assert.deepEqual([film.type, film.body.toString(), film.policy], ["text/html; charset=utf-8", "<!doctype html><title>whole-sky.html</title>", SITE_FILM_CSP]);
  // A font and a picture aren't pages: they come with no policy.
  assert.equal(got(`/fonts/${SITE_FONTS[0]}`)!.policy, undefined);
  assert.equal(got("/shots/plan-light.webp")!.policy, undefined);
  // A font may be read from any origin, so a film in the Tour's sandboxed frame (which has none of
  // its own) is handed it. Only a font: a picture and a film say nothing of who else may read them.
  assert.equal(SITE_FONT_ORIGIN, "*");
  for (const name of SITE_FONTS) assert.equal(got(`/fonts/${name}`)!.origin, "*", name);
  assert.equal(got("/shots/plan-light.webp")!.origin, undefined);
  assert.equal(film.origin, undefined);
  // In the checkout itself: the list is docs/films' pages, every one and no other, so a film added
  // there is served only once it's named here, and a name here is a film that's there.
  assert.deepEqual([...SITE_FILMS], readdirSync(SITE_FILMS_DIR).filter((name) => name.endsWith(".html")).sort());
  for (const name of SITE_FILMS) {
    assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*\.html$/, `${name} is a name the build would link`);
    const real = siteFile(`/films/${name}`)!;
    assert.deepEqual(real.body, readFileSync(join(SITE_FILMS_DIR, name)), name);
    assert.equal(real.policy, SITE_FILM_CSP);
  }
});

test("no other film is: not one off the list, not a link, not a folder, not another kind of file, however it's asked", () => {
  const refused = [
    // In the folder and not on the list, or on the list and not there.
    "/films/draft.html", "/films/stars-to-mark-dark.gif", `/films/${MISSING_FILM}`, "/films/no-such-film.html",
    // On the list, and only a link to a page somewhere else.
    `/films/${LINKED_FILM}`,
    // Out of the folder, as written and however it's spelled.
    "/films/../index.html", "/films/../../camp/notes.html", "/films/..%2F..%2Fcamp%2Fnotes.html", "/films/%2e%2e/index.html", "/films/..\\..\\camp\\notes.html",
    "/films/..%2Fshots%2Fplan-light.webp", "/films//whole-sky.html", "/films/./whole-sky.html", "/films/whole-sky.html/", "/films/whole-sky.html%00", "/films/whole-sky.html\0",
    // A folder inside it, another folder's file, or the name spelled another way.
    "/films/deeper/whole-sky.html", "/films/deeper%2Fwhole-sky.html", "/films/plan-light.webp", `/films/${SITE_FONTS[0]}`, "/shots/whole-sky.html", "/fonts/whole-sky.html",
    "/films/Whole-Sky.html", "/films/WHOLE-SKY.HTML", "/films/whole-sky", "/films/whole-sky.htm", "/films/whole-sky.html?embed", "/films/whole-sky.html#x", "/films/ whole-sky.html",
    "/docs/films/whole-sky.html", "/films/", "/films", "/filmswhole-sky.html", "films/whole-sky.html",
  ];
  for (const path of refused) assert.equal(got(path), null, JSON.stringify(path));
  // And asked of the checkout itself, where there is a real docs/ and a real camp/.
  for (const path of ["/films/../index.html", "/films/..%2F..%2Foutpost.json", "/films/stars-to-mark-dark.gif", "/films/..%2Flanding.html", "/films/no-such-film.html"]) assert.equal(siteFile(path), null, path);
});

test("a film's policy lets it draw, in the outpost's own fonts, and nothing else, and only the outpost that serves it may frame it", () => {
  const policy = new Map(SITE_FILM_CSP.split("; ").map((d) => d.split(" ")).map(([name, ...sources]) => [name, sources]));
  assert.deepEqual([...policy.keys()], ["default-src", "script-src", "style-src", "font-src", "base-uri", "form-action", "frame-ancestors"]);
  assert.deepEqual(policy.get("default-src"), ["'none'"]);
  // Its own script and style, written in the file: nothing by address, so nothing from any host.
  assert.deepEqual(policy.get("script-src"), ["'unsafe-inline'"]);
  assert.deepEqual(policy.get("style-src"), ["'unsafe-inline'"]);
  // A font from the outpost that serves it and from nowhere else: not another host, not one written in as data.
  assert.deepEqual(policy.get("font-src"), ["'self'"]);
  assert.doesNotMatch(SITE_FILM_CSP, /https?:|\*|data:|blob:|unsafe-eval|connect-src|img-src|frame-src|media-src|worker-src|object-src|child-src|manifest-src/, "no host, no request, no picture, no frame of its own");
  assert.deepEqual([...policy].filter(([, sources]) => sources.includes("'self'")).map(([name]) => name), ["font-src", "frame-ancestors"], "the outpost's address appears twice: as where a font may come from, and as who may frame it");
  for (const [name, sources] of policy) if (name !== "font-src" && name !== "frame-ancestors") assert.ok(sources.every((source) => source === "'none'" || source === "'unsafe-inline'"), `${name} names no address`);
  // Framed by the same origin only: a page on another origin that frames it is refused by the
  // browser, on this header. (No x-frame-options is sent: frame-ancestors is the one that's obeyed.)
  assert.deepEqual(policy.get("frame-ancestors"), ["'self'"]);
  assert.deepEqual(policy.get("form-action"), ["'none'"]);
  assert.deepEqual(policy.get("base-uri"), ["'none'"]);
  // The page that frames it is the Tour, whose policy allows a frame of the outpost's own address
  // and no other; no other page of the outpost can be put in one.
  assert.match(SPLASH_CSP, /(?:^|; )frame-src 'self'(?:;|$)/);
  for (const other of [UI_CSP, SPLASH_CSP, PARTS_CSP]) assert.match(other, /frame-ancestors 'none'$/);
  // Every film as it is in the repo runs under it but for one thing: the stylesheet it links from
  // Google's font host, which this policy refuses. So in an outpost a film is set in the Outpost
  // faces, which it names second in its stacks and loads from beside it: the fonts an outpost
  // serves at /fonts/ (SITE_FONTS), by those names and no other address.
  for (const name of SITE_FILMS) {
    const page = readFileSync(join(SITE_FILMS_DIR, name), "utf8");
    // (Said as what was found, not printed: a film is 40 to 70 KB. A url(#…) names a shape in the film's own drawing.)
    const asks = page.match(/<script\b[^>]*\ssrc=|<img\b|<iframe\b|<video\b|<audio\b|<object\b|<embed\b|<form\b|<base\b|@import|url\((?!#|"\.\.\/fonts\/)|\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\beval\(|new Function\(/g) ?? [];
    assert.deepEqual(asks, [], `${name} asks for nothing but its fonts and evaluates nothing`);
    assert.deepEqual([...page.matchAll(/<link\b[^>]*>/g)].map((m) => /href="(https:\/\/[^/"]+)/.exec(m[0])?.[1]), ["https://fonts.googleapis.com"], `${name} links Google's fonts and nothing else`);
    // The fonts: each in an @font-face of the film's own, each one the outpost serves, found from
    // /films/<name> at /fonts/<file>, and no face left out of a stack that has Google's.
    const faces = [...page.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
    const urls = [...page.matchAll(/url\("\.\.\/fonts\/([^")]*)"\)/g)].map((m) => m[1]);
    assert.ok(urls.length >= 3 && urls.length === faces.length && faces.every((face) => /src: url\("\.\.\/fonts\/[a-z-]+\.woff2"\) format\("woff2"\);/.test(face) && /font-display: swap;/.test(face)), `${name}: one font to a face, and no font anywhere else`);
    for (const file of urls) {
      assert.ok(SITE_FONTS.includes(file), `${name} asks for ${file}, which an outpost serves`);
      assert.equal(new URL(`../fonts/${file}`, `http://localhost:4747/films/${name}`).pathname, `/fonts/${file}`);
      assert.ok(siteFile(`/fonts/${file}`), file);
    }
    for (const [google, own] of [['"Young Serif"', '"Outpost Display"'], ['"Figtree"', '"Outpost Sans"'], ['"JetBrains Mono"', '"Outpost Mono"']]) {
      const stacks = page.match(new RegExp(`--(?:display|body|mono): ${google},[^;]*;`, "g")) ?? [];
      for (const stack of stacks) assert.ok(stack.includes(`${google}, ${own},`), `${name}: ${own} comes second, after ${google}`);
      assert.equal(stacks.length > 0, faces.some((face) => face.includes(`font-family: ${own};`)), `${name}: ${own} is declared where ${google} is used, and only there`);
    }
    assert.match(page, /<!-- Phase 5 \(the swap\): [^>]*-->/, `${name} says what goes in phase 5`);
  }
});
