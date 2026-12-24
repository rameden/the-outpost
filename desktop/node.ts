// What the app runs the checkout's own scripts with: your Node, with tsx's loader in it, so that the
// process the app starts is the script's own. The star chart above all: the app's signals, its pid
// and the input the app holds open (keeping.ts) are then the chart's, with nothing in between.
//
// Not node_modules/.bin/tsx, which is a program of its own that runs Node as a child and passes on
// SIGINT and SIGTERM. Having passed one on, it gives the child some 60 ms to say it came, and kills
// it (SIGKILL) if it doesn't: a chart busy for a tenth of a second, or a machine that is, and the
// chart is gone with its outposts still running. It passes no SIGHUP on at all: it goes, and the
// chart stays.
//
// The app is Electron, so its own process.execPath is no Node. `node` is looked for on the PATH the
// script is given, which is where tsx's launcher finds it (#!/usr/bin/env node); opened from Finder
// that's your login shell's (shellpath.ts). With none there the start fails with noNode's line; one
// too old for --import (before 18.18; Outpost asks for 22 and up) says "bad option" and exits, and
// the app shows that.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/node.test.ts).

import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The command that runs a script of the checkout's, by its path from the root. (The loader goes by
// its address, not as "tsx": Node looks a bare name up from the working folder, and an address is
// the checkout's whatever that is.) Throws, saying what to do, when tsx isn't installed.
export function nodeRun(root: string, script: string, args: string[] = []): { command: string; args: string[] } {
  let loader: string;
  try { loader = createRequire(join(root, "package.json")).resolve("tsx"); } catch { throw new Error(`tsx isn't in ${join(root, "node_modules")}: run npm install first.`); }
  return { command: "node", args: ["--import", pathToFileURL(loader).href, script, ...args] };
}

// Why it didn't start, said plainly: no Node on the PATH is the one there's something to do about.
export function noNode(e: NodeJS.ErrnoException, path: string | undefined): Error {
  return e.code === "ENOENT" ? new Error(`Outpost runs on your own Node, and there's no node on the PATH: ${path || "(empty)"}`) : e;
}
