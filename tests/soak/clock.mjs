// The soak's clock: loaded into the outpost's server with NODE_OPTIONS="--import <this file>", so
// the outpost reads the time from here and the soak can move it from outside, the way a machine's
// clock moves under a running process (an NTP correction, a wrong clock set right after a reboot).
//
// It moves Date only: Date.now(), new Date() and Date() give the real time plus an offset that
// is read from the file SOAK_CLOCK names ({"offsetMs": n}), looked at again at most every 200 ms.
// Timers (setTimeout, setInterval) and performance.now() run on the real clock, as they do on a
// machine whose wall clock is changed: a tick due in 30 seconds still comes 30 seconds later.
//
// What it can't move: the times the file system stamps (a file's mtime is the real clock's), and
// the clock of any process that doesn't load this file (gh, git, the shell). Where the outpost
// compares a file's mtime with Date.now(), a big offset reads as the file being that much older
// or newer. tests/soak/soak.ts sets the mtime of what it changes to the outpost's time for that reason.

import { readFileSync, statSync } from "node:fs";

const file = process.env.SOAK_CLOCK;
if (file) {
  const Real = Date;
  const realNow = Real.now.bind(Real);
  let offset = 0, looked = 0, stamp = "";
  const read = () => {
    const at = realNow();
    if (at - looked < 200) return;
    looked = at;
    try {
      const st = statSync(file);
      const key = `${st.mtimeMs}:${st.size}`;
      if (key === stamp) return;
      stamp = key;
      const n = Number(JSON.parse(readFileSync(file, "utf8")).offsetMs);
      if (Number.isFinite(n)) offset = n;
    } catch { /* no file, or half-written: keep the offset there was */ }
  };
  const now = () => { read(); return realNow() + offset; };
  function SoakDate(...args) {
    if (!new.target) return new Real(now()).toString();
    return args.length ? new Real(...args) : new Real(now());
  }
  SoakDate.prototype = Real.prototype;
  SoakDate.now = now;
  SoakDate.parse = Real.parse;
  SoakDate.UTC = Real.UTC;
  Object.defineProperty(SoakDate, "name", { value: "Date" });
  globalThis.Date = SoakDate;
  read();
}
