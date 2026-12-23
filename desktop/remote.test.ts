import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCheck, afterToggle, chartPlan, forwardFailed, LOCAL, OFF_WORLD, offWorldTitle, readRemote, remoteText, retryAfter, troubleLine, tunnelArgs, waitingLine, wantsTunnel } from "./remote.ts";

test("remote.json: on only when it says so; missing, broken or odd files leave remote mode off", () => {
  assert.deepEqual(readRemote(`{ "remote": true, "machine": "OP-NUC" }`), { on: true, machine: "OP-NUC" });
  assert.deepEqual(readRemote(`{ "remote": true }`), { on: true });
  assert.deepEqual(readRemote(`{ "remote": "yes" }`), LOCAL);
  assert.deepEqual(readRemote(`{ "remote": false, "machine": "  OP-NUC " }`), { on: false, machine: "OP-NUC" });
  for (const text of ["", "{", "null", "[]", "42", `{ "machine": 7 }`]) assert.equal(readRemote(text).on, false, text);
  assert.equal(readRemote(`{ "remote": true, "machine": "${"x".repeat(200)}" }`).machine?.length, 40);
});

test("remote.json is written so it reads back the same, the machine's name kept when it's turned off", () => {
  for (const r of [{ on: true, machine: "OP-NUC" }, { on: false, machine: "OP-NUC" }, { on: true }, LOCAL]) {
    assert.deepEqual(readRemote(remoteText(r)), r);
  }
  assert.equal(remoteText({ on: false, machine: "OP-NUC" }), `{\n  "remote": false,\n  "machine": "OP-NUC"\n}\n`);
});

test("the chart: opened when its port answers; otherwise started here, or waited for in remote mode", () => {
  assert.equal(chartPlan(LOCAL, true), "open");
  assert.equal(chartPlan({ on: true }, true), "open");
  assert.equal(chartPlan(LOCAL, false), "start");
  assert.equal(chartPlan({ on: true, machine: "OP-NUC" }, false), "wait"); // never a chart of its own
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

test("after remote mode is turned on or off: a restart is offered only when the change waits for the next start", () => {
  const idle = { waiting: false, ownChart: false, fromAfar: false, open: true };
  // On, with the app's own chart up: it stays until the next start.
  const on = afterToggle({ on: true, machine: "OP-NUC" }, { ...idle, ownChart: true });
  assert.equal(on?.message, "Remote mode is on from the next start");
  assert.match(on?.detail ?? "", /on OP-NUC/);
  assert.match(afterToggle({ on: true }, { ...idle, ownChart: true })?.detail ?? "", /on the other machine/);
  // Off, with the windows on another machine's chart: they stay on it until the next start.
  assert.equal(afterToggle({ on: false, machine: "OP-NUC" }, { ...idle, fromAfar: true })?.message, "Remote mode is off from the next start");
  // On, with a chart that was up already: taken as this machine's until the next start, so the box says to stop one that is.
  const already = afterToggle({ on: true, machine: "OP-NUC" }, idle);
  assert.equal(already?.message, "Remote mode is on from the next start");
  assert.match(already?.detail ?? "", /stop it first.*on OP-NUC/);
  // Nothing to wait for: off while waiting (the wait ends at once), no chart open yet, or back to how the windows are.
  assert.equal(afterToggle({ on: false }, { ...idle, waiting: true, fromAfar: true }), null);
  assert.equal(afterToggle({ on: true }, { ...idle, waiting: true, ownChart: true }), null);
  assert.equal(afterToggle({ on: true }, { ...idle, open: false }), null);
  assert.equal(afterToggle({ on: true }, { ...idle, fromAfar: true }), null);
  assert.equal(afterToggle({ on: false }, idle), null);
  assert.equal(afterToggle({ on: false }, { ...idle, ownChart: true }), null);
});
