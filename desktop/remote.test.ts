import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCheck, afterToggle, chartPlan, forwardFailed, heldBy, LOCAL, OFF_WORLD, offWorldTitle, readRemote, remoteText, retryAfter, troubleLine, tunnelArgs, waitingLine, wantsTunnel, type Found } from "./remote.ts";

test("remote.json: on only when it says so; missing, broken or odd files leave remote mode off", () => {
  assert.deepEqual(readRemote(`{ "remote": true, "machine": "OP-NUC" }`), { on: true, machine: "OP-NUC" });
  assert.deepEqual(readRemote(`{ "remote": true }`), { on: true });
  assert.deepEqual(readRemote(`{ "remote": "yes" }`), LOCAL);
  assert.deepEqual(readRemote(`{ "remote": false, "machine": "  OP-NUC " }`), { on: false, machine: "OP-NUC" });
  for (const text of ["", "{", "null", "[]", "42", `{ "machine": 7 }`]) assert.equal(readRemote(text).on, false, text);
  // A long name is kept whole (it says whose storage the pages have) and cut short only where it's shown.
  const long = readRemote(`{ "remote": true, "machine": "${"x".repeat(200)}" }`);
  assert.equal(long.machine?.length, 200);
  assert.equal(waitingLine(long), `Waiting for the star chart on ${"x".repeat(39)}……`);
});

test("remote.json is written so it reads back the same, the machine's name kept when it's turned off", () => {
  for (const r of [{ on: true, machine: "OP-NUC" }, { on: false, machine: "OP-NUC" }, { on: true }, LOCAL]) {
    assert.deepEqual(readRemote(remoteText(r)), r);
  }
  assert.equal(remoteText({ on: false, machine: "OP-NUC" }), `{\n  "remote": false,\n  "machine": "OP-NUC"\n}\n`);
});

test("the chart: opened, started here or waited for, by what has its port", () => {
  const plans = (on: boolean) => Object.fromEntries((["nothing", "mute", "ours", "theirs", "unknown"] as Found[]).map((f) => [f, chartPlan({ on }, f)]));
  assert.deepEqual(plans(false), { nothing: "start", mute: "wait", ours: "open", theirs: "wait", unknown: "open" });
  assert.deepEqual(plans(true), { nothing: "wait", mute: "wait", ours: "wait", theirs: "open", unknown: "open" }); // never a chart of its own
});

test("the waiting window says what has the port, when something else does", () => {
  const nuc = { on: true, machine: "OP-NUC" };
  assert.match(heldBy(nuc, "ours", 4700)!.line, /this machine's own star chart/);
  assert.match(heldBy(nuc, "ours", 4700)!.detail, /port 4700, which the one on OP-NUC needs/);
  assert.match(heldBy(LOCAL, "theirs", 4700)!.detail, /isn't this checkout's.*turn on Star Chart on Another Machine/);
  assert.match(heldBy(LOCAL, "mute", 4700)!.detail, /isn't answering/);
  for (const f of ["nothing", "mute"] as const) assert.equal(heldBy(nuc, f, 4700), null, f); // waiting for the machine, as ever
  assert.equal(heldBy(LOCAL, "nothing", 4700), null);
});

test("the waiting window names the machine when it's known", () => {
  assert.equal(waitingLine({ on: true, machine: "OP-NUC" }), "Waiting for the star chart on OP-NUC…");
  assert.equal(waitingLine({ on: true }), "Waiting for the star chart…");
});

test("watching the port: only a change is news", () => {
  assert.equal(afterCheck(true, true), null);
  assert.equal(afterCheck(false, false), null);
  assert.equal(afterCheck(true, false), "lost");
  assert.equal(afterCheck(false, true), "back");
});

test("the tunnel: an alias from the file, and nothing ssh could read as an option", () => {
  assert.deepEqual(readRemote(`{ "remote": true, "machine": "OP-NUC", "tunnel": "op-nuc-pages" }`), { on: true, machine: "OP-NUC", tunnel: "op-nuc-pages" });
  for (const bad of ["-oProxyCommand=evil", "mae@op-nuc", "op-nuc:22", "op nuc", "", "a/b"]) {
    assert.equal(readRemote(JSON.stringify({ remote: true, tunnel: bad })).tunnel, undefined, bad);
  }
  const r = { on: true, machine: "OP-NUC", tunnel: "op-nuc-pages" };
  assert.deepEqual(readRemote(remoteText(r)), r);
  assert.deepEqual(readRemote(remoteText({ ...r, on: false })), { ...r, on: false }); // kept when turned off
});

test("the tunnel runs in remote mode with an alias, only while the chart doesn't answer", () => {
  const r = { on: true, tunnel: "op-nuc-pages" };
  assert.equal(wantsTunnel(r, false), true);
  assert.equal(wantsTunnel(r, true), false);           // a tunnel started by hand, already up: used as it is
  assert.equal(wantsTunnel({ on: true }, false), false); // no alias: only waits
  assert.equal(wantsTunnel({ ...r, on: false }, false), false);
  const args = tunnelArgs("op-nuc-pages");
  assert.equal(args.at(-1), "op-nuc-pages");
  for (const o of ["BatchMode=yes", "ExitOnForwardFailure=yes", "ServerAliveInterval=30", "ServerAliveCountMax=3"]) assert.ok(args.includes(o), o);
  assert.ok(args.includes("-N"));
});

test("the tunnel is started again later each time it goes, up to every 30s", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20].map(retryAfter), [2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  assert.equal(retryAfter(0), 2_000);
});

test("what ssh says, said plainly for the waiting window", () => {
  const r = { on: true, machine: "OP-NUC", tunnel: "op-nuc-pages" };
  assert.match(troubleLine("bind [127.0.0.1]:4700: Address already in use", r)!, /Another tunnel already holds/);
  assert.equal(forwardFailed("bind [127.0.0.1]:4700: Address already in use"), true); // half a forward: the app stops it
  assert.equal(forwardFailed("channel 3: open failed: connect failed: Connection refused"), false);
  assert.match(troubleLine("mae@192.168.4.91: Permission denied (publickey).", r)!, /^OP-NUC refused the key/);
  assert.match(troubleLine("ssh: connect to host 192.168.4.91 port 22: Operation timed out", r)!, /^OP-NUC isn't answering/);
  assert.match(troubleLine("ssh: connect to host 192.168.4.91 port 22: Host is down", r)!, /^OP-NUC isn't answering/);
  assert.match(troubleLine("ssh: Could not resolve hostname op-nuc: nodename nor servname provided, or not known", r)!, /No such host for ssh op-nuc-pages/);
  assert.match(troubleLine("channel 3: open failed: connect failed: Connection refused", r)!, /Is the star chart running on OP-NUC/);
  assert.equal(troubleLine("Warning: Permanently added '192.168.4.91' (ED25519) to the list of known hosts.", r), null);
  assert.equal(troubleLine("   ", r), null);
  assert.equal(troubleLine("x".repeat(400), r)!.length, 160);
  assert.match(troubleLine("ssh: connect to host x port 22: Connection refused", { on: true, tunnel: "op-nuc-pages" })!, /^op-nuc-pages isn't answering/);
});

test("the wording: contacting the machine through its alias, and the chart loaded from off world", () => {
  assert.equal(waitingLine({ on: true, machine: "OP-NUC", tunnel: "op-nuc-pages" }), "Contacting OP-NUC (ssh op-nuc-pages)…");
  assert.equal(waitingLine({ on: true, tunnel: "op-nuc-pages" }), "Contacting ssh op-nuc-pages…");
  assert.equal(OFF_WORLD, "Star Chart loaded from off world");
  assert.equal(offWorldTitle("Outposts"), "Outposts · Star Chart loaded from off world");
  assert.equal(offWorldTitle(" "), "Star Chart loaded from off world");
});

test("after remote mode is turned on or off: a box only when the change waits for the next start", () => {
  const idle = { waiting: false, ownChart: false, fromAfar: false, open: null, ownTunnel: false };
  const nuc = { on: true, machine: "OP-NUC" };
  // On, with the app's own chart up: it stays until the next start, and a restart is all it takes.
  const on = afterToggle(nuc, { ...idle, ownChart: true });
  assert.equal(on?.message, "Remote mode is on from the next start");
  assert.match(on?.detail ?? "", /on OP-NUC/);
  assert.equal(on?.restart, true);
  assert.match(afterToggle({ on: true }, { ...idle, ownChart: true })?.detail ?? "", /on the other machine/);
  // On, with a chart that was up already: a restart alone would find it there again.
  const ours = afterToggle(nuc, { ...idle, open: "ours" });
  assert.match(ours?.detail ?? "", /this machine's own.*Stop it.*on OP-NUC/);
  assert.equal(ours?.restart, false);
  const unknown = afterToggle(nuc, { ...idle, open: "unknown" });
  assert.match(unknown?.detail ?? "", /doesn't say whose it is/);
  assert.equal(unknown?.restart, false);
  // Off, with the windows on another machine's chart: a restart is enough when the tunnel is the app's.
  const afar = { ...idle, fromAfar: true, open: "theirs" as const };
  const off = afterToggle({ ...nuc, on: false }, { ...afar, ownTunnel: true });
  assert.equal(off?.message, "Remote mode is off from the next start");
  assert.equal(off?.restart, true);
  const byHand = afterToggle({ ...nuc, on: false }, afar);
  assert.match(byHand?.detail ?? "", /didn't start the tunnel.*stop that/);
  assert.equal(byHand?.restart, false);
  // Nothing to say: while waiting (the wait goes on by the new setting), no chart open yet, or back to how the windows are.
  assert.equal(afterToggle({ on: false }, { ...afar, waiting: true }), null);
  assert.equal(afterToggle({ on: true }, { ...idle, waiting: true, ownChart: true }), null);
  assert.equal(afterToggle({ on: true }, idle), null);
  assert.equal(afterToggle({ on: true }, afar), null);
  assert.equal(afterToggle({ on: false }, { ...idle, open: "ours" }), null);
  assert.equal(afterToggle({ on: false }, { ...idle, ownChart: true }), null);
});
