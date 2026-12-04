// Recording a bug report against a real headless Chrome, on a little app served by this test
// (tests/helpers/recorder-app.ts): what you do becomes steps with locators and pictures, and a
// password never reaches the report. Replaying it is replay.service.test.ts and
// replay-outside.test.ts, apart so the three run side by side.
// Skipped where no Chrome is installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { server, origin, until, click, steps, pilot, freshTab, blockSaving, recordSaveFails, NO_CHROME, b, rec, replayReport, loadReport, REPORTS_DIR, saved } from "../../../tests/helpers/recorder-app.ts";

test("recording: clicks and typing become steps with locators and pictures, and a password is never kept", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/app?pw");
  assert.deepEqual(await rec.startRecording(tab).then((r) => [r.tab, r.steps]), [tab, 1], "it starts with the page it's on");
  assert.equal(b.browserState().recording?.tab, tab, "and the browser's state says so");
  await assert.rejects(rec.startRecording(tab), (e: any) => e.status === 409);

  await click(tab, 100, 60);
  await steps(2);
  await b.inputTab(tab, { kind: "text", text: "Ad" });
  await b.inputTab(tab, { kind: "text", text: "a" });
  await steps(3);
  await click(tab, 100, 150);
  await steps(4);
  await b.inputTab(tab, { kind: "text", text: "s3cret-pass" });
  await steps(5);
  rec.noteRecording(tab, "about to save", false);
  await click(tab, 100, 230);
  await steps(7);
  await until("the save to fail", () => b.consoleOf(tab).some((l) => /Save failed/.test(l.text)));
  rec.noteRecording(tab, "", true);
  assert.throws(() => rec.noteRecording(tab, "  ", false), (e: any) => e.status === 400);

  const made = await rec.stopRecording(tab, { actual: "Save says Not saved", expected: "It says Saved" });
  assert.ok(made);
  assert.equal(b.browserState().recording, undefined);
  const r = loadReport(made.id)!;
  assert.deepEqual(r.steps.map((s) => s.kind), ["navigate", "click", "type", "click", "type", "note", "click", "note"]);
  const [, c1, t1, , t2, , c3, wrong] = r.steps as any[];
  assert.deepEqual([c1.target.role, c1.target.name, c1.target.label, c1.target.css], ["textbox", "Name", "Name", "#name"]);
  assert.deepEqual([t1.text, t1.masked], ["Ada", undefined], "typing is one step, holding what the field ended with");
  assert.deepEqual([t2.text, t2.masked, t2.target.label], ["", true, "Passcode"]);
  assert.deepEqual([c3.target.role, c3.target.name, c3.target.tag], ["button", "Save", "button"]);
  assert.equal(wrong.wrong, true);
  assert.ok(r.steps.every((s) => s.url.startsWith(origin)));

  const raw = readFileSync(join(REPORTS_DIR, r.id, "report.json"), "utf8");
  assert.ok(server.posted[0].includes("s3cret-pass"), "the page did post it");
  assert.ok(!raw.includes("s3cret-pass"), "but the report doesn't hold it anywhere");
  const post = r.network.find((q) => q.method === "POST")!;
  assert.deepEqual([post.status, post.requestBody], [500, '{"name":"Ada","passcode":"[masked]"}']);
  assert.match(post.responseBody!, /"error":"no table"/);
  assert.ok(r.console.some((l) => l.level === "error" && /Save failed with 500/.test(l.text)));
  assert.deepEqual([r.actual, r.expected, r.title, r.viewport.width > 0], ["Save says Not saved", "It says Saved", "Save says Not saved", true]);
  // Every step has its picture but the masked one. (The passcode shows as dots, so the steps after it keep theirs.)
  for (const s of r.steps) {
    if (s.n === 5) assert.ok(!s.shot && !existsSync(join(REPORTS_DIR, r.id, "shots", "5.jpg")), "the masked step has no picture");
    else assert.ok(s.shot && existsSync(join(REPORTS_DIR, r.id, "shots", s.shot)), `step ${s.n} has its picture`);
  }
  assert.ok(existsSync(join(REPORTS_DIR, r.id, "shots", "end.jpg")));

  // Replayed, it stops at the password: the report doesn't have it to type.
  const replay = await replayReport(pilot, r);
  assert.deepEqual([replay.stopped?.kind, replay.stopped?.n], ["masked", 5]);
  assert.match(replay.stopped!.why, /Ask the user to type it in your tab, then replay from step 6/);
  await b.closeTab(tab);
});

test("recording: a masked step has no picture, nor any step while a masked field shows what it holds, and a field turned to text stays masked", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/pay");
  await rec.startRecording(tab);
  // (Each step's picture is taken a moment after it: wait for that before the next, so which steps have one is certain.)
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  const paid = (n: number) => until(`payment ${n}`, () => server.paid.length >= n);
  await did(1);
  await click(tab, 100, 60); await did(2); // the phrase's field
  await b.inputTab(tab, { kind: "text", text: "first-phrase-1" }); await did(3);
  await click(tab, 100, 230); await did(4); await paid(1); // Pay, with the phrase as dots
  await click(tab, 370, 60); await did(5); // Show: it can be read now
  await click(tab, 290, 60); await did(6);
  await b.inputTab(tab, { kind: "text", text: "-and-more" }); await did(7); // typed into what now says it's a text field
  await click(tab, 370, 60); await did(8); // hidden again
  await click(tab, 100, 230); await did(9); await paid(2);
  await click(tab, 100, 120); await did(10); // the card's field, still empty
  await b.inputTab(tab, { kind: "text", text: "4242424242424242" }); await did(11);
  await click(tab, 100, 230); await did(12); await paid(3); // Pay, with the card number showing
  const made = await rec.stopRecording(tab, { title: "Pay" });
  const r = loadReport(made!.id)!;

  assert.deepEqual(r.steps.map((s) => s.kind), ["navigate", "click", "type", "click", "click", "click", "type", "click", "click", "click", "type", "click"]);
  assert.deepEqual([3, 7, 11].map((n) => [(r.steps[n - 1] as any).masked, (r.steps[n - 1] as any).text]), [[true, ""], [true, ""], [true, ""]], "the phrase stays masked once its field says it's a text one");
  const sent = server.paid.map((p) => JSON.parse(p) as { p: string; c: string });
  assert.equal(sent[0].p, "first-phrase-1");
  assert.ok(sent[1].p !== sent[0].p && sent[1].p.includes("-and-more"), sent[1].p);
  assert.equal(sent[2].c, "4242424242424242");
  const raw = readFileSync(join(REPORTS_DIR, r.id, "report.json"), "utf8");
  for (const secret of [sent[0].p, sent[1].p, "4242424242424242"]) assert.ok(!raw.includes(secret), `${secret} isn't in the report, though the page posted it`);
  assert.deepEqual(r.network.filter((q) => q.method === "POST").map((q) => q.requestBody), ['{"p":"[masked]","c":""}', '{"p":"[masked]","c":""}', '{"p":"[masked]","c":"[masked]"}'], "each value the phrase held is taken out, not only the last");

  const shots = r.steps.filter((s) => s.shot).map((s) => s.n);
  assert.deepEqual(shots, [1, 2, 4, 8, 9, 10], "no picture of a masked step (3, 7, 11), nor while the phrase could be read (5, 6) or the card number (12)");
  for (const s of r.steps) assert.equal(existsSync(join(REPORTS_DIR, r.id, "shots", `${s.n}.jpg`)), shots.includes(s.n), `step ${s.n}'s picture`);
  assert.deepEqual([r.endShot, existsSync(join(REPORTS_DIR, r.id, "shots", "end.jpg"))], [undefined, false], "nor of the page as it was left, the card number still showing");
});

test("recording: nothing is heard once it's stopped, a discarded one saves nothing, and closing the tab ends it", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/app");
  await rec.startRecording(tab);
  await click(tab, 100, 60);
  await steps(2);
  assert.equal(await rec.stopRecording(tab, { discard: true }), null);
  await assert.rejects(rec.stopRecording(tab), (e: any) => e.status === 409);

  // A recording that couldn't be saved isn't lost with the error: it's still there, still
  // recording, and Save works once whatever stopped it is put right.
  await rec.startRecording(tab);
  await click(tab, 100, 60);
  await steps(2);
  const unblock = blockSaving();
  try {
    await assert.rejects(rec.stopRecording(tab, { title: "Kept though it couldn't be saved" }));
    assert.deepEqual([rec.recordingNow()?.tab, rec.recordingNow()?.steps, b.browserState().recording?.steps], [tab, 2, 2], "what was recorded is still held");
    assert.deepEqual(rec.listening(tab), ["record"]);
    await click(tab, 100, 150);
    await steps(3);
  } finally { unblock(); }
  const retried = await rec.stopRecording(tab, { title: "Kept though it couldn't be saved" });
  assert.deepEqual(loadReport(retried!.id)!.steps.map((s) => s.kind), ["navigate", "click", "click"]);
  assert.ok(loadReport(retried!.id)!.steps.some((s) => s.shot && existsSync(join(REPORTS_DIR, retried!.id, "shots", s.shot))), "its pictures too");
  assert.equal(rec.recordingNow(), undefined);

  // A second recording on the same page hears each thing once (the page's recorder isn't doubled).
  await recordSaveFails(tab);
  assert.deepEqual(loadReport(saved.plain)!.steps.map((s) => s.kind), ["navigate", "click", "type", "click"]);

  await rec.startRecording(tab);
  await b.closeTab(tab);
  assert.equal(rec.recordingNow(), undefined);
  assert.equal(b.browserState().recording, undefined);
});

test("recording: focus going into a frame leaves a note, since what's done in one isn't recorded, and one that takes a card keeps pictures back while it shows", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/framed");
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  await did(1);
  await click(tab, 100, 20); await did(2); // Before
  await click(tab, 100, 120); await did(3); // the preview's name field: in a frame
  await b.inputTab(tab, { kind: "text", text: "typed in the preview" });
  await click(tab, 100, 20); await did(4);
  await click(tab, 100, 350); await did(5); // the card frame's card field
  await b.inputTab(tab, { kind: "text", text: "4242424242424242" });
  await click(tab, 100, 20); await did(6);
  const made = await rec.stopRecording(tab, { title: "Frames" });
  const r = loadReport(made!.id)!;
  const host = new URL(origin).host;

  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).frame]), [["navigate", undefined], ["click", undefined], ["note", true], ["click", undefined], ["note", true], ["click", undefined]], "nothing typed in a frame is a step");
  assert.equal((r.steps[2] as any).text, `Focus went into a frame here (${host}): what's done inside a frame isn't recorded, so there may be steps missing.`);
  assert.equal((r.steps[4] as any).text, `Focus went into a frame here (${host}): what's done inside a frame isn't recorded, so there may be steps missing. It looks like one that takes a payment or a sign-in, so no picture is kept while it's showing.`);
  assert.ok(!JSON.stringify(r).includes("4242424242424242") && !JSON.stringify(r).includes("typed in the preview"));
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2, 3, 4], "pictures until something was done in the card's frame, and none after, with it still on the page");
  assert.equal(r.endShot, undefined);

  // Replayed, the note says what it can't do.
  const again = await replayReport(pilot, r);
  assert.deepEqual(again.steps.map((s) => s.said), [undefined, "found by role and name", "not replayed: what was done in the frame isn't in the report", "found by role and name", "not replayed: what was done in the frame isn't in the report", "found by role and name"]);
});

test("recording: a card number typed before Record was pressed is told at the first click, masked, and no picture is kept while its field shows it", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/pay");
  await click(tab, 100, 120); // the card's field
  await b.inputTab(tab, { kind: "text", text: "4242424242424242" });
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  await did(1);
  await click(tab, 370, 60); await did(3); // Show, which has nothing to do with the card: what the card's field holds is told before it
  // The page draws the field again somewhere else (its css path is another now), still saying what it is.
  const { send } = await b.tabDriver(tab);
  await send("Runtime.evaluate", { expression: `(() => { const c = document.getElementById("card"); c.removeAttribute("id"); const d = document.createElement("div"); d.appendChild(c); document.body.appendChild(d); })()` });
  await click(tab, 370, 60); await did(4);
  await send("Runtime.evaluate", { expression: `document.querySelector("[autocomplete=cc-number]").value = ""` });
  await click(tab, 370, 60); await did(5); // emptied: there's nothing to see
  const made = await rec.stopRecording(tab, { title: "Card first" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, !!s.shot]), [["navigate", undefined, false], ["type", true, false], ["click", undefined, false], ["click", undefined, false], ["click", undefined, true]]);
  assert.ok(!JSON.stringify(r).includes("4242"));
  assert.equal(r.endShot, "end.jpg");
});

test("only a request with something to keep counts toward the bodies kept: one that never got an answer has nothing", () => {
  const q = (over: object) => ({ tab: "t", id: "1", url: "http://x/api", method: "GET", type: "Fetch", at: 1, done: true, ...over }) as any;
  assert.equal(rec.hasBody(q({ error: "net::ERR_CONNECTION_REFUSED" })), false, "a GET that failed to connect");
  assert.equal(rec.hasBody(q({ status: 200 })), false);
  assert.equal(rec.hasBody(q({ status: 500 })), true, "what a failed one was answered");
  assert.equal(rec.hasBody(q({ status: 500, done: false })), false);
  assert.equal(rec.hasBody(q({ method: "POST", status: 200 })), true, "what the page's own call sent");
  assert.equal(rec.hasBody(q({ method: "POST", type: "Document", error: "net::ERR_FAILED" })), true, "what a failed form post sent");
  assert.equal(rec.hasBody(q({ method: "POST", type: "Document", status: 200 })), false);
  assert.equal(rec.hasBody(q({ status: 200, requestBody: "kept already" })), true);
});

test("recording: keys typed into a closed root on a plain div are one note and never key steps, AltGr's too, and pictures wait; a div that takes keys itself loses its keys and keeps its pictures", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/plain");
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  const press = async (key: string, code: string, modifiers = 0) => {
    await b.inputTab(tab, { kind: "key", type: "down", key, code, modifiers });
    await b.inputTab(tab, { kind: "key", type: "up", key, code, modifiers });
  };
  await did(1);
  await click(tab, 100, 20); await did(2);
  await press("j", "KeyJ"); await did(3); // at a button: nothing can be hidden in one
  await click(tab, 100, 80); await did(4);
  await press("j", "KeyJ"); await press("k", "KeyK"); await did(5); // at the board: it may be the board's own key, or a field's in a root that can't be seen
  await click(tab, 100, 140); await did(6); // the passcode field: the page's recorder is told of the div, not of the field in it
  await press("@", "KeyQ", 3); // (ctrl and alt: AltGr)
  for (const ch of "hunter2") await press(ch, /\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`);
  await did(7);
  await press("Enter", "Enter"); await did(8);
  const made = await rec.stopRecording(tab, { title: "A closed root on a div" });
  const r = loadReport(made!.id)!;

  const said = "A page can keep a field there where the recorder can't tell what it is, so the keys aren't recorded";
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).key, (s as any).closed, (s as any).target?.css]), [
    ["navigate", undefined, undefined, undefined], ["click", undefined, undefined, "#go"], ["key", "j", undefined, "#go"],
    ["click", undefined, undefined, "#board"], ["note", undefined, true, undefined],
    ["click", undefined, undefined, "#box"], ["note", undefined, true, undefined], ["key", "Enter", undefined, "#box"],
  ]);
  assert.equal((r.steps[4] as any).text, `Keys were typed at <div> here. ${said}.`);
  assert.equal((r.steps[6] as any).text, `Keys were typed at <div> here. ${said}, and no picture is kept while it's showing.`);
  const kept = JSON.stringify(r);
  assert.ok(!/hunter|"key":"[@hunter2k]"/.test(kept), "none of the keys typed there is anywhere in the report");
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2, 3, 4, 5, 6], "pictures until keys were typed into the closed root, and none after");
  assert.equal(r.endShot, undefined);
});

test("recording: a closed root on a host with no box of its own holds pictures back all the same, and so does a frame inside one", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  let tab = await freshTab(t, "/modal");
  await rec.startRecording(tab);
  await did(1);
  await click(tab, 100, 20); await did(2);
  await click(tab, 100, 117); await did(3); // the dialog's field: the recorder is told of #modal-root, which has no box at all
  for (const ch of "zq7") { await b.inputTab(tab, { kind: "key", type: "down", key: ch, code: "" }); await b.inputTab(tab, { kind: "key", type: "up", key: ch, code: "" }); }
  await did(4);
  await click(tab, 100, 20); await did(5);
  let r = loadReport((await rec.stopRecording(tab, { title: "A dialog in a closed root" }))!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).closed, (s as any).target?.css]), [["navigate", undefined, undefined], ["click", undefined, "#go"], ["click", undefined, "#modal-root"], ["note", true, undefined], ["click", undefined, "#go"]]);
  assert.ok(String((r.steps[3] as any).text).endsWith("and no picture is kept while it's showing."));
  assert.deepEqual([r.steps.filter((s) => s.shot).map((s) => s.n), r.endShot], [[1, 2, 3], undefined], "no picture once keys went into it: its own box says nothing of what its root draws");

  // A frame inside a closed root: the page's recorder can't see there's a frame at all.
  await b.closeTab(tab);
  tab = await freshTab(t, "/modal");
  await rec.startRecording(tab);
  await did(1);
  await click(tab, 100, 217); await did(2); // into the frame's field: the click is the frame's own page's, and all this page knows is that focus has gone where it can't be followed
  await b.inputTab(tab, { kind: "text", text: "4111111111111111" });
  await click(tab, 100, 20); await did(3);
  r = loadReport((await rec.stopRecording(tab, { title: "A frame in a closed root" }))!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).frame, (s as any).target?.css]), [["navigate", undefined, undefined], ["note", true, undefined], ["click", undefined, "#go"]]);
  assert.ok(String((r.steps[1] as any).text).endsWith("It's inside a part of the page the recorder can't see into, so no picture is kept while that part is on the page."));
  assert.deepEqual([r.steps.filter((s) => s.shot).map((s) => s.n).filter((n) => n > 1), r.endShot], [[], undefined], "the card number typed in it is in no picture");
  assert.ok(!JSON.stringify(r).includes("4111"));
});

test("recording: a password field the page draws again as a text field under a new id isn't pictured, and what's typed on into it is masked", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/redraw");
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  await did(1);
  await click(tab, 100, 15); await did(2);
  await b.inputTab(tab, { kind: "text", text: "hunter2-first" }); await did(3);
  await click(tab, 50, 65); await did(4); // Show: the password is on the page in a field nobody has heard of
  await click(tab, 100, 15); await did(5);
  await b.inputTab(tab, { kind: "text", text: "X" }); await did(6);
  const made = await rec.stopRecording(tab, { title: "Drawn again" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, (s as any).target?.css]), [
    ["navigate", undefined, undefined], ["click", undefined, "#pw"], ["type", true, "#pw"], ["click", undefined, "#show"], ["click", undefined, "#r7f"], ["type", true, "#r7f"],
  ]);
  assert.ok(!JSON.stringify(r).includes("hunter2"), "what was typed is nowhere in the report");
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2], "no picture once the masked field was lost track of with another field showing something");
  assert.equal(r.endShot, undefined);
});

test("recording: a redrawn password field typed over with something else altogether is masked all the same, by what it held before the first edit", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/redraw");
  await rec.startRecording(tab);
  await steps(1);
  await click(tab, 100, 15); await steps(2);
  await b.inputTab(tab, { kind: "text", text: "hunter2-first" }); await steps(3);
  await click(tab, 50, 65); await steps(4);
  await click(tab, 100, 15); await steps(5);
  const { send } = await b.tabDriver(tab);
  await send("Runtime.evaluate", { expression: `document.getElementById("r7f").select()` });
  await b.inputTab(tab, { kind: "text", text: "correct horse" }); await steps(6);
  const made = await rec.stopRecording(tab, { title: "Typed over" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, (s as any).text]).at(-1), ["type", true, ""]);
  assert.ok(!/hunter2|correct horse/.test(JSON.stringify(r)), "neither what it held nor what was typed over it is in the report");
});

test("recording: a password put in its field by a script, with nothing typed, is still taken out of the request that posts it", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/filled");
  await rec.startRecording(tab);
  const posted = server.posted.length;
  await steps(1);
  await click(tab, 50, 65);
  await until("the post", () => server.posted.length === posted + 1);
  await steps(3);
  await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300));
  const made = await rec.stopRecording(tab, { title: "Filled in" });
  const r = loadReport(made!.id)!;
  assert.equal(server.posted.at(-1), '{"p":"script-set-pass"}');
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, (s as any).target?.css]), [["navigate", undefined, undefined], ["type", true, "#pw"], ["click", undefined, "#send"]], "what the field held is a masked step before the click that sent it");
  assert.ok(!JSON.stringify(r).includes("script-set-pass"), "and is nowhere in the report");
  assert.equal(r.network.find((q) => q.url.endsWith("/api/save"))?.requestBody, '{"p":"[masked]"}');
});

test("recording: keys typed at a web component that keeps its fields closed are one note and never key steps; replay waits for a button to show before it's clicked", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/closed");
  const { send } = await b.tabDriver(tab);
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  const press = async (key: string, code: string) => {
    await b.inputTab(tab, { kind: "key", type: "down", key, code, modifiers: 0 });
    await b.inputTab(tab, { kind: "key", type: "up", key, code, modifiers: 0 });
  };
  await did(1);
  await click(tab, 100, 60); await did(2); // the passcode field: the page's recorder is told of the component, not of the field in it
  for (const ch of "hunter2") await press(ch, /\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`);
  await did(3);
  await press("Enter", "Enter"); await did(4);
  await until("the button to show", async () => (await send("Runtime.evaluate", { expression: "getComputedStyle(document.getElementById('late')).visibility", returnByValue: true })).result.value === "visible" || undefined).catch(() => {});
  await new Promise((r) => setTimeout(r, 1300));
  const light = server.light;
  await click(tab, 100, 230); await did(5);
  await until("the click to reach the page", () => server.light === light + 1);
  const made = await rec.stopRecording(tab, { title: "A closed component" });
  const r = loadReport(made!.id)!;

  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).key, (s as any).closed]), [["navigate", undefined, undefined], ["click", undefined, undefined], ["note", undefined, true], ["key", "Enter", undefined], ["click", undefined, undefined]],
    "seven keys typed there are one note; a key that types nothing is still a step");
  assert.equal((r.steps[2] as any).text, "Keys were typed at <x-vault> here. A page can keep a field there where the recorder can't tell what it is, so the keys aren't recorded, and no picture is kept while it's showing.");
  assert.equal((r.steps[1] as any).target.css, "#vault");
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2], "pictures until keys were typed there, and none after, with what was typed still showing");
  assert.equal(r.endShot, undefined);

  // Replayed from the last click on a page just opened: the button is there at once and shows 1.2 seconds on.
  for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id);
  const again = await replayReport(pilot, r, { from: 5 });
  assert.equal(again.stopped, undefined, JSON.stringify(again.stopped));
  assert.equal(server.light, light + 2, "clicked once it was showing");
  // The whole of it: the note says what it can't do.
  const whole = await replayReport(pilot, r);
  assert.equal(whole.stopped, undefined, JSON.stringify(whole.stopped));
  assert.equal(whole.steps[2].said, "not replayed: what was typed there isn't in the report");
});
