// Which code a build is of, and how a new one takes its place (builds.service.ts), in made-up
// checkouts whose "build" writes a few files. What the real builds read is in tests/integration/builds.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, buildId, builtAt, isBuilt, isLive, isReady, putInPlace, readyToStart, sourcesOf, type Part } from "./builds.service.ts";

const LONG_AGO = new Date(Date.now() - 3_600_000);

function world() {
  const root = mkdtempSync(join(tmpdir(), "outpost-builds-"));
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
    utimesSync(join(root, file), LONG_AGO, LONG_AGO); // written before any build here began
  };
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  put("package-lock.json", "{}");
  put("node_modules/.package-lock.json", "{}");
  put("ui/src/main.tsx", "one");
  put("src/shared/words.ts", "hello");
  put("src/server.ts", "server one");
  // A page of the two pages and one script named after the source, as Vite names them by what's in them.
  const page = async (out: string) => {
    const name = `main-${read("ui/src/main.tsx")}-${read("src/shared/words.ts")}.js`;
    mkdirSync(join(out, "assets"));
    writeFileSync(join(out, "assets", name), name);
    for (const f of ["index.html", "hub.html"]) writeFileSync(join(out, f), `assets/${name}`);
    return [join(root, "ui/src/main.tsx"), join(root, "src/shared/words.ts")];
  };
  const server = async (out: string) => { writeFileSync(join(out, "server.js"), read("src/server.ts")); return ["src/server.ts"]; };
  const make = (part: Part, o: { next?: boolean; ifStale?: boolean; commit?: string; make?: (out: string) => Promise<Iterable<string>> } = {}) =>
    build(root, part, { next: false, ifStale: false, commit: "abc1234", make: part === "page" ? page : server, ...o });
  // The page that would be served, and whether what it names is there.
  const served = () => { const names = read("ui/dist/index.html"); assert.ok(existsSync(join(root, "ui/dist", names)), `${names} is there`); return names; };
  return { root, put, read, page, make, served, assets: () => readdirSync(join(root, "ui/dist/assets")).sort() };
}

test("a build is of the code as it is by what its files say, not by their times", async () => {
  const w = world();
  assert.equal(isBuilt(w.root, "page"), false);
  assert.equal(await w.make("page"), true);
  assert.equal(isLive(w.root, "page"), true);
  assert.equal(builtAt(w.root, "page"), "abc1234");
  utimesSync(join(w.root, "ui/src/main.tsx"), new Date(), new Date()); // a checkout and back
  assert.equal(isLive(w.root, "page"), true);
  assert.equal(await w.make("page", { ifStale: true }), false, "nothing to build");
  w.put("ui/src/main.tsx", "two"); // with an old time, as a copy or an unpacked archive leaves it
  assert.equal(isLive(w.root, "page"), false);
  assert.equal(await w.make("page", { ifStale: true }), true);
  assert.equal(w.served(), "assets/main-two-hello.js");
});

test("any file it was built from counts, wherever it is, and so do the packages", async () => {
  const w = world();
  for (const file of ["src/shared/words.ts", "package-lock.json", "node_modules/.package-lock.json"]) {
    await w.make("page");
    assert.equal(isLive(w.root, "page"), true);
    w.put(file, `changed ${file.length}`);
    assert.equal(isLive(w.root, "page"), false, file);
  }
  await w.make("page");
  w.put("src/server.ts", "the server's alone");
  assert.equal(isLive(w.root, "page"), true, "a file it wasn't built from doesn't");
  rmSync(join(w.root, "src/shared/words.ts"));
  assert.equal(isLive(w.root, "page"), false, "one that's gone does");
});

test("a build with no record, a damaged one or a file gone isn't current, but is still there to run", async () => {
  const w = world();
  await w.make("page");
  const record = join(w.root, "ui/dist/built-from.json"), whole = readFileSync(record, "utf8");
  for (const text of ["", "{", "[]", JSON.stringify({ inputs: {} }), JSON.stringify({ ...JSON.parse(whole), outputs: [] })]) {
    writeFileSync(record, text);
    assert.equal(isLive(w.root, "page"), false, text);
    assert.equal(isBuilt(w.root, "page"), true);
  }
  writeFileSync(record, whole);
  assert.equal(isLive(w.root, "page"), true);
  rmSync(join(w.root, "ui/dist/assets", w.assets()[0]));
  assert.equal(isLive(w.root, "page"), false);
});

test("a file changed while it was being built leaves a build that isn't taken for current", async () => {
  const w = world();
  await w.make("page", { make: async (out) => { const read = await w.page(out); writeFileSync(join(w.root, "ui/src/main.tsx"), "one, edited"); return read; } });
  assert.equal(isLive(w.root, "page"), false);
  assert.equal(w.served(), "assets/main-one-hello.js", "it's a whole page all the same");
});

test("a build that fails, or makes no page, changes nothing that's served and leaves nothing behind", async () => {
  const w = world();
  await w.make("page");
  w.put("ui/src/main.tsx", "two");
  for (const next of [false, true]) {
    await assert.rejects(w.make("page", { next, make: async (out) => { writeFileSync(join(out, "index.html"), "half"); throw new Error("a typo"); } }), /a typo/);
    await assert.rejects(w.make("page", { next, make: async (out) => { writeFileSync(join(out, "index.html"), "half"); return []; } }), /made no hub\.html/);
    assert.equal(w.served(), "assets/main-one-hello.js");
    assert.equal(isReady(w.root, "page"), false);
    assert.deepEqual(readdirSync(join(w.root, "ui")).sort(), ["dist", "src"]);
  }
});

test("while a build is being made, what's served is all there", async () => {
  const w = world();
  await w.make("page");
  w.put("ui/src/main.tsx", "two");
  await w.make("page", { make: async (out) => { const read = await w.page(out); assert.equal(w.served(), "assets/main-one-hello.js"); assert.equal(isLive(w.root, "page"), false); return read; } });
  assert.equal(w.served(), "assets/main-two-hello.js");
});

test("the files of the build before stay for the pages still open, and the ones before that go", async () => {
  const w = world();
  mkdirSync(join(w.root, "ui/dist/assets"), { recursive: true });
  writeFileSync(join(w.root, "ui/dist/assets/old.js"), "from before there were records");
  await w.make("page");
  assert.deepEqual(w.assets(), ["main-one-hello.js", "old.js"]);
  w.put("ui/src/main.tsx", "two");
  await w.make("page");
  assert.deepEqual(w.assets(), ["main-one-hello.js", "main-two-hello.js"]);
  await w.make("page"); // the same again: the one before it is still the one before it
  assert.deepEqual(w.assets(), ["main-one-hello.js", "main-two-hello.js"]);
  w.put("ui/src/main.tsx", "one"); // and back to it
  await w.make("page");
  assert.deepEqual(w.assets(), ["main-one-hello.js", "main-two-hello.js"]);
  w.put("ui/src/main.tsx", "three");
  await w.make("page");
  assert.deepEqual(w.assets(), ["main-one-hello.js", "main-three-hello.js"]);
});

test("what others keep in dist/ is never taken away", async () => {
  const w = world();
  w.put("dist/headless.js", "another build's");
  for (const v of ["a", "b", "c"]) { w.put("src/server.ts", v); await w.make("server"); }
  assert.equal(w.read("dist/headless.js"), "another build's");
  assert.equal(w.read("dist/server.js"), "c");
});

test("a build left for the next start changes nothing until it's put in place, whole", async () => {
  const w = world();
  await w.make("page");
  w.put("src/shared/words.ts", "goodbye");
  assert.equal(isReady(w.root, "page"), false);
  assert.equal(await w.make("page", { next: true, ifStale: true }), true);
  assert.equal(w.served(), "assets/main-one-hello.js");
  assert.equal(isLive(w.root, "page"), false);
  assert.equal(isReady(w.root, "page"), true);
  assert.equal(await w.make("page", { next: true, ifStale: true }), false, "it's there already");
  putInPlace(w.root, "page");
  assert.equal(w.served(), "assets/main-one-goodbye.js");
  assert.equal(isLive(w.root, "page"), true);
  assert.deepEqual(readdirSync(join(w.root, "ui")).sort(), ["dist", "src"]);
  putInPlace(w.root, "page"); // nothing waiting
  assert.equal(w.served(), "assets/main-one-goodbye.js");
});

test("a build by hand uses the one that's waiting, and one that's waiting from older code goes", async () => {
  const w = world();
  await w.make("page");
  w.put("ui/src/main.tsx", "two");
  await w.make("page", { next: true });
  assert.equal(await w.make("page", { ifStale: true }), false, "put in place, not built again");
  assert.equal(w.served(), "assets/main-two-hello.js");
  w.put("ui/src/main.tsx", "three");
  await w.make("page", { next: true });
  w.put("ui/src/main.tsx", "four");
  await w.make("page");
  assert.equal(existsSync(join(w.root, "ui/dist.next")), false);
  assert.equal(w.served(), "assets/main-four-hello.js");
});

test("what a killed build left is cleared, but not what one that's going has", async () => {
  const w = world();
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  w.put(`ui/dist.${dead}.tmp/index.html`, "half");
  w.put(`ui/dist.${process.ppid}.tmp/index.html`, "half");
  await w.make("page");
  assert.equal(existsSync(join(w.root, `ui/dist.${dead}.tmp`)), false);
  assert.equal(existsSync(join(w.root, `ui/dist.${process.ppid}.tmp`)), true);
});

test("the server's build is told from another of different code", async () => {
  const w = world();
  assert.equal(buildId(w.root, "server"), "");
  await w.make("server");
  const id = buildId(w.root, "server");
  await w.make("server");
  assert.equal(buildId(w.root, "server"), id);
  w.put("src/server.ts", "server two");
  await w.make("server");
  assert.notEqual(buildId(w.root, "server"), id);
});

// `readyToStart` takes a command that has finished, so the builds are made ready here beforehand.
test("a start builds what isn't current and puts it all in place together", async () => {
  const w = world();
  await w.make("page"); await w.make("server");
  const asked: Part[] = [], none: Part[] = [];
  assert.equal(readyToStart(w.root, ["page", "server"], (p) => { asked.push(p); return true; }), "ready");
  assert.deepEqual(asked, none, "both are current");
  w.put("ui/src/main.tsx", "two"); w.put("src/server.ts", "server two");
  await w.make("page", { next: true }); // by an update
  assert.equal(readyToStart(w.root, ["page", "server"], (p) => { asked.push(p); assert.equal(w.served(), "assets/main-one-hello.js", "not before the server is there too"); return false; }), "before");
  assert.deepEqual(asked, ["server"]);
  assert.equal(w.served(), "assets/main-one-hello.js", "the page stays with the server it was made with");
  assert.equal(w.read("dist/server.js"), "server one");
  await w.make("server", { next: true });
  assert.equal(readyToStart(w.root, ["page", "server"], () => assert.fail("both are waiting")), "ready");
  assert.equal(w.served(), "assets/main-two-hello.js");
  assert.equal(w.read("dist/server.js"), "server two");
});

test("with nothing built before, a build that fails leaves nothing to start", async () => {
  const w = world();
  await w.make("page");
  assert.equal(readyToStart(w.root, ["page", "server"], () => false), "none");
});

test("a build's list of what it read becomes files of the checkout", () => {
  const w = world();
  w.put("node_modules/pkg/index.js", "");
  assert.deepEqual(sourcesOf(w.root, [
    join(w.root, "ui/src/main.tsx"), `${join(w.root, "src/shared/words.ts")}?used`, "src/server.ts", "\0vite/preload.js",
    join(w.root, "node_modules/pkg/index.js"), join(w.root, "ui/src"), "", "not/there.ts",
  ]), ["src/server.ts", "src/shared/words.ts", "ui/src/main.tsx"]);
});
