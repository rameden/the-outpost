// The panel's page: a small dashboard under the indicator (desktop/panel/main.ts shows it). The page
// is whole in one string, shown from a data: address, and runs no script of its own: its preload
// (desktop/panel/preload.ts) puts panelBody() in it each time the state comes, and sends the
// buttons' data-act back to main.ts. A button names its action (actions.ts); main.ts checks it.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/page.test.ts).

import type { Action } from "./actions.ts";
import { gigabytes, howLong, lightOf, runByChart, type Colour, type PanelState, type Unit } from "./state.ts";

export const PANEL_WIDTH = 380;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
:root{color-scheme:dark;--bg:#1a1714;--card:#221e1a;--line:#ffffff17;--text:#ece4d9;--muted:#ab9f93;--faint:#7d7269;--green:#3fbf8f;--amber:#efa53a;--red:#ef6a5f;--grey:#888780;--btn:#ffffff0d;--btn-hover:#ffffff1a}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#f5efe4;--card:#fffbf5;--line:#0000001a;--text:#2a241e;--muted:#6b5f53;--faint:#8c8075;--green:#0f8a62;--amber:#a8680c;--red:#c23b34;--btn:#0000000a;--btn-hover:#00000014}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text);font:13px/1.45 -apple-system,system-ui,"Ubuntu","Segoe UI",sans-serif;-webkit-user-select:none;user-select:none;cursor:default}
main{padding:10px;display:flex;flex-direction:column;gap:8px}
header{display:flex;align-items:center;gap:8px;padding:2px 4px 0}
header b{font-weight:600}
header .sub{color:var(--muted);margin-left:auto;font-size:12px}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none;background:var(--grey)}
.dot.green{background:var(--green)}.dot.amber{background:var(--amber)}.dot.red{background:var(--red)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.card h2{margin:0 0 6px;font-size:12px;font-weight:600;color:var(--muted);display:flex;justify-content:space-between}
.card h2 span{font-weight:400}
.row{display:flex;align-items:center;gap:8px;padding:3px 0;min-height:26px}
.row .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.muted{color:var(--muted)}.faint{color:var(--faint)}
.warn{color:var(--amber)}.bad{color:var(--red)}.good{color:var(--green)}
.mono{font:12px ui-monospace,"Ubuntu Mono",Menlo,monospace}
.commits{margin:6px 0 0;padding:0;list-style:none;font-size:12px;color:var(--muted)}
.commits li{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.btns{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
button{font:inherit;font-size:12px;color:var(--text);background:var(--btn);border:1px solid var(--line);border-radius:6px;padding:4px 10px;cursor:pointer}
button:hover:not(:disabled){background:var(--btn-hover)}
button:focus-visible{outline:2px solid var(--text);outline-offset:1px}
button:disabled{opacity:.45;cursor:default}
button.small{padding:2px 7px;font-size:11px}
.note{border-radius:8px;padding:6px 10px;font-size:12px;border:1px solid var(--line);white-space:pre-wrap}
.note.bad{border-color:var(--red)}
footer{display:flex;flex-direction:column;gap:6px;padding:0 4px 2px;color:var(--muted);font-size:12px}
footer .links{display:flex;gap:14px}
footer button{border:none;background:none;padding:0;color:var(--text);text-decoration:underline;text-underline-offset:2px}
`;

export function panelPage(): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Outpost</title><style>${STYLE}</style><body><main id="panel" aria-live="polite"><p class="muted">Looking…</p></main></body></html>`;
}

const btn = (label: string, act: Action, on = true, cls = "") => `<button${cls ? ` class="${cls}"` : ""} data-act="${esc(act)}"${on ? "" : " disabled"}>${esc(label)}</button>`;

const unitColour = (u: Unit): Colour => (u.active === "active" ? "green" : u.active === "failed" ? "red" : u.active === "inactive" ? "grey" : "amber");
const unitWord = (u: Unit) => (u.active === "active" ? u.sub || "running" : u.active === "inactive" ? "stopped" : u.sub === "auto-restart" ? "starting again" : u.active);

// The body of the panel for a state: what preload.ts puts in <main>.
export function panelBody(s: PanelState): string {
  const light = lightOf(s);
  const busy = !!s.doing;
  const chart = s.units.find((u) => u.role === "chart");
  const up = chart?.active === "active";
  const m = s.machine;
  const parts: string[] = [];

  parts.push(`<header><span class="dot ${light.colour}"></span><b>${esc(s.host)}</b><span class="muted">${esc(light.line)}</span></header>`);
  if (s.said && !busy) parts.push(`<div class="note${s.said.ok ? "" : " bad"}" role="status">${esc(s.said.text)}</div>`);

  // Services
  const rows = s.units.map((u) => {
    const by = runByChart(u, s.outposts);
    if (by) return `<div class="row"><span class="dot"></span><span class="name">${esc(u.role)}</span><span class="muted">not needed: the chart runs ${esc(by)}</span></div>`;
    const on = u.active === "active" || u.active === "activating";
    return `<div class="row"><span class="dot ${unitColour(u)}"></span><span class="name">${esc(u.role)}${u.role === "chart" ? ` <span class="faint">:${s.port}</span>` : ""}</span>`
      + `<span class="muted">${esc(unitWord(u))}${u.since ? ` · ${howLong(s.at - u.since)}` : ""}</span>`
      + (on ? btn("Restart", `unit:restart:${u.id}`, !busy, "small") + btn("Stop", `unit:stop:${u.id}`, !busy, "small") : btn("Start", `unit:start:${u.id}`, !busy, "small"))
      + `</div>`;
  }).join("");
  parts.push(`<section class="card"><h2>Services${chart?.since ? `<span>up ${howLong(s.at - chart.since)}</span>` : ""}</h2>`
    + (rows || `<p class="muted">No Outpost jobs on this machine. scripts/relay/relay.sh sets them up.</p>`)
    + (chart ? `<div class="btns">${up ? btn("Restart Outpost", "restart", !busy) + btn("Stop Outpost", "stop", !busy) : btn("Start Outpost", "start", !busy)}</div>` : "")
    + `</section>`);

  // Code
  const c = s.code;
  if (c) {
    const lines = [`<div><span class="${c.branch === "main" ? "" : "warn"}">${esc(c.branch || "no branch")}</span> <span class="mono">${esc(c.head.slice(0, 7))}</span>`
      + (c.behind ? ` · <span class="warn">${c.behind} behind ${esc(c.upstream)}</span>` : c.upstream && !c.error ? ` · <span class="muted">up to date</span>` : "")
      + (c.ahead ? ` · <span class="muted">${c.ahead} ahead</span>` : "") + `</div>`];
    if (c.restart) lines.push(`<div class="warn">Restart due: running ${esc(c.running.slice(0, 7))}</div>`);
    if (c.error) lines.push(`<div class="bad">Couldn't fetch: ${esc(c.error)}</div>`);
    else if (c.blocked && c.branch === "main") lines.push(`<div class="muted">${esc(c.blocked)}</div>`);
    const commits = c.commits.slice(0, 4).map((x) => `<li><span class="mono">${esc(x.sha.slice(0, 7))}</span> ${esc(x.subject)}</li>`).join("");
    const more = c.commits.length > 4 ? `<li class="faint">and ${c.behind - 4} more</li>` : "";
    const onMain = c.branch === "main";
    const btns = [
      onMain ? "" : btn("Check out main", "checkout", !busy),
      onMain && c.behind ? btn("Pull", "pull", !busy && !c.blocked) + btn("Pull and restart", "pull-restart", !busy && !c.blocked) : "",
      onMain && !c.behind && c.restart ? btn("Restart to run it", "restart", !busy) : "",
    ].join("");
    parts.push(`<section class="card"><h2>Code<span>${c.checked ? `checked ${howLong(s.at - Date.parse(c.checked))} ago` : ""}</span></h2>${lines.join("")}`
      + (commits ? `<ul class="commits">${commits}${more}</ul>` : "") + (btns ? `<div class="btns">${btns}</div>` : "") + `</section>`);
  }

  // Now
  const running = s.outposts.filter((o) => o.running || o.starting);
  const stopped = s.outposts.length - running.length;
  if (s.answering) {
    const items = running.map((o) => `<div class="row"><span class="dot ${o.starting ? "amber" : "green"}"></span><span class="name">${esc(o.name)}</span><span class="muted">${o.starting ? "starting" : o.runs.length ? `${o.runs.length} ${o.runs.length === 1 ? "run" : "runs"}` : "idle"}${o.queued ? `, ${o.queued} waiting` : ""}</span></div>`
      + o.runs.slice(0, 3).map((r) => `<div class="muted" style="padding-left:16px">${esc(r)}</div>`).join("")).join("");
    parts.push(`<section class="card"><h2>Now${stopped ? `<span>${stopped} stopped</span>` : ""}</h2>${items || `<p class="muted" style="margin:0">No outpost running.</p>`}</section>`);
  }

  // Machine
  const facts = [`load ${Math.round((m.load / Math.max(1, m.cores)) * 100)}%`, `RAM ${gigabytes(m.memUsed, m.memTotal)}`];
  if (m.diskTotal) facts.push(`disk ${Math.round((m.diskUsed / m.diskTotal) * 100)}%`);
  if (m.tempC !== null) facts.push(`${m.tempC}°C`);
  facts.push(`up ${howLong(m.upMs)}`);
  parts.push(`<footer><span>${esc(facts.join(" · "))}</span><span class="links">${btn("Open star chart", "open-chart", s.answering)}${btn("Show log", "show-log", !!chart)}</span></footer>`);

  return parts.join("");
}
