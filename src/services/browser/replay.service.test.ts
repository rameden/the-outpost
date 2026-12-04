// Replaying a bug report in a real headless Chrome, on the little app in tests/helpers/recorder-app.ts:
// whether the bug happened again or where behaviour diverged, what a step won't be done to, and
// how a replay ends. A report from outside, and the sites it may act on, is replay-outside.test.ts.
// Skipped where no Chrome is installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { server, origin, until, click, steps, pilot, freshTab, recordSaveFails, handMade, closePilot, inPilot, NO_CHROME, b, rec, replayReport, replayText, loadReport, saved } from "../../../tests/helpers/recorder-app.ts";

test("replay: the same failure again is a reproduction; fixed, it isn't; a changed page diverges at the step it changed", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  if (!saved.plain) await recordSaveFails(await freshTab(t, "/app"));
  const r = loadReport(saved.plain)!;
  const asked: string[] = [];
  const again = await replayReport(pilot, r, { gate: async (what) => { asked.push(what); return undefined; } });
  assert.equal(again.stopped, undefined);
  assert.deepEqual(again.steps.map((s) => s.ok), [true, true, true, true]);
  assert.equal(again.steps[3].said, "found by role and name");
  assert.deepEqual(again.reproduced, ["POST /api/save → 500 Internal Server Error", "Console error: Save failed with 500"]);
  assert.equal(JSON.parse(server.posted.at(-1)!).name, "Grace", "it typed what was recorded");
  assert.deepEqual(asked, ['Click textbox "Name"', 'Type "Grace" into textbox "Name"', 'Click button "Save"'], "each acting step goes by the gate; opening a page doesn't");
  assert.match(replayText(r, again), /✓ 4\. Click button "Save" — found by role and name\n\nReproduced: every step went through/);
  assert.ok(b.browserState().tabs.some((t) => t.crew?.id === "wizard"), "in a tab of their own");

  server.fixed = true;
  const fixed = await replayReport(pilot, r);
  assert.deepEqual([fixed.stopped, fixed.reproduced.length, fixed.missing.length], [undefined, 0, 2]);
  assert.match(replayText(r, fixed), /Not reproduced: every step went through/);

  // Renamed, the button is still found where it was, and the replay says it's a guess.
  server.renamed = true;
  const renamed = await replayReport(pilot, r);
  assert.equal(renamed.stopped, undefined);
  assert.match(renamed.steps[3].said!, /^found only by its CSS path: nothing there is button "Save" any more/);

  server.removed = true;
  const changed = await replayReport(pilot, r);
  assert.deepEqual([changed.stopped?.kind, changed.stopped?.n], ["diverged", 4]);
  assert.match(replayText(r, changed), /✗ 4\. Click button "Save"[^\n]*\n\nBehaviour diverged at step 4: button "Save" isn't on the page/);

  const refused = await replayReport(pilot, r, { gate: async () => "The user didn't allow it." });
  assert.deepEqual([refused.stopped?.kind, refused.stopped?.n, refused.steps.filter((s) => s.ok).length], ["refused", 2, 1]);
});

test("replay: a click that goes to its page late isn't a divergence, things inside web components are found where they were recorded, and the tab is the recording's size meanwhile", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/start");
  const { send, viewport } = await b.tabDriver(tab);
  await rec.startRecording(tab);
  // (Clicked at once: the start's picture and this click's are due together, and are taken one
  // after the other. Taken at once they left Chrome's scale wrong, and after the next page every
  // click landed at twice its coordinates: the click on the field below would miss it.)
  await click(tab, 100, 70); // Go: the page changes 1.2 seconds on
  await steps(2);
  // (The components are there once the page calls itself Parts.)
  for (let i = 0; ; i++) {
    const at = (await send("Runtime.evaluate", { expression: "location.pathname + ' ' + document.title", returnByValue: true }).catch(() => null))?.result?.value;
    if (at === "/parts Parts") break;
    assert.ok(i < 200, `waited for the components: ${at}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  await click(tab, 100, 60); // the field, two shadow roots down
  await steps(3);
  await b.inputTab(tab, { kind: "text", text: "Tea" });
  await steps(4);
  // (A select's own menu isn't a thing a click at a point chooses from: it's set as a page's own menu would set it.)
  await send("Runtime.evaluate", { expression: `(() => { const s = document.querySelector("#one").shadowRoot.querySelector("x-inner").shadowRoot.querySelector("select"); s.value = "cold"; s.dispatchEvent(new Event("input", { bubbles: true, composed: true })); s.dispatchEvent(new Event("change", { bubbles: true })); })()` });
  await steps(5);
  await click(tab, 100, 230); // Add, in the component (the page's own Add is lower down)
  await steps(6);
  await until("the item added", () => server.added.length === 1);
  const made = await rec.stopRecording(tab, { title: "Adding in a component" });
  const r = loadReport(made!.id)!;

  assert.deepEqual(r.steps.map((s) => s.kind), ["navigate", "click", "click", "type", "select", "click"], "a choice in a component's select is heard, once");
  const inside = r.steps.slice(2).map((s) => (s as any).target as { css: string; hosts?: string[]; role?: string; name?: string });
  assert.deepEqual(inside.map((l) => [l.hosts, l.css]), [[["#one", "x-inner"], "input"], [["#one", "x-inner"], "input"], [["#one", "x-inner"], "select"], [["#one", "x-inner"], "button"]], "each with the hosts it's inside, and its path within the last of them");
  assert.deepEqual([inside[3].role, inside[3].name, (r.steps[1] as any).target.hosts], ["button", "Add", undefined]);
  assert.equal(JSON.parse(server.added[0]).wide, viewport.width);

  // Replayed at another size than the tab's, by a crew member with no tab yet.
  for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id);
  const small = { ...r, viewport: { width: 640, height: 500, scale: 1 } };
  const again = await replayReport(pilot, small);
  assert.equal(again.stopped, undefined, JSON.stringify(again.stopped));
  assert.deepEqual(again.steps.map((s) => [s.ok, s.said]), [[true, undefined], ...Array(5).fill([true, "found by role and name"])]);
  assert.deepEqual([server.added.length, server.light], [2, 0], "the component's Add was clicked, not the page's own");
  assert.deepEqual(JSON.parse(server.added[1]), { item: "Tea", kind: "cold", wide: 640, loadedAt: 640 }, "typed and chosen in the component, on a page that loaded at the recording's size");
  const width = async () => (await (await b.crewDriver(pilot)).send("Runtime.evaluate", { expression: "innerWidth", returnByValue: true })).result.value;
  assert.equal(await width(), viewport.width, "and the tab has its own size back");

  // A report from before hosts were kept, or a component that's somewhere else now: found by what
  // it is and said to be a guess, and never by a css path that's another thing's out of its root.
  const bare = { ...r, steps: r.steps.map((s) => ("target" in s && s.target ? { ...s, target: { ...s.target, hosts: undefined } } : s)) } as typeof r;
  const guessed = await replayReport(pilot, bare, { until: 4 });
  assert.equal(guessed.stopped, undefined, JSON.stringify(guessed.stopped));
  assert.match(guessed.steps[3].said!, /^found by role and name, but not in the part of the page the recording had it in \(it's inside a component now, or the recording didn't say which\): this may not be the same thing$/);
  const pathOnly = { ...r, steps: r.steps.map((s) => (s.n === 6 ? { ...s, target: { tag: "button", css: "button", hosts: ["#gone"] } } : s)) } as typeof r;
  const lost = await replayReport(pilot, pathOnly);
  assert.deepEqual([lost.stopped?.kind, lost.stopped?.n, server.light], ["diverged", 6, 0], "the page's own button, at that css path, isn't clicked in its place");

  // Somewhere else for good is still a divergence, said once it's been waited for.
  const elsewhere = { ...r, steps: r.steps.map((s) => (s.n >= 3 ? { ...s, url: `${origin}/other` } : s)) } as typeof r;
  const diverged = await replayReport(pilot, elsewhere, { until: 2 });
  assert.deepEqual([diverged.stopped?.kind, diverged.stopped?.n], ["diverged", 2]);
  assert.match(diverged.stopped!.why, /After it the page is at \S+\/parts; in the recording it was at \S+\/other\./);
});

test("replay: a step isn't done to a thing that's hidden, disabled or under something else, and what was to be typed never goes to whatever had the keyboard", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const loads = server.acts, light = server.light;
  const at = (css: string, tag = "input") => ({ tag, css });
  // Typed into a field that's there and hidden: before, the text went into the field that had the keyboard and the step was a ✓.
  const gone = await replayReport(pilot, handMade([{ kind: "type", target: at("#gone"), text: "Ada" }]));
  assert.deepEqual([gone.stopped?.n, gone.stopped?.kind, gone.steps.map((x) => x.ok)], [2, "diverged", [true, false]]);
  assert.match(gone.stopped!.why, /is on the page but isn't showing, so nothing was typed\.$/);
  assert.deepEqual(await inPilot("[document.getElementById('other').value, document.getElementById('gone').value]"), ["", ""], "nothing was typed anywhere");
  assert.equal(server.acts, loads + 1, "and a crew member with no tab has the first page opened once, not twice");
  const off = await replayReport(pilot, handMade([{ kind: "type", target: at("#off"), text: "Ada" }]));
  assert.match(off.stopped!.why, /doesn't take the keyboard \(it may be disabled\), so nothing was typed\.$/);
  assert.deepEqual(await inPilot("[document.getElementById('other').value, document.getElementById('off').value]"), ["", ""]);
  // Chosen in a select, a key pressed at, and scrolled: none is done to what isn't showing.
  const pick = await replayReport(pilot, handMade([{ kind: "select", target: at("#pick", "select"), value: "b", option: "b" }]));
  assert.deepEqual([pick.stopped?.kind, /isn't showing, so nothing was chosen in it\.$/.test(pick.stopped!.why), await inPilot("document.getElementById('pick').value")], ["diverged", true, "a"]);
  const key = await replayReport(pilot, handMade([{ kind: "key", key: "x", code: "KeyX", modifiers: [], target: at("#gone") }]));
  assert.deepEqual([key.stopped?.kind, /isn't showing, so the key wasn't pressed\.$/.test(key.stopped!.why), await inPilot("document.getElementById('other').value")], ["diverged", true, ""]);
  const scroll = await replayReport(pilot, handMade([{ kind: "scroll", x: 0, y: 100, target: at("#list", "div") }]));
  assert.deepEqual([scroll.stopped?.kind, /isn't showing, so it couldn't be scrolled\.$/.test(scroll.stopped!.why)], ["diverged", true]);

  // A button with something in front of it: before, the click landed on what was in front and the step was a ✓.
  const under = await replayReport(pilot, handMade([{ kind: "click", target: at("#under", "button"), x: 100, y: 120 }]));
  assert.deepEqual([under.stopped?.n, under.stopped?.kind], [2, "diverged"]);
  assert.match(under.stopped!.why, /is showing, but something else on the page \(<div>\) is in front of it, so a click wouldn't reach it\.$/);
  assert.deepEqual([await inPilot("window.overClicked === true"), server.light], [false, light], "nothing was clicked");
  // A click that would land on a part of the thing is a click on it.
  const fine = await replayReport(pilot, handMade([{ kind: "click", target: at("#fine", "button"), x: 100, y: 220 }, { kind: "type", target: at("#other"), text: "Ada" }]));
  assert.equal(fine.stopped, undefined, JSON.stringify(fine.stopped));
  assert.deepEqual([server.light, await inPilot("document.getElementById('other').value")], [light + 1, "Ada"]);
});

test("replay: a key is pressed at the thing it was pressed at, given the keyboard first, and not at all if that doesn't take it", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const x = (target: object) => ({ kind: "key", key: "x", code: "KeyX", modifiers: [], target });
  // The page gives another field the keyboard as it loads. Before, the key went to that one and the step was a ✓.
  const at = await replayReport(pilot, handMade([x({ tag: "input", css: "#second" })]));
  assert.equal(at.stopped, undefined, JSON.stringify(at.stopped));
  assert.deepEqual(await inPilot(`[document.getElementById("other").value, document.getElementById("second").value]`), ["", "x"]);
  // A thing that's showing and can't have the keyboard: the key isn't pressed.
  const not = await replayReport(pilot, handMade([x({ tag: "div", css: "#label" })]));
  assert.deepEqual([not.stopped?.n, not.stopped?.kind], [2, "diverged"], JSON.stringify(not.stopped));
  assert.match(not.stopped!.why, /doesn't have the keyboard and didn't take it, so the key wasn't pressed/);
  assert.deepEqual(await inPilot(`[document.getElementById("other").value, document.getElementById("second").value]`), ["", ""]);
});

test("replay: stopped with a click on its way, it waits for the click to land and says the step was done, so picking up doesn't click twice", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const report = handMade([{ kind: "click", target: { tag: "button", css: "#hold" }, x: 100, y: 20 }], "/held");
  const run = async (land?: number) => {
    const stop = new AbortController(), held = server.held;
    const going = replayReport(pilot, report, { signal: stop.signal, ...(land ? { limits: { land } } : {}) });
    await until("the click to be on its way", () => server.held === held + 1);
    stop.abort();
    return going;
  };
  const light = server.light;
  const got = await run();
  // Before, it answered "stopped" at once, at step 2 with nothing said of it, and the click landed after: replayed from step 2, a second click.
  assert.deepEqual([got.stopped?.n, got.stopped?.ran, got.cut], [2, "yes", true], JSON.stringify(got.stopped));
  assert.match(got.stopped!.why, /^The replay was stopped\. This step had been done by then: to go on, replay from step 3\.$/);
  assert.deepEqual(got.steps.map((s) => [s.n, s.ok]), [[1, true], [2, false]]);
  await until("the click's own request", () => server.light === light + 1);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(server.light, light + 1, "one click");
  // A click that hasn't landed when the waiting is over: it isn't said to have been done, or not to have been.
  const lost = await run(150);
  assert.deepEqual([lost.stopped?.n, lost.stopped?.ran, lost.cut], [2, "unknown", true], JSON.stringify(lost.stopped));
  assert.match(lost.stopped!.why, /Whether this step was done can't be told/);
  await until("that click's request", () => server.light === light + 2);
});

test("replay: it ends. A step that doesn't finish stops it, and so do its steps taking too long in all, the run being stopped and the tab being closed", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const stuck = handMade([{ kind: "click", target: { tag: "button", css: "#fine" }, x: 0, y: 0 }], "/slow");
  const timed = async (o: Parameters<typeof replayReport>[2]) => { const t = Date.now(); const got = await replayReport(pilot, stuck, o); return { got, took: Date.now() - t }; };
  // The page never comes: before, each of these waited its ten seconds out and went on to the next step.
  const step = await timed({ limits: { step: 800 } });
  assert.deepEqual([step.got.stopped?.n, step.got.stopped?.kind, step.got.cut, step.took < 6000], [1, "failed", true, true], JSON.stringify(step));
  assert.match(step.got.stopped!.why, /^This step hadn't finished after 1 seconds, so the replay stopped[^\n]* This step hadn't been done: to go on, replay from this step\.$/);
  assert.equal(step.got.stopped!.ran, "no");
  const slow = server.slow;
  const whole = await timed({ limits: { whole: -1 } });
  assert.deepEqual([whole.got.stopped?.n, whole.got.cut, server.slow], [1, true, slow], "nothing more is done once its time is up");
  assert.match(whole.got.stopped!.why, /which is as long as a replay may run, so it stopped\. This step hadn't been done: to go on, replay from this step\.$/);

  const stop = new AbortController();
  setTimeout(() => stop.abort(), 500);
  const stopped = await timed({ signal: stop.signal });
  assert.deepEqual([stopped.got.stopped?.why.slice(0, 23), stopped.got.cut, stopped.took < 6000], ["The replay was stopped.", true, true], JSON.stringify(stopped));
  const before = server.slow;
  const never = await timed({ signal: stop.signal });
  assert.deepEqual([never.got.stopped?.why.slice(0, 23), never.got.stopped?.ran, server.slow], ["The replay was stopped.", "no", before], "stopped already: nothing is opened");

  setTimeout(() => void closePilot(), 500);
  const closed = await timed({});
  assert.deepEqual([closed.got.stopped?.why.slice(0, 42), closed.got.cut, closed.took < 6000], ["The tab was closed, so the replay stopped.", true, true], JSON.stringify(closed));

  // Waiting to be told a step may be done isn't the step taking long.
  const light = server.light;
  const patient = await replayReport(pilot, handMade([{ kind: "click", target: { tag: "button", css: "#fine" }, x: 100, y: 220 }]), { limits: { step: 4000 }, gate: async () => { await new Promise((r) => setTimeout(r, 4500)); return undefined; } });
  assert.deepEqual([patient.stopped, patient.cut, server.light], [undefined, undefined, light + 1]);
});

test("replay: at the end the tab has the size the browser has it down as then, not the size it had at the start", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  await b.crewOpen(pilot, `${origin}/acts`);
  const tab = b.crewPage(pilot.id)!.id;
  const was = (await b.tabDriver(tab)).viewport;
  const report = handMade([{ kind: "click", target: { tag: "button", css: "#fine" }, x: 100, y: 220 }], "/acts", { width: 640, height: 500, scale: 1 });
  let during = 0;
  // Partway through, the crew member's turn at the tab ends and the panel is made smaller: the tab takes that size there and then.
  const got = await replayReport(pilot, report, { gate: async () => {
    during = await inPilot("innerWidth");
    b.crewDone(pilot.id);
    await b.resizeTab(tab, was.width - 120, was.height - 60, was.scale);
    return undefined;
  } });
  assert.equal(got.stopped, undefined, JSON.stringify(got.stopped));
  assert.equal(during, 640, "the recording's size while it's replayed");
  assert.deepEqual([(await b.tabDriver(tab)).viewport.width, await inPilot("[innerWidth, innerHeight]")], [was.width - 120, [was.width - 120, was.height - 60]], "the size the panel asked for meanwhile, not the one from before the replay");
  // A resize asked for while the crew member has the tab is held, and the tab takes it when they let go.
  await replayReport(pilot, report, { gate: async () => { await b.resizeTab(tab, was.width - 200, was.height - 60, was.scale); return undefined; } });
  assert.equal(await inPilot("innerWidth"), was.width - 120, "put back as the browser has it");
  b.crewDone(pilot.id);
  await until("the held size to be applied", async () => (await (await b.tabDriver(tab)).send("Runtime.evaluate", { expression: "innerWidth", returnByValue: true })).result.value === was.width - 200 || undefined);
});
