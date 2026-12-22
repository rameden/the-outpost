// The servers running for the star chart and its outposts, for `npm run stop` (scripts/stop-all.ts).
// Only looked for here: nothing in this file signals a process.
//
// An outpost's server is found by the port it's set to and by the claim it holds on its folder
// (claim.service.ts), so one that isn't listening yet, or listens on another port, is found too.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { campFile } from "../../config/paths.ts";
import { holderOf } from "./claim.service.ts";

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8" }).stdout ?? "";
const isNode = (pid: number) => /\bnode\b|tsx/.test(run("ps", ["-o", "command=", "-p", String(pid)]));

// What listens on a port, if it's node (so nothing else that happens to hold the port is touched).
const nodeOn = (port: number): number[] =>
  run("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]).split("\n").filter(Boolean).map(Number).filter(isNode);

// Each server's pid, and what it is.
export function serversRunning(hubPort: number, places: Array<{ name: string; dir: string; port: number }>): Map<number, string> {
  const found = new Map<number, string>();
  for (const pid of nodeOn(hubPort)) found.set(pid, `the star chart (:${hubPort})`);
  for (const o of places) {
    for (const pid of nodeOn(o.port)) found.set(pid, `${o.name} (:${o.port})`);
    const has = holderOf(join(o.dir, campFile(".server.json")));
    // (A claim with no start time could name a process that only got the same pid since.)
    if (has?.start && !found.has(has.pid) && isNode(has.pid)) found.set(has.pid, `${o.name} (:${has.port})`);
  }
  return found;
}
