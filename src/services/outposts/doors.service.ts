// The doors into the outposts that are open only while something runs, at a port nobody could
// know beforehand: the star chart (HUB_PORT may be anything, and an outpost it didn't start isn't
// told where it is), the page a dev server puts in front of an outpost (npm run ui), and an
// outpost's own server (one started on a port of its own choosing, CAMP_PORT, is at a port its
// folder doesn't say, and the first outpost's folder isn't in the outposts' folder at all).
//
// Whoever opens one leaves a note of it in the outposts' folder (.doors/<port>.json: its pid and
// what it is) and takes the note away when it stops. The crew's browser is kept out of every door
// with a note whose process is still running (address.service.ts). A note is all this is: nothing
// is refused or let in because of it but the crew's own tabs.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { outpostsHome } from "../../config/outpost.js";

export type Door = { port: number; what: "chart" | "page" | "outpost"; name?: string };

const folder = (home: string) => join(home, ".doors");
const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } // (there, and someone else's)
};

// Say a door is open, for as long as this process runs. Answers with the way to say it has shut.
// It never throws: a note that can't be written leaves the door as it was before there were notes.
export function openDoor(door: Door, home = outpostsHome(), pid = process.pid): () => void {
  if (!Number.isInteger(door.port) || door.port < 1 || door.port > 65535) return () => {};
  const file = join(folder(home), `${door.port}.json`);
  try {
    mkdirSync(folder(home), { recursive: true });
    writeFileSync(file, JSON.stringify({ pid, what: door.what, ...(door.name ? { name: door.name.slice(0, 80) } : {}), at: Date.now() }));
  } catch { return () => {}; }
  let shut = false;
  const close = () => {
    if (shut) return;
    shut = true;
    try { if (JSON.parse(readFileSync(file, "utf8")).pid === pid) rmSync(file, { force: true }); } catch { /* gone already, or someone else's now */ }
  };
  process.once("exit", close);
  return close;
}

// The doors that are open now.
export function openDoors(home = outpostsHome()): Door[] {
  const out: Door[] = [];
  let names: string[];
  try { names = readdirSync(folder(home)); } catch { return out; }
  for (const n of names) {
    const m = /^(\d{1,5})\.json$/.exec(n);
    if (!m) continue;
    try {
      const note = JSON.parse(readFileSync(join(folder(home), n), "utf8")) as { pid?: unknown; what?: unknown; name?: unknown };
      if (typeof note.pid !== "number" || !alive(note.pid)) continue;
      if (note.what !== "chart" && note.what !== "page" && note.what !== "outpost") continue;
      out.push({ port: Number(m[1]), what: note.what, ...(typeof note.name === "string" ? { name: note.name.slice(0, 80) } : {}) });
    } catch { /* half-written, or not a note */ }
  }
  return out;
}
