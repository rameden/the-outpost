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
// remote.json. If that's lost, it's settled again the same way.

import { createHash } from "node:crypto";
import type { Remote } from "./remote.ts";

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

// The Electron partition a side's windows are given, kept on disk between starts ("persist:");
// undefined is the default session. A machine's name can be anything, and the partition names a
// folder, so it goes in as a short hash of it.
export function partitionOf(side: Side, keeper: Side): string | undefined {
  if (side === keeper) return undefined;
  const name = side.startsWith(`${AFAR}:`) ? side.slice(AFAR.length + 1) : "";
  return `persist:${name ? `${AFAR}-${createHash("sha256").update(name).digest("hex").slice(0, 12)}` : side}`;
}
