// Run an outpost's scheduled jobs in the background on macOS, even when the outpost is closed.
//   npm run watch:install              Mae's (this checkout): checks for due jobs every minute
//   npm run watch:install -- Work      the same for Outpost Work (any name `npm run outpost` lists)
//   npm run watch:uninstall [-- Work]  stop and remove that one; the others stay
//
// Each outpost gets a launchd agent of its own (~/Library/LaunchAgents/<label>.plist; the label
// and the rest are worked out in src/services/jobs/watcher.service.ts) that runs the watch once a minute in that
// outpost's folder. Output goes to that outpost's camp/watch.log. While the outpost is open, the
// background run stands by (they share the outpost's camp/scheduler.lock).
// Jobs use your Claude login, so Claude Code needs to be signed in for your user.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { find, outposts } from "./outpost.ts";
import { DEFAULT_NAME } from "../src/config/outpost.ts";
import { OLD_MAE_LABELS, isMae, plistPath, sh, watchAgent, watchCommand, watchLabels, watchPlist } from "../src/services/jobs/watcher.service.ts";

const domain = `gui/${process.getuid?.() ?? 501}`;

function launchctl(...args: string[]): boolean {
  try { execFileSync("launchctl", args, { stdio: "pipe" }); return true; } catch { return false; }
}

const quoted = (name: string) => (name.includes(" ") ? `"${name}"` : name);

function install(o: { name: string; dir: string }) {
  const agent = watchAgent(o.dir, import.meta.resolve("tsx"));
  const plist = plistPath(agent.label);
  mkdirSync(dirname(plist), { recursive: true });
  mkdirSync(join(o.dir, "camp"), { recursive: true });
  writeFileSync(plist, watchPlist(agent));
  // Mae's earlier labels give way to the one just written.
  if (isMae(o.dir)) for (const old of OLD_MAE_LABELS.map((l) => plistPath(l))) if (existsSync(old)) { launchctl("bootout", domain, old); rmSync(old, { force: true }); }
  launchctl("bootout", domain, plist); // replace an earlier install of this one
  if (!launchctl("bootstrap", domain, plist)) {
    console.log(`Wrote ${plist}, but couldn't start it. Try: launchctl bootstrap ${domain} ${sh(plist)}`);
    process.exit(1);
  }
  const more = isMae(o.dir) ? "" : ` -- ${quoted(o.name)}`;
  console.log(`⏰ Installed for Outpost ${o.name}. Its due jobs now run in the background every minute, while it's closed too.\n   Log: ${agent.log}\n   Remove it with: npm run watch:uninstall${more}`);
}

function uninstall(o: { name: string; dir: string }) {
  const installed = watchLabels(o.dir).map((l) => plistPath(l)).filter((p) => existsSync(p));
  if (!installed.length) return console.log(`Outpost ${o.name} has no background watcher installed.`);
  for (const p of installed) { launchctl("bootout", domain, p); rmSync(p, { force: true }); }
  console.log(`Removed Outpost ${o.name}'s background watcher. Its jobs run only while it's open (or \`npm run watch\` is).`);
}

const args = process.argv.slice(2);
const name = args.filter((a) => !a.startsWith("--")).join(" ") || DEFAULT_NAME;
const o = args.some((a) => !a.startsWith("--")) ? find(name) : outposts()[0]; // no name: Mae, this checkout
if (!o) {
  console.error(`No outpost called ${name}. These are: ${outposts().map((x) => x.name).join(", ")}.`);
  process.exit(1);
}

if (process.platform !== "darwin") {
  const run = watchCommand(o.dir, import.meta.resolve("tsx"));
  console.log(process.platform === "win32"
    ? `This installer is for macOS. On Windows, have Task Scheduler run Outpost ${o.name}'s jobs every few minutes, with this in a Git Bash shell:\n  ${run}`
    : `This installer is for macOS. On Linux, have cron or a systemd timer run Outpost ${o.name}'s jobs every minute:\n  ${run}`);
  process.exit(1);
}
if (args.includes("--uninstall")) uninstall(o);
else install(o);
