// A stand-in for the desktop app, for the tests that kill it or have it stop its chart: it starts a
// chart as desktop/main.ts does (with the command it's given, which is desktop/node.ts's, holding
// the chart's input and reading what it prints), passes on what the chart says, and then just sits
// there. Told SIGUSR2, it stops the chart as the app does when it quits (SIGTERM to its child), and
// goes when the chart has.
import { spawn } from "node:child_process";

const [command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
child.stdin.on("error", () => {});
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
console.log(`CHILD ${child.pid}`);
process.on("SIGUSR2", () => child.kill("SIGTERM"));
child.on("exit", (code, signal) => { console.log(`CHILD ENDED ${signal ?? code}`); process.exitCode = code ?? 1; clearInterval(sitting); });
const sitting = setInterval(() => {}, 1000);
