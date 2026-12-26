// The real server, started for a test in a camp folder of the test's own.
//
// A test stops its server itself: in after(), or sooner when stopping is what it's checking. But
// after() never runs when the run is stopped or killed, or when the file fails while it's still
// setting up, and a server left like that keeps listening for as long as the machine is on. So
// the server is given a pipe for stdin, with the test holding the other end, and
// goes-with-the-test.ts is loaded ahead of it: when the test goes, however it goes, so does the
// server.

import { spawn, type ChildProcess } from "node:child_process";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { accessFrom } from "../../src/services/outposts/access.service.ts";
import { holdPort } from "./port.ts";
import { REPO } from "./sandbox.ts";

const GOES_WITH_THE_TEST = pathToFileURL(join(import.meta.dirname, "goes-with-the-test.ts")).href;
const TAKES_THE_HELD_PORT = pathToFileURL(join(import.meta.dirname, "takes-the-held-port.ts")).href;

const outpostsIn = (cwd: string, given: NodeJS.ProcessEnv) =>
  // (The outposts' folder is the test's own unless it says otherwise: a server leaves a note of its
  // port there as it starts, and reads what the others left, and neither is this machine's real one.)
  ({ ...given, OUTPOSTS_DIR: given.OUTPOSTS_DIR || join(cwd, "elsewhere", "outposts") });

// On the port the environment names (CAMP_PORT). For a test that means that port and no other: one
// that's held already, to see a second start find it taken (second-start.test.ts). Any other test
// wants startServerOnHeldPort.
export function startServer(cwd: string, given: NodeJS.ProcessEnv): ChildProcess {
  return spawn(process.execPath, ["--import", "tsx", "--import", GOES_WITH_THE_TEST, join(REPO, "src", "server.ts")], { cwd, env: outpostsIn(cwd, given), stdio: ["pipe", "pipe", "pipe"] });
}

// On a free port nothing else can take (./port.ts): the test listens on it first, on the address the
// server would (127.0.0.1, or the network's with CAMP_LAN), and hands the listening socket to the
// server as it starts (takes-the-held-port.ts), then lets go of its own copy. (On Linux a command
// the server runs gets a copy of that socket too, as it isn't closed on exec; the commands a test
// has it run are short, and an idle server runs none.)
// staysWithoutTheTest: its input ending doesn't end it (goes-with-the-test.ts is left out), for a test
// of what the server itself makes of that. Such a test ends it itself.
export async function startServerOnHeldPort(cwd: string, given: NodeJS.ProcessEnv, { staysWithoutTheTest = false } = {}): Promise<{ child: ChildProcess; port: number }> {
  const env = outpostsIn(cwd, given);
  const held = await holdPort(accessFrom(env, hostname(), networkInterfaces()).listen);
  try {
    const fd = (held.server as unknown as { _handle: { fd: number } })._handle.fd;
    const child = spawn(process.execPath, ["--import", "tsx", ...(staysWithoutTheTest ? [] : ["--import", GOES_WITH_THE_TEST]), "--import", TAKES_THE_HELD_PORT, join(REPO, "src", "server.ts")], {
      cwd, env: { ...env, CAMP_PORT: String(held.port), OUTPOST_TEST_LISTEN_FD: "3" }, stdio: ["pipe", "pipe", "pipe", fd],
    });
    return { child, port: held.port };
  } finally {
    held.server.close(); // (the server has its own copy now: this closes only the test's)
  }
}
