// A throwaway star chart, started the way the desktop app's is: the real one, through the same
// wiring `npm start` runs (keptHub in scripts/launch.ts) with the arguments the app gives it, on a
// free port, with its key and its notes in the temp folder it's given. It says where it is and its
// pid, and goes by itself after two minutes whatever else happens.  tests/integration/chart-keeping.test.ts
//
// Told SIGUSR2, it runs a command that prints, twice: once the way the chart runs a branch's build
// (read a line at a time), once inheriting the chart's own output, and notes how each went in
// printed.json.
//
// With KEPT_CHART_SLOW set, it has one outpost going (a stand-in on a port nothing listens on, that
// takes 3 seconds to stop and notes in stopped.txt that it got to the end) and is busy for the second
// after it says where it is, as a chart on a loaded machine can be: what it's told then waits.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runScript } from "../../scripts/branches.ts";
import { keptHub } from "../../scripts/launch.ts";

const [dir, ...args] = process.argv.slice(2);
if (!dir) throw new Error("kept-chart.ts takes a folder, then the chart's own arguments.");
const HERE = resolve(import.meta.dirname, "..", "..");
const SLOW_OUTPOST = `
  process.on("SIGTERM", () => setTimeout(() => { require("node:fs").writeFileSync(process.argv[1], "stopped"); process.exit(0); }, 3000));
  console.log("Sign in: http://localhost:4999/#k=0123abcd");
  setTimeout(() => process.exit(1), 30_000); // (should its chart be killed)`;
const { hub, watched } = keptHub(args, process.env, {
  port: 0, root: dir, keyFile: join(dir, ".chart-key"), againFile: join(dir, ".chart-again.json"), log: (s) => console.log(s), probe: async () => false,
  ...(process.env.KEPT_CHART_SLOW ? { spawnIt: (_o, _mode, stdio) => spawn(process.execPath, ["-e", SLOW_OUTPOST, join(dir, "stopped.txt")], { stdio }) } : {}),
});
setTimeout(() => process.exit(3), 120_000);
process.on("SIGUSR2", async () => {
  const prints = join("..", "tests", "fixtures", "prints.mjs"); // (runScript looks in scripts/)
  const lines: string[] = [];
  const how = async (show?: (line: string) => void) => { try { await runScript(HERE, prints, [], undefined, show); return "ok"; } catch (e) { return e instanceof Error ? e.message : String(e); } };
  const read = await how((line) => { lines.push(line); console.log(`[prints] ${line}`); });
  writeFileSync(join(dir, "printed.json"), JSON.stringify({ read, lines, inherited: await how() }));
});
const url = await hub.listen();
if (process.env.KEPT_CHART_SLOW) {
  const at = join(dir, "outposts", "slow");
  mkdirSync(join(at, "camp"), { recursive: true });
  await hub.launch({ name: "slow", dir: at, port: 47_990 });
}
console.log(`CHART ${url} ${process.pid} ${watched ? "watched" : "unwatched"}`);
if (process.env.KEPT_CHART_SLOW) { const by = Date.now() + 1000; while (Date.now() < by); }
