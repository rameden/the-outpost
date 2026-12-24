// Which code a build is of, and how a new one takes its place (builds.service.ts), in made-up
// checkouts whose "build" writes a few files. What the real builds read is in tests/integration/builds.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { world } from "../../../tests/helpers/builds.ts";
import { buildId, builtAt, isBuilt, isLive, isReady, mixed, putInPlace, readyToStart, sourcesOf, type Part } from "./builds.service.ts";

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

// Linux dates files by a clock that runs a few milliseconds behind the one a program reads. Here it's
// the program's that is put ahead, so that a file is dated before the build began by it, every time.
test("a file changed while it was being built counts where the disk's time runs behind the clock", async (t) => {
  const w = world(), clock = Date.now;
  t.mock.method(Date, "now", () => clock() + 5_000);
  await w.make("page", { make: async (out) => { const read = await w.page(out); writeFileSync(join(w.root, "ui/src/main.tsx"), "one, edited"); return read; } });
  assert.equal(isLive(w.root, "page"), false);
  await w.make("page");
  assert.equal(isLive(w.root, "page"), true, "and the next build is of the code as it is");
});

test("a date still to come, from a clock that was wrong, doesn't make a build stale for good", async () => {
  const w = world();
  const ahead = new Date(Date.now() + 3_600_000);
  utimesSync(join(w.root, "ui/src/main.tsx"), ahead, ahead);
  await w.make("page");
  assert.equal(isLive(w.root, "page"), true);
});

test("a file changed while it was being built counts whatever date it has, once a build has been made of it", async () => {
  const w = world();
  await w.make("page");
  await w.make("page", { make: async (out) => { const read = await w.page(out); w.put("ui/src/main.tsx", "one, copied in with its old date"); return read; } });
  assert.equal(isLive(w.root, "page"), false);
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

// A swap stopped part-way, by a folder where one of its files goes.
test("the pages go in after everything they name", async () => {
  const w = world();
  await w.make("page");
  w.put("ui/src/main.tsx", "two");
  await w.make("page", { next: true });
  // (The script's place is taken, so the swap stops there.)
  mkdirSync(join(w.root, "ui/dist/assets/main-two-hello.js/taken"), { recursive: true });
  assert.throws(() => putInPlace(w.root, "page"));
  for (const page of ["index.html", "hub.html"]) assert.equal(w.read(`ui/dist/${page}`), "assets/main-one-hello.js", page);
  assert.equal(isLive(w.root, "page"), false, "and it isn't taken for a whole build");
});

test("a waiting build is moved by one start alone: it's under that one's own name before anything is put in place", async () => {
  const w = world();
  await w.make("page");
  w.put("ui/src/main.tsx", "two");
  await w.make("page", { next: true });
  mkdirSync(join(w.root, "ui/dist/assets/main-two-hello.js/taken"), { recursive: true });
  assert.throws(() => putInPlace(w.root, "page"));
  assert.equal(existsSync(join(w.root, "ui/dist.next")), false, "nobody else finds it");
  assert.equal(existsSync(join(w.root, `ui/dist.${process.pid}.tmp`)), true);
});

// (/dev/shm is a disk of its own on Linux; macOS has none to count on.)
for (const [where, at, skip] of [["elsewhere", undefined, false], ["on another disk", "/dev/shm", !existsSync("/dev/shm")]] as const)
  test(`a page folder that's a link to one ${where} is filled like any other`, { skip }, async () => {
    const w = world(), real = mkdtempSync(join(at ?? w.root, "served-"));
    symlinkSync(real, join(w.root, "ui/dist"));
    try {
      await w.make("page");
      w.put("ui/src/main.tsx", "two");
      await w.make("page", { next: true });
      putInPlace(w.root, "page");
      assert.equal(w.served(), "assets/main-two-hello.js");
      assert.equal(isLive(w.root, "page"), true);
      assert.deepEqual(readdirSync(join(real, "assets")).sort(), ["main-one-hello.js", "main-two-hello.js"]);
    } finally { rmSync(real, { recursive: true, force: true }); }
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

test("a start beside others leaves what they're running on in place, and builds nothing", async () => {
  const w = world(), never = () => assert.fail("nothing is built");
  await w.make("page"); await w.make("server");
  assert.equal(readyToStart(w.root, ["page", "server"], never, true), "ready", "it's current");
  w.put("ui/src/main.tsx", "two");
  await w.make("page", { next: true });
  assert.equal(readyToStart(w.root, ["page", "server"], never, true), "held");
  assert.equal(readyToStart(w.root, ["page"], never, true), "held");
  assert.equal(w.served(), "assets/main-one-hello.js");
  assert.equal(readyToStart(w.root, ["page"], never), "ready", "with nothing else up it goes in");
  assert.equal(w.served(), "assets/main-two-hello.js");
});

test("a page and a server of different code are told apart from two of the same", async () => {
  const w = world(), start = () => readyToStart(w.root, ["page", "server"], () => false);
  await w.make("page"); await w.make("server");
  assert.equal(start(), "ready");
  assert.equal(mixed(w.root), false);
  w.put("ui/src/main.tsx", "two"); w.put("src/server.ts", "server two");
  assert.equal(mixed(w.root), false, "both of before, and made together");
  await w.make("page"); // by a start from the source, or by hand
  assert.equal(mixed(w.root), true);
  w.put("ui/src/main.tsx", "three");
  assert.equal(mixed(w.root), true, "nor does an edit since make them a pair");
  await w.make("page"); await w.make("server");
  assert.equal(start(), "ready");
  assert.equal(mixed(w.root), false);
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
