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

export function startServer(cwd: string, given: NodeJS.ProcessEnv): ChildProcess {
  // (The outposts' folder is the test's own unless it says otherwise: a server leaves a note of its
  // port there as it starts, and reads what the others left, and neither is this machine's real one.)
  const env = { ...given, OUTPOSTS_DIR: given.OUTPOSTS_DIR || join(cwd, "elsewhere", "outposts") };
  return spawn(process.execPath, ["--import", "tsx", "--import", GOES_WITH_THE_TEST, join(REPO, "src", "server.ts")], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
}
