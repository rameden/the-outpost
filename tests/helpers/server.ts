// The real server, started for a test in a camp folder of the test's own.
//
// A test stops its server itself: in after(), or sooner when stopping is what it's checking. But
// after() never runs when the run is stopped or killed, or when the file fails while it's still
// setting up, and a server left like that keeps listening for as long as the machine is on. So
// the server is given a pipe for stdin, with the test holding the other end, and
// goes-with-the-test.ts is loaded ahead of it: when the test goes, however it goes, so does the
// server.

import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO } from "./sandbox.ts";

const GOES_WITH_THE_TEST = pathToFileURL(join(import.meta.dirname, "goes-with-the-test.ts")).href;

export function startServer(cwd: string, env: NodeJS.ProcessEnv): ChildProcess {
  return spawn(process.execPath, ["--import", "tsx", "--import", GOES_WITH_THE_TEST, join(REPO, "src", "server.ts")], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
}
