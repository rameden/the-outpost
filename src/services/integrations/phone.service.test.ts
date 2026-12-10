// The phone bridge's wait between polls: it listens for "stop" only while it's waiting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("phone");
const { sleep, ntfyOrigin } = await import("./phone.service.ts");

test("the ntfy server is taken as an origin, and anything more or less than one is refused", () => {
  assert.equal(ntfyOrigin("https://ntfy.sh"), "https://ntfy.sh");
  assert.equal(ntfyOrigin(" https://ntfy.sh/ "), "https://ntfy.sh");
  assert.equal(ntfyOrigin("http://192.168.1.20:8080"), "http://192.168.1.20:8080"); // your own, at home
  assert.equal(ntfyOrigin("https://NTFY.Example.com"), "https://ntfy.example.com");
  assert.equal(ntfyOrigin("http://[::1]:2586"), "http://[::1]:2586");
  for (const bad of ["", "ntfy.sh", "ftp://ntfy.sh", "file:///etc/passwd", "javascript:alert(1)", "https://", "https://ntfy.sh/topic", "https://ntfy.sh?x=1", "https://ntfy.sh#x",
    "https://user:pw@ntfy.sh", "https://@ntfy.sh", "https:\\\\ntfy.sh", "https:/ntfy.sh", "https://ntfy .sh", "https://ntfy.sh//"]) {
    assert.equal(ntfyOrigin(bad), null, bad);
  }
});

test("waiting between polls leaves no listener behind, however many times it's done, and stopping ends the wait at once", async () => {
  const stop = new AbortController();
  for (let i = 0; i < 50; i++) await sleep(1, stop.signal);
  assert.equal(getEventListeners(stop.signal, "abort").length, 0);

  const began = Date.now();
  const waiting = sleep(60_000, stop.signal);
  assert.equal(getEventListeners(stop.signal, "abort").length, 1);
  stop.abort();
  await waiting;
  assert.ok(Date.now() - began < 1_000);
  await sleep(60_000, stop.signal); // already stopped: no wait at all
  assert.ok(Date.now() - began < 1_000);
});
