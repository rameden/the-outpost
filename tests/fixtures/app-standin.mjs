// A stand-in for the desktop app, for the test that kills it: it starts a chart exactly as
// desktop/main.ts does (through tsx's own launcher, holding the chart's input and reading what it
// prints), passes on what the chart says, and then just sits there.
import { spawn } from "node:child_process";

const [tsx, chart, dir] = process.argv.slice(2);
const child = spawn(tsx, [chart, dir, "--no-open", "--in-app"], { stdio: ["pipe", "pipe", "pipe"] });
child.stdin.on("error", () => {});
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
child.on("exit", (code) => process.exit(code ?? 1));
setInterval(() => {}, 1000);
