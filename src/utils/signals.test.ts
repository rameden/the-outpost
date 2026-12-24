// One Ctrl+C can reach a program as two or three signals; a second press a moment later is another ask.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { samePress, SAME_PRESS_MS } from "./signals.ts";

test("a signal inside the window, or while the first is still being seen to, is the same press", () => {
  assert.equal(samePress(null, 1_000_000), true);
  assert.equal(samePress(1000, 1000.3), true);
  assert.equal(samePress(1000, 1033), true, "the widest gap seen between one press's signals");
  assert.equal(samePress(1000, 1000 + SAME_PRESS_MS - 1), true);
  assert.equal(samePress(1000, 1000 + SAME_PRESS_MS), false);
});

/** A process that says "first" for a press, is busy with it for `busy` ms, says "seen to", and ends 130 on another. */
async function pressed(busy: number, press: (kill: (s?: NodeJS.Signals) => void, said: (text: string) => Promise<void>) => Promise<void>, endsItself = false) {
  const code = `
    import { onPress, endOnSignals } from ${JSON.stringify(new URL("./signals.ts", import.meta.url).href)};
    endOnSignals();
    const stay = setInterval(() => {}, 1000);
    onPress(["SIGINT", "SIGTERM"], (s) => { console.log("first " + s); const to = Date.now() + ${busy}; while (Date.now() < to); setImmediate(() => console.log("seen to")); }, () => process.exit(130));
    process.on("SIGUSR2", () => { clearInterval(stay); process.exit(0); });
    console.log("ready");`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  const ended = once(child, "exit");
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  const said = async (text: string) => { for (let i = 0; i < 1000 && !out.includes(text) && child.exitCode === null; i++) await wait(10); assert.ok(out.includes(text), `it said ${text}`); };
  try {
    await said("ready");
    await press((s = "SIGINT") => child.kill(s), said);
    await said("seen to");
    if (!endsItself) child.kill("SIGUSR2");
    const [status] = await ended;
    return { status, firsts: out.split("first ").length - 1 };
  } finally { child.kill("SIGKILL"); }
}

test("two signals 5 ms apart are one press, whichever signals they are", async () => {
  assert.deepEqual(await pressed(0, async (kill) => { kill(); await wait(5); kill(); await wait(100); }), { status: 0, firsts: 1 });
  assert.deepEqual(await pressed(0, async (kill) => { kill("SIGTERM"); await wait(5); kill("SIGINT"); await wait(100); }), { status: 0, firsts: 1 });
});

test("a repeat that waited while the first was slow to see to is still the same press", async () => {
  const busy = SAME_PRESS_MS + 300;
  assert.deepEqual(await pressed(busy, async (kill) => { kill(); await wait(50); kill(); await wait(busy + 100); }), { status: 0, firsts: 1 });
});

test("a second press once the window is over ends it now", async () => {
  assert.deepEqual(await pressed(0, async (kill, said) => {
    kill();
    await said("seen to"); // the window is counted from here, however slow the process was to get here
    await wait(SAME_PRESS_MS + 100);
    kill();
  }, true), { status: 130, firsts: 1 });
});
