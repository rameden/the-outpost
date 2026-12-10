// What the star chart's page asks its server with: the chart's own key, from this machine as from
// any other. The page comes with nothing to ask with in it (scripts/launch.ts), so a browser signs
// in once: a one-time sign-in link (…/#k=<code>) is traded for the key, which is then kept in this
// browser's storage, as an outpost's page keeps its key (services/api.service.ts). `npm start`
// opens the chart with such a link and the desktop app loads one, so there's nothing to do there;
// any other browser gets one from `npm start -- --link`, opened or pasted into the page.
//
// The key is kept under the chart it belongs to (the page says which, <meta name="chart-id">):
// the desktop app sees this machine's chart and, in remote mode, another machine's at the same
// address, and one's key is never sent to the other.

const KEY_NAME = "chart-key";
const PLACEHOLDER = "__CHART_ID__"; // (the page as Vite serves it, before the chart's server fills it in)

const chart = () => {
  const id = document.querySelector('meta[name="chart-id"]')?.getAttribute("content") ?? "";
  return /^[0-9a-f]{6,64}$/.test(id) && id !== PLACEHOLDER ? id : "";
};
// Where this chart's key is kept. (A page that doesn't say which chart it is keeps it under the plain name.)
const slot = () => { const id = chart(); return id ? `${KEY_NAME}:${id}` : KEY_NAME; };

// (Else the one kept under the plain name: a browser that signed in before charts said which they were.)
const kept = (): string => { try { return localStorage.getItem(slot()) ?? localStorage.getItem(KEY_NAME) ?? ""; } catch { return ""; } };
const keep = (key: string) => {
  try {
    if (key) return localStorage.setItem(slot(), key);
    localStorage.removeItem(slot());
    localStorage.removeItem(KEY_NAME);
  } catch { /* private mode: it lasts until the page is closed */ }
};

let key = kept();

export const chartToken = () => key;
// The server said the key kept here is no good (a new one was made on the chart's machine).
export const forgetChartKey = () => { key = ""; keep(""); };

// The one-time code in a sign-in link, or in what was pasted for one: the link itself, what comes
// after its #, or the code alone.
export function signInCode(text: string): string | null {
  const t = text.trim();
  return /(?:^|[#&?])k=([0-9a-f]{16,64})(?:$|[&\s])/.exec(t)?.[1] ?? (/^[0-9a-f]{16,64}$/.test(t) ? t : null);
}

// Trade a one-time code for the chart's key. True when it's now kept; the server's words when it
// said no (the link was used, or has lapsed); null when it didn't answer.
async function trade(code: string): Promise<true | string | null> {
  try {
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && typeof j.key === "string") { key = j.key; keep(key); return true; }
    return typeof j.error === "string" ? j.error : `The chart's server answered ${r.status}.`;
  } catch { return null; }
}

// As the page opens: a sign-in code in the address is taken off it and traded for the key. Never
// throws: with no answer, the page opens and says what it needs.
export async function signInChart(): Promise<void> {
  const url = new URL(location.href);
  const code = new URLSearchParams(url.hash.replace(/^#/, "")).get("k");
  if (!code) return;
  history.replaceState(null, "", url.pathname + url.search); // the code doesn't stay in the address bar
  await trade(code); // (not answering, or a link already used: a key already kept here still works)
}

// A sign-in link pasted into the page (the desktop app's window has no address bar to open one in).
// Answers with nothing when the page is signed in, else with what to say.
export async function signInWith(pasted: string): Promise<string | null> {
  const code = signInCode(pasted);
  if (!code) return "That isn't a sign-in link: it ends in #k= and a run of letters and digits.";
  const got = await trade(code);
  return got === true ? null : got ?? "The star chart isn't answering.";
}
