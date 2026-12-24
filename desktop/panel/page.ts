// The panel's page: a small dashboard under the indicator (desktop/panel/main.ts shows it). The page
// is whole in one string, shown from a data: address, and runs no script of its own: its preload
// (desktop/panel/preload.ts) puts panelBody() in it each time the state comes, and sends the
// buttons' data-act back to main.ts. A button names its action (actions.ts); main.ts checks it.
//
// On the kiosk's screen (kiosk.ts) the same page is laid out for an 800x480 touch screen: two
// columns that fit without scrolling, targets a finger can hit, nothing that needs a hover, and a
// question in the page itself, with big buttons, before anything that stops something
// (actions.ts, askingFor). Over it most of the time is the picture frame (kiosk.ts): a wallpaper,
// sent by main.ts as a data: address, behind a big clock and date, and the light in a corner. One
// of Outpost's own wallpapers moves: the preload plays its scene on the canvas over the still.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/page.test.ts).

import type { Action } from "./actions.ts";
import { gigabytes, howLong, lightOf, type Colour, type PanelState, type Unit } from "./state.ts";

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
.running{padding-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.muted{color:var(--muted)}.faint{color:var(--faint)}
.warn{color:var(--amber)}.bad{color:var(--red)}.good{color:var(--green)}
.mono{font:12px ui-monospace,"Ubuntu Mono",Menlo,monospace}
.commits{margin:6px 0 0;padding:0;list-style:none;font-size:12px;color:var(--muted)}
.commits li{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.btns{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
button{font:inherit;font-size:12px;color:var(--text);background:var(--btn);border:1px solid var(--line);border-radius:6px;padding:4px 10px;cursor:pointer}
@media (hover:hover){button:hover:not(:disabled){background:var(--btn-hover)}}
button:active:not(:disabled){background:var(--btn-hover)}
button:focus-visible{outline:2px solid var(--text);outline-offset:1px}
button:disabled{opacity:.45;cursor:default}
button.small{padding:2px 7px;font-size:11px}
.note{border-radius:8px;padding:6px 10px;font-size:12px;border:1px solid var(--line);white-space:pre-wrap}
.note.bad{border-color:var(--red)}
footer{display:flex;flex-direction:column;gap:6px;padding:0 4px 2px;color:var(--muted);font-size:12px}
footer .links{display:flex;gap:14px}
footer button{border:none;background:none;padding:0;color:var(--text);text-decoration:underline;text-underline-offset:2px}
button.danger{background:var(--red);border-color:transparent;color:#fff}
.kiosk{color-scheme:dark;--bg:#1a1714;--card:#221e1a;--line:#ffffff17;--text:#ece4d9;--muted:#ab9f93;--faint:#7d7269;--green:#3fbf8f;--amber:#efa53a;--red:#ef6a5f;--btn:#ffffff0d;--btn-hover:#ffffff1a;font-size:15px;height:100vh;overflow:hidden;cursor:none;touch-action:manipulation}
.kiosk main{height:100vh;padding:8px;gap:8px}
.kiosk header{padding:0 0 0 4px;min-height:44px;font-size:16px}
.kiosk header .sub{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;margin-left:4px;flex:1}
.kiosk header button{min-height:44px;flex:none;margin-left:auto}
.kiosk .dot{width:10px;height:10px}
.kiosk .note{font-size:14px;padding:6px 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:none}
.kiosk .cols{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
.kiosk .col{display:flex;flex-direction:column;gap:8px;min-height:0}
.kiosk .card{min-height:0;padding:8px 12px;display:flex;flex-direction:column;flex:none}
.kiosk .card.fill{flex:1;overflow:hidden}
.kiosk .card>*{flex:none}
.kiosk .card>.give{flex:1;min-height:0;overflow:hidden;-webkit-mask-image:linear-gradient(#000 calc(100% - 16px),transparent);mask-image:linear-gradient(#000 calc(100% - 16px),transparent)}
.kiosk .card .btns{flex:none}
.kiosk .card h2{font-size:13px;margin-bottom:2px}
.kiosk .row{min-height:30px;padding:1px 0}
.kiosk .row.unit{min-height:46px}
.kiosk .row .muted{font-size:13px;white-space:nowrap}
.kiosk button{min-height:46px;padding:0 16px;font-size:15px;border-radius:8px}
.kiosk button.small{min-height:44px;min-width:64px;padding:0 10px;font-size:14px}
.kiosk .btns{gap:8px;margin-top:6px;flex-wrap:nowrap}
.kiosk .btns button{flex:1}
.kiosk .commits{font-size:13px;margin-top:4px}
.kiosk .running{font-size:13px}
.kiosk .run{padding-left:18px;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.tile{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:8px;background:var(--btn)}
.tile b{font-size:19px;font-weight:600;font-variant-numeric:tabular-nums}
.tile span{font-size:12px;color:var(--muted)}
.sheet{position:fixed;inset:0;background:#000000b3;display:flex;align-items:center;justify-content:center;padding:24px}
.sheet .box{width:100%;max-width:600px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px 22px;display:flex;flex-direction:column;gap:10px}
.sheet h2{margin:0;font-size:22px;font-weight:600}
.sheet p{margin:0;font-size:16px;color:var(--muted)}
.sheet .btns{margin-top:10px;gap:12px}
.sheet button{min-height:64px;font-size:18px}
.frame{position:fixed;inset:0;background:#0c0b0a;opacity:0;pointer-events:none;transition:opacity .5s}
.framed .frame{opacity:1;pointer-events:auto}
.art{position:absolute;inset:0;background:center/cover no-repeat;opacity:0;transition:opacity 2s}
.art.on{opacity:1}
.art canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .8s}
.art canvas.on{opacity:1}
.glass{background:#0c0b0a8c;-webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2);border:1px solid #ffffff1f;color:#f3ede0}
.face{position:absolute;left:24px;bottom:24px;border-radius:20px;padding:10px 22px 14px;display:flex;flex-direction:column}
.face .t{display:flex;align-items:baseline;gap:8px}
.face b{font-size:88px;font-weight:600;letter-spacing:-2px;line-height:1;font-variant-numeric:tabular-nums}
.face small{font-size:24px;font-weight:600}
.face span{font-size:21px;opacity:.85;margin-top:2px}
.pill{position:absolute;right:16px;top:16px;border-radius:999px;padding:6px 14px 6px 12px;display:flex;align-items:center;gap:8px;font-size:14px;max-width:60%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;

// The page; on the kiosk's screen its <body> says so, and the preload passes that to panelBody.
// The kiosk's starts on its picture frame (the preload turns it and the pictures).
const FRAME = `<div id="frame" class="frame" role="button" aria-label="Show the dashboard"><div class="art"><canvas></canvas></div><div class="art"><canvas></canvas></div>`
  + `<div class="pill glass" id="frame-light"></div>`
  + `<div class="face glass"><div class="t"><b data-clock="time"></b><small data-clock="half"></small></div><span data-clock="date"></span></div></div>`;

export function panelPage(o: { kiosk?: boolean } = {}): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>Outpost</title><style>${STYLE}</style><body${o.kiosk ? ' class="kiosk framed"' : ""}><main id="panel" aria-live="polite"><p class="muted">Looking…</p></main>${o.kiosk ? FRAME : ""}</body></html>`;
}

// The light in the frame's corner: what the dot says, so a red one is seen without a tap.
export function frameLight(s: PanelState): string {
  const light = lightOf(s);
  return `<span class="dot ${light.colour}"></span>${esc(light.line)}`;
}

const btn = (label: string, act: Action, on = true, cls = "") => `<button${cls ? ` class="${cls}"` : ""} data-act="${esc(act)}"${on ? "" : " disabled"}>${esc(label)}</button>`;

const unitColour = (u: Unit): Colour => (u.active === "active" ? "green" : u.active === "failed" ? "red" : u.active === "inactive" ? "grey" : "amber");
const unitWord = (u: Unit) => (u.active === "active" ? u.sub || "running" : u.active === "inactive" ? "stopped" : u.sub === "auto-restart" ? "starting again" : u.active);

// The body of the panel for a state: what preload.ts puts in <main>. From the indicator it's one
// column under a header; on the kiosk's screen the jobs and the code go on the left, the outposts
// and the machine on the right, and a waiting question covers it all.
export function panelBody(s: PanelState, o: { kiosk?: boolean } = {}): string {
  const kiosk = !!o.kiosk;
  const light = lightOf(s);
  const busy = !!s.doing;
  const chart = s.units.find((u) => u.role === "chart");
  const up = chart?.active === "active";
  const m = s.machine;

  // On the kiosk, Ambient goes back to the picture frame; the preload does it, main.ts never hears.
  const ambient = kiosk ? `<button data-view="frame">Ambient</button>` : "";
  const header = `<header><span class="dot ${light.colour}"></span><b>${esc(s.host)}</b><span class="${kiosk ? "sub" : "muted"}">${esc(light.line)}</span>${ambient}</header>`;
  const note = s.said && !busy ? `<div class="note${s.said.ok ? "" : " bad"}" role="status">${esc(s.said.text)}</div>` : "";

  // Services
  const rows = s.units.map((u) => {
    const on = u.active === "active" || u.active === "activating";
    return `<div class="row unit"><span class="dot ${unitColour(u)}"></span><span class="name">${esc(u.role)}${u.role === "chart" && !kiosk ? ` <span class="faint">:${s.port}</span>` : ""}</span>`
      + `<span class="muted">${esc(unitWord(u))}${u.since && !kiosk ? ` · ${howLong(s.at - u.since)}` : ""}</span>`
      + (on ? btn("Restart", `unit:restart:${u.id}`, !busy, "small") + btn("Stop", `unit:stop:${u.id}`, !busy, "small") : btn("Start", `unit:start:${u.id}`, !busy, "small"))
      + `</div>`;
  }).join("");
  const services = `<section class="card"><h2>Services${chart?.since ? `<span>up ${howLong(s.at - chart.since)}</span>` : ""}</h2>`
    + (rows || `<p class="muted">No Outpost jobs on this machine. scripts/keep/keep.sh install sets one up.</p>`)
    + (chart ? `<div class="btns">${up ? btn("Restart Outpost", "restart", !busy) + btn("Stop Outpost", "stop", !busy) : btn("Start Outpost", "start", !busy)}</div>` : "")
    + `</section>`;

  // Code
  const c = s.code;
  let code = "";
  if (c) {
    const shown = kiosk ? 3 : 4;
    const lines = [`<div><span class="${c.branch === "main" ? "" : "warn"}">${esc(c.branch || "no branch")}</span> <span class="mono">${esc(c.head.slice(0, 7))}</span>`
      + (c.behind ? ` · <span class="warn">${c.behind} behind${kiosk ? "" : ` ${esc(c.upstream)}`}</span>` : c.upstream && !c.error ? ` · <span class="muted">up to date</span>` : "")
      + (c.ahead ? ` · <span class="muted">${c.ahead} ahead</span>` : "") + `</div>`];
    if (c.unfinished) lines.push(`<div class="warn">${esc(c.unfinished)}</div>`);
    else if (c.restart) lines.push(`<div class="warn">Restart due${c.running === c.head ? "" : `: running ${esc(c.running.slice(0, 7))}`}</div>`);
    if (c.error) lines.push(`<div class="bad">Couldn't fetch: ${esc(c.error)}</div>`);
    else if (c.blocked && c.branch === "main") lines.push(`<div class="muted">${esc(c.blocked)}</div>`);
    const commits = c.commits.slice(0, shown).map((x) => `<li><span class="mono">${esc(x.sha.slice(0, 7))}</span> ${esc(x.subject)}</li>`).join("");
    const more = c.commits.length > shown ? `<li class="faint">and ${c.behind - shown} more</li>` : "";
    const onMain = c.branch === "main";
    const canPull = !busy && !c.underway && (!c.blocked || !!c.unfinished);
    const btns = [
      onMain ? "" : btn("Check out main", "checkout", !busy && !c.underway),
      onMain && (c.behind || c.unfinished) ? btn(c.underway ? "Pulling…" : c.unfinished ? "Pull again" : "Pull", "pull", canPull) + btn("Pull and restart", "pull-restart", canPull) : "",
      onMain && !c.behind && !c.unfinished && c.restart ? btn("Restart to run it", "restart", !busy) : "",
      btn("Refresh", "refresh", !busy), // main is looked at every half hour; this looks now
    ].join("");
    code = `<section class="card fill"><h2>Code<span>${c.checked ? `checked ${howLong(s.at - Date.parse(c.checked))} ago` : ""}</span></h2>${lines.join("")}`
      + (commits ? `<ul class="commits give">${commits}${more}</ul>` : "") + (btns ? `<div class="btns">${btns}</div>` : "") + `</section>`;
  }

  // Now
  const running = s.outposts.filter((o) => o.running || o.starting);
  const stopped = s.outposts.length - running.length;
  let going = "";
  if (s.answering) {
    const items = running.map((o) => `<div class="row"><span class="dot ${o.starting ? "amber" : "green"}"></span><span class="name">${esc(o.name)}</span><span class="muted">${o.starting ? "starting" : o.runs.length ? `${o.runs.length} ${o.runs.length === 1 ? "run" : "runs"}` : "idle"}${o.queued ? `, ${o.queued} waiting` : ""}</span></div>`
      + o.runs.slice(0, kiosk ? 2 : 3).map((r) => (kiosk ? `<div class="muted run">${esc(r)}</div>` : `<div class="muted" style="padding-left:16px">${esc(r)}</div>`)).join("")).join("");
    // One line naming them all first, above each one's row and its runs (which the kiosk may cut short).
    const names = running.map((o) => (o.starting ? `${o.name} (starting)` : o.name)).join(", ");
    const line = names ? `<div class="muted running">Running: ${esc(names)}</div>` : "";
    going = `<section class="card fill"><h2>Now${stopped ? `<span>${stopped} stopped</span>` : ""}</h2>${line}${items ? (kiosk ? `<div class="give">${items}</div>` : items) : `<p class="muted" style="margin:0">No outpost running.</p>`}</section>`;
  } else if (kiosk) {
    going = `<section class="card fill"><h2>Now</h2><p class="muted" style="margin:0">${chart ? "The star chart isn't answering." : "No star chart on this machine."}</p></section>`;
  }

  // Machine
  const load = `${Math.round((m.load / Math.max(1, m.cores)) * 100)}%`;
  const disk = m.diskTotal ? `${Math.round((m.diskUsed / m.diskTotal) * 100)}%` : "";

  if (kiosk) {
    const tiles: [string, string][] = [["load", load], ["RAM", gigabytes(m.memUsed, m.memTotal)], ...(disk ? [["disk", disk] as [string, string]] : []),
      ...(m.tempC !== null ? [["temperature", `${m.tempC}°C`] as [string, string]] : []), ["up", howLong(m.upMs)]];
    const machine = `<section class="card"><h2>Machine</h2><div class="tiles">${tiles.map(([k, v]) => `<div class="tile"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join("")}</div></section>`;
    const sheet = s.asking ? `<div class="sheet" role="alertdialog" aria-modal="true"><div class="box"><h2>${esc(s.asking.message)}</h2><p>${esc(s.asking.detail)}</p>`
      + `<div class="btns">${btn("Cancel", "cancel")}${btn(s.asking.go, "confirm", true, "danger")}</div></div></div>` : "";
    return header + note + `<div class="cols"><div class="col">${services}${code}</div><div class="col">${going}${machine}</div></div>` + sheet;
  }

  const facts = [`load ${load}`, `RAM ${gigabytes(m.memUsed, m.memTotal)}`];
  if (disk) facts.push(`disk ${disk}`);
  if (m.tempC !== null) facts.push(`${m.tempC}°C`);
  facts.push(`up ${howLong(m.upMs)}`);
  const footer = `<footer><span>${esc(facts.join(" · "))}</span><span class="links">${btn("Open star chart", "open-chart", s.answering)}${btn("Show log", "show-log", !!chart)}</span></footer>`;
  return header + note + services + code + going + footer;
}
