// The files the Tour loads from beside it: the four fonts it's set in and the screenshots in
// docs/shots, by name, and nothing else whatever the address says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { siteFile, SITE_FONTS, SITE_FONTS_DIR, SITE_SHOTS_DIR, SITE_SHOT, SITE_FILE_CACHE } from "./site-files.service.ts";

// A checkout in small: the two folders, each with a neighbour that must never be served.
const root = mkdtempSync(join(tmpdir(), "outpost-site-files-"));
const folders = { fonts: join(root, "ui", "fonts"), shots: join(root, "docs", "shots") };
mkdirSync(folders.fonts, { recursive: true });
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
  assert.equal(siteFile("/shots/plan-light.webp", { fonts: join(root, "gone"), shots: join(root, "gone") }), null);
});
