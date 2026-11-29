// The phone bridge's wait between polls: it listens for "stop" only while it's waiting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("phone");
const { sleep } = await import("./phone.service.ts");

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
