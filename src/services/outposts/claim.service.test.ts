// One server per outpost (claim.service.ts): two starts held at the same point, claims left behind
// by processes that are gone, and a holder that's coming up or closing.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimOutpost, holderOf, holds, readClaim, releaseClaim, tryClaim, type Claim } from "./claim.service.ts";
import { processStart } from "../../utils/procstart.ts";

const AT = { port: 4999, host: "127.0.0.1" };
const outpost = () => { const dir = mkdtempSync(join(tmpdir(), "outpost-claim-")); mkdirSync(join(dir, "camp")); return dir; };
const fileIn = (dir: string) => join(dir, "camp", ".server.json");
const folder = (file: string) => { const s = statSync(join(file, "..")); return `${s.dev}:${s.ino}`; };
const write = (file: string, c: Partial<Claim>) => writeFileSync(file, JSON.stringify({ pid: process.pid, start: processStart(process.pid), folder: folder(file), ...AT, ...c }));

// Another process that asks for a claim when told to, says what came of it, and stays until told to go.
const ASKER = `
  import { tryClaim, releaseClaim } from ${JSON.stringify(new URL("./claim.service.ts", import.meta.url).href)};
  import { createInterface } from "node:readline";
  const file = process.argv[1];
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (line === "ask") { process.stdout.write("asking\\n"); const by = tryClaim(file, { port: Number(process.argv[2]), host: "127.0.0.1" }); process.stdout.write((by ? "held by " + by.pid : "mine") + "\\n"); }
    if (line === "go") { releaseClaim(file); process.exit(0); }
  }).on("close", () => process.exit(0)); // (the test is gone)
  process.stdout.write("ready\\n");
`;
function asker(file: string, port = 4999) {
  const child: ChildProcess = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", ASKER, file, String(port)], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  return { child, pid: child.pid!, says: async () => (await lines.next()).value as string, tell: (s: string) => child.stdin!.write(s + "\n"), end: async (how?: NodeJS.Signals) => { if (child.exitCode !== null || child.signalCode) return; const gone = once(child, "exit"); if (how) child.kill(how); else child.stdin!.write("go\n"); await gone; } };
}

test("two starts held at the same point: one has the outpost, and the other is told who", async () => {
  const file = fileIn(outpost());
  const [a, b] = [asker(file), asker(file)];
  try {
    assert.deepEqual([await a.says(), await b.says()], ["ready", "ready"]);
    // The lock the look and the claim are made under, held here while both arrive at it.
    writeFileSync(`${file}.lock`, `${process.pid} the-test\n`);
    a.tell("ask"); b.tell("ask");
    assert.deepEqual([await a.says(), await b.says()], ["asking", "asking"]);
    rmSync(`${file}.lock`);
    const said = [await a.says(), await b.says()];
    const won = said[0] === "mine" ? a : b;
    assert.deepEqual([...said].sort(), [`held by ${won.pid}`, "mine"]);
    assert.equal(readClaim(file)?.pid, won.pid);
  } finally { await Promise.all([a.end(), b.end()]); }
  assert.equal(existsSync(file), false); // let go by the one that had it
});

test("a start that was waiting its turn looks again: a claim made meanwhile is seen", async () => {
  const file = fileIn(outpost());
  const a = asker(file);
  try {
    await a.says();
    writeFileSync(`${file}.lock`, `${process.pid} the-test\n`);
    a.tell("ask");
    await a.says();
    write(file, {});
    rmSync(`${file}.lock`);
    assert.equal(await a.says(), `held by ${process.pid}`);
  } finally { await a.end(); }
  assert.equal(readClaim(file)?.pid, process.pid); // and not let go by one it never belonged to
});

test("a claim left by a server that was killed holds nothing", async () => {
  const file = fileIn(outpost());
  const a = asker(file);
  await a.says(); a.tell("ask"); await a.says();
  assert.equal(await a.says(), "mine");
  assert.equal(tryClaim(file, AT)?.pid, a.pid);
  await a.end("SIGKILL");
  assert.equal(readClaim(file)?.pid, a.pid); // still on file
  assert.equal(tryClaim(file, AT), null);
  assert.equal(readClaim(file)?.pid, process.pid);
});

test("nor does one whose pid is somebody else's now, one of the folder it was copied from, or one that can't be read", async () => {
  const dir = outpost(), file = fileIn(dir);
  const a = asker(file); // a live process that isn't this one
  try {
    await a.says();
    write(file, { pid: a.pid, start: processStart(a.pid) });
    assert.equal(tryClaim(file, AT)?.pid, a.pid); // as it stands, it's held

    const copy = mkdtempSync(join(tmpdir(), "outpost-claim-copy-"));
    cpSync(dir, copy, { recursive: true });
    assert.equal(tryClaim(fileIn(copy), AT), null);

    write(file, { pid: a.pid, start: "some other start" });
    assert.equal(tryClaim(file, AT), null);
    for (const junk of ["", "{", "null", "[]", '{"pid":-1}', '{"pid":"1"}']) { writeFileSync(file, junk); assert.equal(tryClaim(file, AT), null, junk); }
  } finally { await a.end(); }
});

test("a holder whose start can't be read is taken at its pid", () => {
  const file = fileIn(outpost());
  write(file, {});
  assert.equal(holds(readClaim(file)!, file, () => null), true);
  assert.equal(holds({ ...readClaim(file)!, start: null }, file), true);
});

test("a holder that answers turns the start away at once; one that's closing is waited for", async () => {
  const file = fileIn(outpost());
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const a = asker(file, port);
  try {
    await a.says(); a.tell("ask"); await a.says(); await a.says();
    const other = await claimOutpost(file, AT, { waiting: () => assert.fail("it answers: nothing to wait for") });
    assert.deepEqual([other?.by.pid, other?.by.port, other?.up], [a.pid, port, true]);

    // Its port shut, the process still there: it goes while the start waits, which then has it.
    const got = await claimOutpost(file, AT, { up: async () => false, waiting: () => void a.end() });
    assert.equal(got, null);
    assert.equal(readClaim(file)?.pid, process.pid);
  } finally { server.close(); await a.end(); }
});

test("a holder that neither answers nor goes is named, and keeps its claim", async () => {
  const file = fileIn(outpost());
  const a = asker(file);
  try {
    await a.says(); a.tell("ask"); await a.says(); await a.says();
    const other = await claimOutpost(file, AT, { up: async () => false, settleMs: 0 });
    assert.deepEqual([other?.by.pid, other?.up], [a.pid, false]);
    assert.equal(readClaim(file)?.pid, a.pid);
  } finally { await a.end(); }
});

test("a claim that can't be made at all doesn't stop the outpost, and says so", async () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost-claim-"));
  writeFileSync(join(dir, "camp"), "not a folder");
  const said: string[] = [];
  assert.equal(await claimOutpost(fileIn(dir), AT, { warn: (s) => said.push(s) }), null);
  assert.equal(said.length, 1);
  releaseClaim(fileIn(dir)); // and letting go of nothing is nothing
  assert.equal(readFileSync(join(dir, "camp"), "utf8"), "not a folder");
});

test("where a claim can't be written, one that's there still holds the outpost", { skip: process.getuid?.() === 0 && "root writes anywhere" }, async () => {
  const file = fileIn(outpost());
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    write(file, { pid: other.pid!, start: processStart(other.pid!) });
    chmodSync(join(file, ".."), 0o500);
    const said: string[] = [];
    const warn = (s: string) => { said.push(s); };
    assert.equal(holderOf(file)?.pid, other.pid);
    assert.deepEqual(await claimOutpost(file, AT, { up: async () => true, warn }).then((r) => [r?.by.pid, r?.up]), [other.pid, true]);
    assert.deepEqual(await claimOutpost(file, AT, { settleMs: 0, up: async () => false, warn }).then((r) => [r?.by.pid, r?.up]), [other.pid, false]);
    assert.deepEqual(said, []);
    // Gone: nobody has it, and the outpost starts without a claim.
    const gone = once(other, "exit");
    other.kill("SIGKILL");
    await gone;
    assert.equal(await claimOutpost(file, AT, { up: async () => false, warn }), null);
    assert.equal(said.length, 1);
  } finally { other.kill("SIGKILL"); chmodSync(join(file, ".."), 0o700); }
});
