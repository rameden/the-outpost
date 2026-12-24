import { test } from "node:test";
import assert from "node:assert/strict";
import { demoState } from "./demo.ts";
import { frameLight, panelBody, panelPage } from "./page.ts";

const s = demoState(Date.parse("2026-12-08T15:00:00Z"));

test("panelBody: every service, the code, the outposts, the machine; names are text, not markup", () => {
  const html = panelBody({ ...s, host: "<b>op</b>", outposts: s.outposts.map((o, i) => (i === 0 ? { ...o, runs: ["<img src=x>"] } : o)) });
  assert.ok(!html.includes("<b>op</b>") && html.includes("&#60;b&#62;op"));
  assert.ok(!html.includes("<img"));
  for (const want of ['data-act="unit:restart:app.outpostmae.watch.service"', 'data-act="pull-restart"', 'data-act="restart"', "Meltwater", "1 stopped", "52°C", "Restart due: running 8f71138"]) {
    assert.ok(html.includes(want), want);
  }
  assert.ok(!html.includes('data-act="checkout"') && !html.includes("camp"));
  const busy = panelBody({ ...s, doing: "Pulling…" });
  assert.ok(busy.includes('data-act="pull"') && /data-act="pull" disabled/.test(busy));
  // Refresh is there whether or not main has moved, and waits while something else is going.
  assert.ok(html.includes('data-act="refresh"') && panelBody({ ...s, code: { ...s.code!, behind: 0, commits: [] } }).includes('data-act="refresh"'));
  assert.match(busy, /data-act="refresh" disabled/);
  assert.match(panelPage(), /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"/);
});

test("panelBody: the Now card names the outposts running in a line, with any starting marked, and none when none are", () => {
  assert.ok(panelBody(s).includes('<div class="muted running">Running: Meltwater, Mainframe</div>'));
  const starting = { ...s, outposts: s.outposts.map((o) => (o.id === "drift" ? { ...o, starting: true } : o)) };
  assert.ok(panelBody(starting, { kiosk: true }).includes("Running: Meltwater, Mainframe, Drift (starting)"));
  const none = panelBody({ ...s, outposts: s.outposts.map((o) => ({ ...o, running: false })) });
  assert.ok(!none.includes("Running:") && none.includes("No outpost running."));
});

test("panelBody on the kiosk's screen: two columns, machine tiles, no links that open other windows", () => {
  const html = panelBody(s, { kiosk: true });
  assert.ok(html.includes('class="cols"') && html.includes('class="tiles"'));
  assert.ok(!html.includes('data-act="open-chart"') && !html.includes('data-act="show-log"'));
  assert.ok(!html.includes('class="sheet"'));
  assert.ok(html.includes('<button data-view="frame">Ambient</button>') && !html.includes("data-clock"));
  assert.ok(!panelBody(s).includes("data-view"));
  assert.match(panelPage({ kiosk: true }), /<body class="kiosk framed">.*<div id="frame" class="frame"/s);
  assert.doesNotMatch(panelPage(), /class="kiosk|id="frame"/);
});

test("panelBody on the kiosk's screen: a waiting question covers it, with Cancel and the word that goes ahead", () => {
  const html = panelBody({ ...s, asking: { action: "stop", message: "Stop <Outpost>?", detail: "It stops.", go: "Stop Outpost" } }, { kiosk: true });
  assert.ok(html.includes('role="alertdialog"') && html.includes("Stop &#60;Outpost&#62;?"));
  assert.ok(html.includes('data-act="cancel"') && /class="danger" data-act="confirm">Stop Outpost</.test(html));
});

test("frameLight: the dot and its line, as text", () => {
  assert.equal(frameLight({ ...s, units: [] }), '<span class="dot grey"></span>No star chart job on this machine');
  assert.match(frameLight({ ...s, units: s.units.map((u) => ({ ...u, active: "failed" })) }), /dot red.*failed/);
});

test("a restart that's due with the checkout where it was names no commit", () => {
  const html = panelBody({ ...s, code: { ...s.code!, running: s.code!.head, restart: true } });
  assert.match(html, />Restart due</);
});

test("an update that didn't finish offers Pull again, and no restart by itself", () => {
  const html = panelBody({ ...s, code: { ...s.code!, behind: 0, commits: [], restart: true, unfinished: "The last update didn't finish: npm install failed. Update again to finish it, before Outpost restarts." } });
  assert.match(html, /npm install failed/);
  assert.match(html, /data-act="pull"[^>]*>Pull again</);
  assert.ok(!html.includes("Restart to run it"));
  assert.ok(!html.includes("Restart due"));
});

test("an update under way can't be pulled over", () => {
  const html = panelBody({ ...s, code: { ...s.code!, unfinished: "An update is under way.", underway: true } });
  assert.match(html, /data-act="pull"[^>]*disabled[^>]*>Pulling…</);
  assert.match(html, /data-act="pull-restart"[^>]*disabled/);
});
