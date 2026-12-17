// The soak's clock: loaded into the outpost's server with NODE_OPTIONS="--import <this file>", so
// the outpost reads the time from here and the soak can move it from outside, the way a machine's
// clock moves under a running process (an NTP correction, a wrong clock set right after a reboot).
//
// It moves Date: Date.now(), new Date() and Date() give the real time plus an offset that is read
// from the file SOAK_CLOCK names ({"offsetMs": n, "moves": [{"real": ms, "offsetMs": n}, …]}),
// looked at again at most every 200 ms. Timers (setTimeout, setInterval) and performance.now() run
// on the real clock, as they do on a machine whose wall clock is changed: a tick due in 30 seconds
// still comes 30 seconds later.
//
// And the file times the outpost reads. The file system stamps with the real clock, so without
// this a file written a second ago would look as old (or as new) as the offset, and anything that
// compares Date.now() with an mtime (a lock's age, a sweep by age, a watch job's "changed since")
// would misbehave only under the soak. A machine whose clock was moved stamps each file with the
// time its clock showed then: so stat, lstat and fstat give each time plus the offset that was in
// force when the real clock showed it (the file's `moves`, with no offset before the first; with no
// `moves` in the file, the changes this process has seen, its first offset counted from the start), and
// utimes takes a time on the outpost's clock back to the real one. Processes that don't load this
// file (gh, git, the shell) still see real times, as they would on the machine.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const file = process.env.SOAK_CLOCK;
if (file) {
  const { readFileSync, statSync } = fs; // the real ones, before they are wrapped below
  const Real = Date;
  const realNow = Real.now.bind(Real);
  let offset = 0, moves = [], kept = false, looked = 0, stamp = "";
  const read = () => {
    const at = realNow();
    if (at - looked < 200) return;
    looked = at;
    try {
      const st = statSync(file);
      const key = `${st.mtimeMs}:${st.size}`;
      if (key === stamp) return;
      stamp = key;
      const j = JSON.parse(readFileSync(file, "utf8"));
      const n = Number(j.offsetMs);
      if (Number.isFinite(n)) offset = n;
      if (Array.isArray(j.moves)) { moves = j.moves.filter((m) => Number.isFinite(m?.real) && Number.isFinite(m?.offsetMs)).sort((a, b) => a.real - b.real); kept = true; }
      // A file with the offset alone (written by hand, as the NUC runbook does): the moves this
      // process has seen, and the first offset it read for everything before it started.
      else if (!kept && Number.isFinite(n) && moves.at(-1)?.offsetMs !== n) moves.push({ real: moves.length ? at : 0, offsetMs: n });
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

  // ---------- File times ----------
  // The offset in force when the real clock showed `real`: the last move at or before it.
  const offsetAt = (real) => {
    let o = 0;
    for (const m of moves) { if (m.real <= real) o = m.offsetMs; else break; }
    return o;
  };
  // The real time a time on the outpost's clock was stamped at: the latest stretch it fits in (a
  // clock moved back shows the same times twice), or else by the offset now.
  const toReal = (shown) => {
    read();
    for (let i = moves.length - 1; i >= 0; i--) {
      const r = shown - moves[i].offsetMs, end = moves[i + 1]?.real ?? Infinity;
      if (r >= moves[i].real && r < end) return r;
    }
    return shown - offset;
  };
  const shift = (st) => {
    if (!st || typeof st.mtimeMs !== "number") return st; // bigint stats, or nothing: left as they are
    read();
    for (const k of ["atime", "mtime", "ctime", "birthtime"]) {
      const ms = st[`${k}Ms`];
      if (typeof ms !== "number" || !Number.isFinite(ms)) continue;
      const shown = ms + offsetAt(ms);
      try {
        st[`${k}Ms`] = shown;
        Object.defineProperty(st, k, { value: new Real(shown), writable: true, enumerable: true, configurable: true });
      } catch { /* a frozen one: left as it is */ }
    }
    return st;
  };
  const back = (t) => {
    const ms = t instanceof Real ? t.getTime() : typeof t === "string" ? Number(t) * 1000 : Number(t) * 1000;
    if (!Number.isFinite(ms)) return t;
    return toReal(ms) / 1000;
  };
  const wrapSync = (name) => { const f = fs[name]; if (f) fs[name] = function (...a) { return shift(f.apply(this, a)); }; };
  const wrapCb = (name) => {
    const f = fs[name];
    if (!f) return;
    fs[name] = function (...a) {
      const cb = a.at(-1);
      if (typeof cb !== "function") return f.apply(this, a);
      return f.apply(this, [...a.slice(0, -1), (err, st) => cb(err, err ? st : shift(st))]);
    };
  };
  const wrapPromise = (obj, name) => { const f = obj?.[name]; if (f) obj[name] = async function (...a) { return shift(await f.apply(this, a)); }; };
  for (const n of ["statSync", "lstatSync", "fstatSync"]) wrapSync(n);
  for (const n of ["stat", "lstat", "fstat"]) wrapCb(n);
  for (const n of ["stat", "lstat"]) wrapPromise(fs.promises, n);
  // Setting a file's times: the outpost's clock back to the real one the file system keeps.
  for (const n of ["utimesSync", "lutimesSync", "futimesSync"]) {
    const f = fs[n];
    if (f) fs[n] = function (p, at, mt, ...rest) { return f.call(this, p, back(at), back(mt), ...rest); };
  }
  for (const n of ["utimes", "lutimes", "futimes"]) {
    const f = fs[n];
    if (f) fs[n] = function (p, at, mt, ...rest) { return f.call(this, p, back(at), back(mt), ...rest); };
  }
  for (const n of ["utimes", "lutimes"]) {
    const f = fs.promises?.[n];
    if (f) fs.promises[n] = function (p, at, mt) { return f.call(this, p, back(at), back(mt)); };
  }
  syncBuiltinESMExports(); // so `import { statSync } from "node:fs"` gets these too
}
