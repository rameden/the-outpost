import { test } from "node:test";
import assert from "node:assert/strict";
import { demoState } from "./demo.ts";
import { panelBody, panelPage } from "./page.ts";

const s = demoState(Date.parse("2026-12-08T15:00:00Z"));

test("panelBody: every service, the code, the outposts, the machine; names are text, not markup", () => {
  const html = panelBody({ ...s, host: "<b>op</b>", outposts: s.outposts.map((o, i) => (i === 0 ? { ...o, runs: ["<img src=x>"] } : o)) });
  assert.ok(!html.includes("<b>op</b>") && html.includes("&#60;b&#62;op"));
  assert.ok(!html.includes("<img"));
  for (const want of ["not needed: the chart runs Meltwater", 'data-act="pull-restart"', 'data-act="restart"', "Meltwater", "1 stopped", "52°C", "Restart due: running 8f71138"]) {
    assert.ok(html.includes(want), want);
  }
  assert.ok(!html.includes('data-act="checkout"') && !html.includes('data-act="unit:start:app.outpostmae.camp.service"'));
  const busy = panelBody({ ...s, doing: "Pulling…" });
  assert.ok(busy.includes('data-act="pull"') && /data-act="pull" disabled/.test(busy));
  assert.match(panelPage(), /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
});
