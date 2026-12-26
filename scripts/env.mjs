// Loads a .env file from the camp folder, if there is one, before anything else starts.
// (An API key in .env is only needed for the API runtime; on a Claude subscription there's
// usually no .env at all, and that's fine: nothing is printed about it either way.)
// Values already set in your shell are kept as they are.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (existsSync(".env")) {
  try { process.loadEnvFile(".env"); }
  catch (e) { console.error(`Couldn't read .env: ${e.message}`); }
}

// Every setting read from the environment has an Outpost name too: OUTPOST_PORT is CAMP_PORT,
// OUTPOST_LAN is CAMP_LAN, and so on. The code reads the CAMP_ name, so an OUTPOST_ one is copied
// across here (and so reaches whatever this starts). A CAMP_ name that's set already wins: the star
// chart sets CAMP_PORT for each outpost it starts, and that has to hold.
for (const [name, value] of Object.entries(process.env)) {
  if (!name.startsWith("OUTPOST_") || value === undefined) continue;
  const old = "CAMP_" + name.slice("OUTPOST_".length);
  if (process.env[old] === undefined) process.env[old] = value;
}

// tsx reads the tsconfig.json of the folder it starts in, and an outpost's server and its watch
// start in the outpost's own folder (scripts/outpost.ts, watcher.service.ts) with this file ahead
// of tsx. The code's own tsconfig.json is the one that goes with the code, so tsx is told to read
// that one, and a tsconfig.json in an outpost's folder is never read at a start. One named in your
// shell or in .env is kept.
// That setting is for Outpost's own starts. A command the crew runs, and a shell in the Terminal
// pane, start in your projects, where tsx should read the project's own tsconfig.json as it does in
// your terminal. So this says, beside it, which one it named, and what starts those leaves both out
// (ownStartLeftOut in sandbox.service.ts). An Outpost process started from this one carries both on.
if (process.env.TSX_TSCONFIG_PATH === undefined) {
  process.env.TSX_TSCONFIG_PATH = fileURLToPath(new URL("../tsconfig.json", import.meta.url));
  process.env.CAMP_OWN_TSCONFIG = process.env.TSX_TSCONFIG_PATH;
}
