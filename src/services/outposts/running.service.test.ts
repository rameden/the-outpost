// What `npm run stop` finds to stop (running.service.ts), against throwaway folders and stand-in
// processes on spare ports. Nothing here is signalled: each stand-in ends when its input closes.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { serversRunning } from "./running.service.ts";

const fileIn = (dir: string) => join(dir, "camp", ".server.json");
function outpost(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-running-"));
  mkdirSync(join(dir, "camp"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A port nothing listens on.
async function spare(): Promise<number> {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address() as AddressInfo;
  s.close(); await once(s, "close");
  return port;
}

// A stand-in server: it takes the claim on a folder, listens, or both, then says so and waits.
const STAND_IN = `
  import { createServer } from "node:net";
  import { tryClaim } from ${JSON.stringify(new URL("./claim.service.ts", import.meta.url).href)};
  const [file, port, listens] = process.argv.slice(1);
  if (file) tryClaim(file, { port: Number(port), host: "127.0.0.1" });
  if (listens) await new Promise((up) => createServer().listen(Number(port), "127.0.0.1", up));
  process.stdin.on("end", () => process.exit(0)).resume();
  console.log("ready");
`;
async function standIn(t: TestContext, o: { file?: string; port: number; listens?: boolean }) {
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", STAND_IN, o.file ?? "", String(o.port), o.listens ? "yes" : ""], { stdio: ["pipe", "pipe", "inherit"] });
  const gone = once(child, "exit");
  const end = async () => { child.stdin.end(); await gone; };
  t.after(end);
  const [said] = await Promise.race([once(createInterface({ input: child.stdout }), "line"), gone.then(() => ["it ended"])]);
  assert.equal(said, "ready");
  return { pid: child.pid!, up: () => child.exitCode === null && child.signalCode === null, end };
}

test("the chart and an outpost are found by their ports, and left running", async (t) => {
  const [hub, port] = [await spare(), await spare()];
  const dir = outpost(t);
  const chart = await standIn(t, { port: hub, listens: true });
  const server = await standIn(t, { file: fileIn(dir), port, listens: true });
  assert.deepEqual([...serversRunning(hub, [{ name: "Alpha", dir, port }])], [[chart.pid, `the star chart (:${hub})`], [server.pid, `Alpha (:${port})`]]);
  assert.ok(chart.up() && server.up());
});

test("an outpost that isn't listening yet, or listens on another port than it's set to, is found by its claim", async (t) => {
  const [hub, set, other] = [await spare(), await spare(), await spare()];
  const [a, b] = [outpost(t), outpost(t)];
  const coming = await standIn(t, { file: fileIn(a), port: set });
  const moved = await standIn(t, { file: fileIn(b), port: other, listens: true });
  const found = serversRunning(hub, [{ name: "Alpha", dir: a, port: set }, { name: "Beta", dir: b, port: set }]);
  assert.deepEqual([...found], [[coming.pid, `Alpha (:${set})`], [moved.pid, `Beta (:${other})`]]);
  assert.ok(coming.up() && moved.up());
});

test("a claim that can't be trusted finds nothing: its process gone, its start another's, or no start at all", async (t) => {
  const [hub, port] = [await spare(), await spare()];
  const dir = outpost(t);
  const look = () => [...serversRunning(hub, [{ name: "Alpha", dir, port }])];
  const server = await standIn(t, { file: fileIn(dir), port });
  const claim = JSON.parse(readFileSync(fileIn(dir), "utf8"));
  assert.deepEqual(look(), [[server.pid, `Alpha (:${port})`]]);
  writeFileSync(fileIn(dir), JSON.stringify({ ...claim, start: "another start" }));
  assert.deepEqual(look(), []);
  writeFileSync(fileIn(dir), JSON.stringify({ ...claim, start: undefined }));
  assert.deepEqual(look(), []);
  await server.end();
  writeFileSync(fileIn(dir), JSON.stringify(claim));
  assert.deepEqual(look(), []);
});
