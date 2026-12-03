// The page the app shows while the star chart starts, and again while it starts over after an
// update: a sky of stars winds in round the gold dot and runs together into the mark, the mark
// holds, bursts, and its stars go back out, round and round until the chart is up.
//
// The drawing is the app's one copy of that loop (ui/src/starloop/starloop.ts), built for this
// window into desktop/dist/starting.js (ui/src/starloop/page.ts, by scripts/desktop-build.ts) and
// handed in here as text. The page is whole in one string, shown from a data: address, so it asks
// for nothing: no fonts, no files, no network. Its colours are Outpost's own, light or dark with the system.

export const STARTING_SIZE = { width: 520, height: 400 } as const;

// The colour the window is before the page has drawn, so it doesn't flash.
export const startingBackground = (dark: boolean) => (dark ? "#13110f" : "#f5efe4");

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
html,body{margin:0;height:100%;overflow:hidden;background:#f5efe4;color:#5d5247;-webkit-user-select:none;user-select:none;cursor:default}
canvas{position:fixed;inset:0;width:100%;height:100%;display:block}
p{position:fixed;left:0;right:0;bottom:26px;margin:0;text-align:center;font:500 13px -apple-system,system-ui,"Segoe UI",sans-serif;letter-spacing:.02em}
@media (prefers-color-scheme:dark){html,body{background:#13110f;color:#ab9f93}}
`;

// The page, saying `says` under the mark ("Starting the star chart…") and running `script`, the built
// loop. Without one (the build's file is missing) it is the words alone on the same ground.
export function startingPage(says: string, script = ""): string {
  const code = script.replace(/<\/(script)/gi, "<\\/$1"); // nothing in it may end the element early
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Outpost</title><style>${STYLE}</style>
<canvas id="sky" aria-hidden="true"></canvas><p role="status">${escapeHtml(says)}</p>
<script>${code}</script></html>`;
}
