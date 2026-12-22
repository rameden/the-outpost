// Mission control, reloading as you edit:  npm run ui
//
// Starts the camp server as usual, then Vite's dev server in front of it. Vite serves the page
// from ui/src (a saved change shows up in the open page without a refresh) and passes /api and
// /events through to the camp server. Open the link this prints: it carries a one-time sign-in
// code, which the page trades for the camp's key exactly as the built page does (and keeps for
// this address, so the next start needs no link). Vite adds nothing to the requests, so the dev
// server is no way around the key. The code is printed only to a terminal or the star chart, as
// the camp's own is (src/services/outposts/signin-print.service.ts); otherwise this prints the plain address.
//
// Only the page reloads. The camp server itself (src/) keeps running until you restart this, so
// an edit there doesn't cut off an expedition that's under way.
//
// `npm run ui:serve` is the other way to run it: the camp alone, serving the last build of the
// page (ui/dist) under its strict Content-Security-Policy, with no second server.

import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import { OUTPOST, readOutpost, withOutpost } from "../src/config/outpost.ts";
import { openDoor } from "../src/services/outposts/doors.service.ts";
import { SIGN_IN_LINK_ENV, printsSignInLink } from "../src/services/outposts/signin-print.service.ts";
import { readLines } from "../src/utils/lines.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// An outpost already running in this folder holds the port: said here, before anything is started
// beside it. (The camp server checks again for itself, and writes nothing until the port is its own.)
const campPort = Number(process.env.CAMP_PORT ?? OUTPOST.port);
const taken = await new Promise<boolean>((done) => {
  const s = createConnection({ host: "127.0.0.1", port: campPort });
  s.setTimeout(400);
  s.once("connect", () => { s.destroy(); done(true); });
  s.once("error", () => done(false));
  s.once("timeout", () => { s.destroy(); done(false); });
});
if (taken) {
  // (Another port is no way round it when that something is this outpost: one outpost runs one server, and the server refuses a second.)
  console.error(`💥 Something is already on port ${campPort}: most likely Outpost ${OUTPOST.name} itself, already running. Stop it first; another port won't start a second server for the same outpost. If it's another program, stop that, or set CAMP_PORT to a free port.`);
  process.exit(1);
}

// The camp server, with the environment this was started with (.env included). tsx is named by
// where it's installed, not by name: an outpost runs in a folder of its own, with no node_modules.
// The camp's output comes here through a pipe, so it's told to print its code when this would.
const showCode = printsSignInLink();
const campEnv = { ...process.env };
if (showCode) campEnv[SIGN_IN_LINK_ENV] = "1"; else delete campEnv[SIGN_IN_LINK_ENV];
const camp = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), join(ROOT, "src", "server.ts")], { env: campEnv, stdio: ["inherit", "pipe", "inherit"] });
let vite: ViteDevServer | null = null;
let starting = false;
let held: string[] | null = null; // what the camp says between its link and ours, kept so ours comes first
// The camp's links name its own port, where the last build is served: ours name Vite's.
const ours = (line: string) => (vite ? line.replace(/http:\/\/(?:127\.0\.0\.1|localhost):\d+\//g, `http://localhost:${vite.config.server.port}/`) : line);

// Pass the camp's output through a line at a time, except its own link: that one serves the
// last build, and two links are one too many. The live link is printed in its place.
readLines(camp.stdout, (line) => {
  const up = / is up: http:\/\/\S+/.test(line);
  if (!up || starting) { if (held) held.push(line); else process.stdout.write(ours(line) + "\n"); return; }
  starting = true; held = []; void startVite(line.match(/\/#k=([0-9a-f]+)/)?.[1] ?? null, line.match(/^(\S+)\s+Outpost /)?.[1] ?? "🏕️");
});

// sign: the camp's own mark at the start of its line (the pack's: 🏕️ for the Guild, the lead's emoji for another).
// code: the camp's sign-in code, or null when it printed its plain address (not a terminal).
async function startVite(code: string | null, sign: string) {
  try {
    vite = await createServer({
      configFile: join(ROOT, "ui", "vite.config.ts"),
      // The outpost's name in the page, as the camp server puts it there (src/config/outpost.ts).
      plugins: [{ name: "outpost-name", transformIndexHtml: (html) => withOutpost(html, readOutpost().name) }],
    });
    await vite.listen();
    // This page is the outpost's own, on a port of its own: the crews' browsers are kept out of it too.
    if (vite.config.server.port) openDoor({ port: vite.config.server.port, what: "page", name: OUTPOST.name });
    console.log(`${sign}  Outpost ${OUTPOST.name} is up: http://localhost:${vite.config.server.port}/${code ? `#k=${code}` : ""}`);
    console.log("   The page reloads as you edit ui/src.");
    for (const line of held ?? []) console.log(ours(line));
    held = null;
  } catch (e) {
    // Most often the port is taken (another `npm run ui`, or CAMP_UI_PORT pointing at something).
    for (const line of held ?? []) console.log(line);
    held = null;
    console.error(`\nCouldn't start the page's dev server: ${e instanceof Error ? e.message : String(e)}`);
    console.error("Set OUTPOST_UI_PORT to a free port, or run `npm run ui:serve` for the camp without live reload.\n");
    camp.kill("SIGTERM");
  }
}

async function shutDown(code: number) {
  await vite?.close();
  process.exit(code);
}
camp.on("exit", (code) => void shutDown(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { if (camp.exitCode === null) camp.kill(sig); else void shutDown(0); });
