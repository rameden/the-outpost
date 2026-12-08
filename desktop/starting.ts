// The page the app shows while the star chart starts, and again while it starts over after an
// update: a sky of stars winds in round the gold dot and runs together into the mark, the mark
// holds, bursts, and its stars go back out, round and round until the chart is up.
//
// The drawing is the app's one copy of that loop (ui/src/starloop/starloop.ts), built for this
// window into desktop/dist/starting.js (ui/src/starloop/page.ts, by scripts/desktop-build.ts) and
// handed in here as text. The page is whole in one string, shown from a data: address, so it asks
// for nothing: no fonts, no files, no network. It wears Outpost's own colours: light when
// the app's theme is light, otherwise dark (dark is the default, "match the system" included).

export const STARTING_SIZE = { width: 520, height: 400 } as const;

// The colour the window is before the page has drawn, so it doesn't flash.
export const startingBackground = (light: boolean) => (light ? "#f5efe4" : "#13110f");

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
html,body{margin:0;height:100%;overflow:hidden;background:${startingBackground(false)};color:#ab9f93;-webkit-user-select:none;user-select:none;cursor:default}
html.light,html.light body{background:${startingBackground(true)};color:#5d5247}
canvas{position:fixed;inset:0;width:100%;height:100%;display:block}
.words{position:fixed;left:16px;right:16px;bottom:26px;text-align:center;font:500 13px -apple-system,system-ui,"Segoe UI",sans-serif;letter-spacing:.02em}
p{margin:0}
#detail{margin-top:6px;font-size:11.5px;font-weight:400;opacity:.8;line-height:1.4}
#detail:empty{display:none}
`;

// The page, saying `says` under the mark ("Starting the star chart…") and running `script`, the built
// loop. Without one (the build's file is missing) it is the words alone on the same ground. `light`
// only when the app's theme is light; the loop reads it from the page's <html class>. Under the line
// is a second, smaller one, empty until sayingNow() fills it (what went wrong, while it's waited out).
export function startingPage(says: string, script = "", light = false): string {
  const code = script.replace(/<\/(script)/gi, "<\\/$1"); // nothing in it may end the element early
  return `<!doctype html><html lang="en"${light ? ' class="light"' : ""}><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Outpost</title><style>${STYLE}</style>
<canvas id="sky" aria-hidden="true"></canvas><div class="words"><p role="status">${escapeHtml(says)}</p><p id="detail"></p></div>
<script>${code}</script></html>`;
}

// What the app runs in the page to change its words as things go: the line, and the smaller one
// under it (empty hides it). Text only, set as text: nothing in it is read as markup.
export const sayingNow = (says: string, detail = "") =>
  `document.querySelector('p[role=status]').textContent = ${JSON.stringify(says)}; document.getElementById('detail').textContent = ${JSON.stringify(detail)};`;
