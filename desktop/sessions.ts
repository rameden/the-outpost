// Whose storage a window has: this machine's pages and another machine's (remote mode, remote.ts)
// are kept apart. No Electron here, so node --test runs it; main.ts does what it says.
//
// Through the tunnel another machine's outposts have the addresses this machine's own have
// (localhost, the same ports), and a browser keeps what a page stores by its address. In one
// Electron session the two would share it: each would be handed the other's sign-in key, calendar
// and tickets, unsent messages and page settings. So each side has a session of its own, and so
// has each other machine, since two of those are as much alike.
//
// Which side a window is on is settled when the chart is opened and holds until the app starts
// again, as the chart does. A window a page opens has the session of that page (main.ts).
//
// The app had only its default session at first, with everything stored so far in it. The side
// that's open the first time the app runs with this keeps that session, so nobody is signed out
// and nothing goes back to how it came; any other side starts with an empty one of its own, once.
// Nothing is copied across: what's stored is a mix of both sides', keys included, and which is
// whose can't be told. Which side kept it is written in the app's own sessions.json, beside
// remote.json, and only a side that file names is given the default session (settle).
//
// The setting alone doesn't say whose chart is on the port: with remote mode on it may be this
// machine's own, still up, and with it off another machine's, through a tunnel started by hand. So
// the chart is asked which it is before anything is settled (whoseChart, and remote.ts chartPlan).

import { createHash } from "node:crypto";
import type { Found, Remote } from "./remote.ts";

// The id a chart has from its key, and its page carries (<meta name="chart-id">):
// src/services/outposts/hub.service.ts's chartId, written again here because importing it would
// bring the server's own files into the app's bundle (sessions.test.ts holds the two alike).
export const chartIdOf = (key: string): string => createHash("sha256").update(`star-chart:${key}`).digest("hex").slice(0, 12);
export const chartIdIn = (page: string): string | null => /<meta name="chart-id" content="([0-9a-f]{6,64})">/.exec(page)?.[1] ?? null;

// Whose the chart that answered is, from its page and the id of this checkout's own: null when
// this checkout has never had a chart (no key was ever made, so none of its own can be up), and
// undefined when that can't be told (its key can't be read). It tells charts apart and proves
// nothing: anyone who can see the page can read its id.
export function whoseChart(page: string, here: string | null | undefined): Found {
  const id = chartIdIn(page);
  if (!id || here === undefined) return "unknown";
  return id === here ? "ours" : "theirs";
}

// "here", or another machine's: "afar:op-nuc", or just "afar" when remote.json names none.
export type Side = string;
export const HERE: Side = "here";
const AFAR = "afar";

// The machine goes by what you call it, then by the tunnel's alias: the way to a machine may change
// (another alias, a tunnel started by hand) while it's the same machine. A new name in remote.json
// is a new machine, with a session of its own.
export function sideOf(fromAfar: boolean, r: Remote): Side {
  if (!fromAfar) return HERE;
  const name = (r.machine ?? r.tunnel ?? "").trim().toLowerCase();
  return name ? `${AFAR}:${name}` : AFAR;
}

// sessions.json: the side that kept the default session, or null when it doesn't say.
export function readKeeper(text: string): Side | null {
  try {
    const said = (JSON.parse(text) as { default?: unknown } | null)?.default;
    return typeof said === "string" && (said === HERE || said === AFAR || said.startsWith(`${AFAR}:`)) ? said : null;
  } catch { return null; }
}

export const keeperText = (side: Side) => `${JSON.stringify({ default: side }, null, 2)}\n`;

// The Electron partition of a side's own, kept on disk between starts ("persist:"). A machine's
// name can be anything, and the partition names a folder, so it goes in as a short hash of it.
export function ownPartition(side: Side): string {
  const name = side.startsWith(`${AFAR}:`) ? side.slice(AFAR.length + 1) : "";
  return `persist:${name ? `${AFAR}-${createHash("sha256").update(name).digest("hex").slice(0, 12)}` : side}`;
}
// The folder it's kept in, under the app's own.
export const partitionFolder = (partition: string): string[] => ["Partitions", partition.replace(/^persist:/, "")];

// sessions.json as it was found: its text, not there, or there and not readable.
export type KeeperFile = { text: string } | "missing" | "unreadable";

// Which partition a side's windows are given (undefined is the default session), and whether to
// write down that this side keeps the default one: `keep`, the first time. When it can't be
// written, or the file is there and doesn't say, the side gets a session of its own: that may ask
// it to sign in again, where the default one could hand it another machine's. The file gone from
// where there was one is settled again, except for a side that has a session of its own already
// (`hasOwn`), which can't be the one that kept the default.
export function settle(side: Side, file: KeeperFile, hasOwn: boolean): { partition: string | undefined; keep: boolean; unsaid: boolean } {
  const own = ownPartition(side);
  if (file === "missing") return { partition: hasOwn ? own : undefined, keep: !hasOwn, unsaid: false };
  const keeper = file === "unreadable" ? null : readKeeper(file.text);
  return { partition: keeper === side ? undefined : own, keep: false, unsaid: !keeper };
}
