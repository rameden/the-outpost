// A throwaway star chart, started the way the desktop app's is (--in-app): the real one
// (startHub in scripts/launch.ts) reading its input for the app going (watchApp), on a free port,
// with its key and its notes in the temp folder it's given. It says where it is and its pid, and
// goes by itself after two minutes whatever else happens.  tests/integration/chart-keeping.test.ts
import { join } from "node:path";
import { RESTART_EXIT, startHub, watchApp } from "../../scripts/launch.ts";

const dir = process.argv[2];
if (!dir) throw new Error("kept-chart.ts takes a folder.");
let closing = false;
const end = (code: number) => { if (closing) return; closing = true; void hub.close().then(() => process.exit(code)); };
const hub = startHub({
  port: 0, root: dir, keyFile: join(dir, ".chart-key"), againFile: join(dir, ".chart-again.json"),
  keeper: "app", restart: () => end(RESTART_EXIT), log: (s) => console.log(s), probe: async () => false,
});
const watched = watchApp(hub);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => end(0));
setTimeout(() => process.exit(3), 120_000);
const url = await hub.listen();
console.log(`CHART ${url} ${process.pid} ${watched ? "watched" : "unwatched"}`);
