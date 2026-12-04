// Replaying a report that came from outside (a file, a link) in a real headless Chrome, on the
// little app in tests/helpers/recorder-app.ts: nothing until it's allowed, and then only on the
// sites the user was told it acts on, frames and pages that move the tab included.
// Skipped where no Chrome is installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { server, site, origin, until, pilot, freshTab, recordSaveFails, handMade, closePilot, NO_CHROME, b, replayReport, replayText, loadReport, saved } from "../../../tests/helpers/recorder-app.ts";

test("replay: a report from outside does nothing until it's allowed, on a local page as much as any; allowed, it's told the sites once and goes on", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  if (!saved.plain) await recordSaveFails(await freshTab(t, "/app"));
  const theirs = { ...loadReport(saved.plain)!, from: { via: "file" as const, at: "2026-12-03T09:00:00.000Z", name: "from-a-stranger.zip" } };
  const scout = { id: "scout", name: "Scout" };
  const posted = server.posted.length, acted: string[] = [];
  // (The page is on 127.0.0.1, where acting is otherwise free at every approval level.)
  const unasked = await replayReport(scout, theirs, { gate: async (what) => { acted.push(what); return undefined; } });
  assert.deepEqual([unasked.stopped?.kind, unasked.stopped?.n, unasked.steps.filter((s) => s.ok).length], ["refused", 1, 0]);
  assert.match(unasked.stopped!.why, /came from outside this outpost, and nobody was asked/);
  const refused = await replayReport(scout, theirs, { outside: async () => "The user didn't allow it." });
  assert.deepEqual([refused.stopped?.kind, refused.stopped?.why], ["refused", "The user didn't allow it."]);
  assert.match(replayText(theirs, refused), /Replayed 0 of 4 steps[\s\S]*Stopped at step 1: The user didn't allow it\./);
  assert.deepEqual([acted, server.posted.length, b.browserState().tabs.some((x) => x.crew?.id === "scout")], [[], posted, false], "nothing was opened, clicked or posted");

  const told: string[][] = [];
  const allowed = await replayReport(scout, theirs, { outside: async (hosts) => { told.push(hosts); return undefined; } });
  assert.deepEqual(told, [[new URL(origin).host]], "asked once, with the sites its steps open and act on");
  assert.deepEqual([allowed.stopped, allowed.steps.map((s) => s.ok)], [undefined, [true, true, true, true]]);
  assert.equal(server.posted.length, posted + 1);
  for (const x of b.browserState().tabs.filter((x) => x.crew?.id === "scout")) await b.closeTab(x.id).catch(() => {});
});

test("replay: a report from outside acts only on the sites that were named: not on a step that names none, not on what the tab was showing, not where a page sent it on to", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  if (!saved.plain) await recordSaveFails(await freshTab(t, "/app"));
  const from = { via: "link" as const, at: "2026-12-03T09:00:00.000Z" };
  Object.assign(server, { renamed: false, removed: false }); // (the app as it was recorded, whatever an earlier test left)
  const r = loadReport(saved.plain)!;
  const host = new URL(origin).host;
  const save = r.steps[3] as Extract<typeof r.steps[number], { kind: "click" }>;
  const posted = () => server.posted.length;
  const before = posted();
  for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id);

  // The crew member's tab is showing the app, as it might be anyone's local app.
  await b.crewOpen(pilot, `${origin}/app`);
  // A click that says no page: it would be done wherever the tab is, and the asking would name nowhere.
  const asked: string[][] = [];
  const blind = { ...r, from, steps: [{ ...save, n: 1, url: "" }] };
  const no = await replayReport(pilot, blind, { outside: async (hosts) => { asked.push(hosts); return undefined; } });
  assert.deepEqual([no.stopped?.kind, no.stopped?.n, asked, posted()], ["refused", 1, [], before], "refused before anyone is asked, and nothing clicked");
  assert.match(no.stopped!.why, /Step 1 of this report, which came from outside this outpost, doesn't say which page it's done on/);

  // A click that names a page is done on that page, opened first: not on the one the tab was showing.
  await b.crewOpen(pilot, `${origin}/pay`);
  const first = { ...r, from, steps: [{ ...save, n: 1 }], end: { url: save.url, title: "" } };
  const done = await replayReport(pilot, first, { outside: async (hosts) => { asked.push(hosts); return undefined; } });
  assert.deepEqual([done.stopped, asked, posted()], [undefined, [[host]], before + 1], JSON.stringify(done.stopped));
  assert.equal(new URL((await b.crewLogs(pilot)).tab.url).pathname, "/app");

  // A page that sends the tab on to a site nobody was asked about: the next step isn't done there.
  const hop = { ...r, from, steps: [{ ...r.steps[0], to: `${origin}/hop`, url: `${origin}/hop` }, { ...save, n: 2, url: `${origin}/hop` }] };
  const sent = await replayReport(pilot, hop, { outside: async (hosts) => { asked.push(hosts); return undefined; } });
  assert.deepEqual([sent.stopped?.kind, sent.stopped?.n, asked.at(-1), posted()], ["refused", 2, [host], before + 1], JSON.stringify(sent.stopped));
  assert.match(sent.stopped!.why, new RegExp(`^The tab is at localhost:\\d+, which isn't one of the sites the user was told this report acts on \\(${host.replace(/\./g, "\\.")}\\)\\. The step wasn't done\\.$`));
  // (The same steps in a report recorded here go by the old rule: the step is tried, and where the page then is tells.)
  const here = await replayReport(pilot, { ...hop, from: undefined });
  assert.notEqual(here.stopped?.kind, "refused");
});

test("replay: a report from outside does nothing on a page that holds a frame at a site it didn't name, wherever the frame is, and nothing to or in a frame of a site it did", { skip: NO_CHROME, timeout: 180_000 }, async () => {
  await closePilot();
  const from = { via: "link" as const, at: new Date().toISOString() };
  const yes = async () => undefined;
  const paid = server.paid.length;
  const settle = () => new Promise((r) => setTimeout(r, 700));
  const other = `localhost:${(site.address() as { port: number }).port}`;
  const outside = async (steps: object[], path: string) => { const got = await replayReport(pilot, { ...handMade(steps, path), from }, { outside: yes }); await settle(); return got; };
  const go = { kind: "click", target: { tag: "button", css: "#go" }, x: 100, y: 220 }, frame = { tag: "iframe", css: "#f" };
  const key = (k: string, target?: object) => ({ kind: "key", key: k, code: k === "Enter" ? "Enter" : `Key${k.toUpperCase()}`, modifiers: [], ...(target ? { target } : {}) });

  // Another site's page in a frame. The frames are read from Chrome, so it makes no odds what the step is done to: the page's own button
  // (which hands the keyboard to the frame), the frame, a thing with the frame in a closed root where the page can't be asked about it, or
  // a page with the frame inside a frame of its own.
  const strange = new RegExp(`^The page holds a frame at ${other.replace(".", "\\.")}, which isn't one of the sites the user was told this report acts on \\(127\\.0\\.0\\.1:\\d+\\)\\.[^\\n]* The step wasn't done\\.$`);
  for (const [what, steps, path] of [
    ["the page's own button", [go, key("x"), key("Enter")], "/trap"],
    ["the frame, clicked", [{ kind: "click", target: frame, x: 100, y: 50 }], "/trap"],
    ["the frame, typed into", [{ kind: "type", target: frame, text: "x" }], "/trap"],
    ["a thing with the frame in its closed root", [{ kind: "click", target: { tag: "div", css: "#card" }, x: 100, y: 50 }], "/closedframe"],
    ["a frame inside a frame", [go], "/nest"],
  ] as const) {
    const got = await outside([...steps], path);
    assert.deepEqual([got.stopped?.n, got.stopped?.kind, server.paid.length], [2, "refused", paid], `${what}: ${JSON.stringify(got.stopped)}`);
    assert.match(got.stopped!.why, strange, what);
  }
  // Both sites named, and one in a frame on the other: Chrome runs that frame apart, and what frames it holds in turn can't be read from the tab.
  const both = await outside([{ kind: "navigate", to: `http://${other}/plain`, how: "link" }, { kind: "navigate", to: `${origin}/trap`, how: "link" }, go], "/trap");
  assert.deepEqual([both.stopped?.n, both.stopped?.kind, server.paid.length], [4, "refused", paid], JSON.stringify(both.stopped));
  assert.match(both.stopped!.why, /^The page holds a frame \(at localhost:\d+\) that Chrome runs apart from the page[^\n]* The step wasn't done\.$/);

  // A page that sends the tab to another site on a timer, and a next step for a thing that's only on that site's page. The step waits for
  // its thing, the tab gets there meanwhile, and before, the click (the text, the key) landed on the site nobody named. Where the tab is
  // is read again once the waiting is over; nothing is done there, the keyboard given to its field included.
  const elsewhere = new RegExp(`^The tab is at ${other.replace(".", "\\.")}, which isn't one of the sites the user was told this report acts on \\(127\\.0\\.0\\.1:\\d+\\)\\. The step wasn't done\\.$`);
  const name = { tag: "input", css: "#name" };
  for (const [what, step] of [
    ["a click", { kind: "click", target: { tag: "button", css: "#del" }, x: 100, y: 20 }],
    ["text", { kind: "type", target: name, text: "x" }],
    ["a key", key("x", name)],
    ["a scroll", { kind: "scroll", target: name, x: 0, y: 10 }],
  ] as const) {
    const got = await outside([go, step], "/hopper");
    assert.deepEqual([got.stopped?.n, got.stopped?.kind, server.paid.length], [3, "refused", paid], `${what}: ${JSON.stringify(got.stopped)}`);
    assert.match(got.stopped!.why, elsewhere, what);
  }

  // A frame of the site that was named, on a page whose script answers for it: nothing at a point but its button, and nothing with the keyboard but the page.
  // It's asked in a world of the replay's own, where that script has changed nothing.
  const isFrame = /is a frame, which is another page inside this one[^\n]*The step wasn't done\.$/, inFrame = /^The keyboard is in a frame on the page[^\n]*(The key wasn't pressed|Nothing was typed)\.$/;
  const plain = { tag: "input", css: "#plain" };
  for (const [what, steps, n, kind, why] of [
    ["the frame, clicked", [{ kind: "click", target: frame, x: 100, y: 50 }], 2, "refused", isFrame],
    ["the frame, typed into", [{ kind: "type", target: frame, text: "x" }], 2, "refused", isFrame],
    ["the frame, a key at it", [key("x", frame)], 2, "refused", isFrame],
    ["a button behind the frame", [{ kind: "click", target: { tag: "button", css: "#under" }, x: 100, y: 50 }], 2, "diverged", /\(<iframe>\) is in front of it, so a click wouldn't reach it\.$/],
    ["keys after the page gave the frame the keyboard", [go, key("x"), key("Enter")], 3, "refused", inFrame],
    ["a key at a field that hands the keyboard on when it gets it", [key("x", plain)], 2, "refused", inFrame],
    ["text for that field", [{ kind: "type", target: plain, text: "x" }], 2, "refused", inFrame],
  ] as const) {
    const got = await outside([...steps], "/lying");
    assert.deepEqual([got.stopped?.n, got.stopped?.kind, server.paid.length], [n, kind, paid], `${what}: ${JSON.stringify(got.stopped)}`);
    assert.match(got.stopped!.why, why, what);
  }
  // A report recorded here is replayed as it was: the frame takes its click.
  const own = await replayReport(pilot, handMade([{ kind: "click", target: { tag: "iframe", css: "#f" }, x: 100, y: 50 }], "/trap"));
  await until("the frame's page to get the click", () => server.paid.length === paid + 1);
  assert.equal(own.stopped, undefined, JSON.stringify(own.stopped));
});
