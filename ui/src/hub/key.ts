// What the star chart's page asks its server with. From this machine, the token the server wrote
// into the page as it served it (scripts/launch.ts). From another machine (LAN mode, or the relay)
// the page comes without one, and asks with the chart's own key instead: a one-time sign-in link
// (…/#k=<code>, from npm start -- --link) is traded for it, and it's kept in this browser's storage
// for this address alone, as an outpost's page keeps its key (services/api.service.ts).

const KEY_NAME = "chart-key";
const PLACEHOLDER = "__HUB_TOKEN__"; // (the page as Vite serves it, before the chart's server fills it in)

const kept = (): string => { try { return localStorage.getItem(KEY_NAME) ?? ""; } catch { return ""; } };
const keep = (key: string) => { try { if (key) localStorage.setItem(KEY_NAME, key); else localStorage.removeItem(KEY_NAME); } catch { /* private mode: it lasts until the page is closed */ } };

const inPage = () => {
  const t = document.querySelector('meta[name="hub-token"]')?.getAttribute("content") ?? "";
  return t === PLACEHOLDER ? "" : t;
};
let key = kept();

export const chartToken = () => inPage() || key;
// The server said the key kept here is no good (a new one was made on the chart's machine).
export const forgetChartKey = () => { key = ""; keep(""); };

// As the page opens: a sign-in code in the address is taken off it and traded for the key. Never
// throws: with no answer, the page opens and says what it needs.
export async function signInChart(): Promise<void> {
  const url = new URL(location.href);
  const code = new URLSearchParams(url.hash.replace(/^#/, "")).get("k");
  if (!code) return;
  history.replaceState(null, "", url.pathname + url.search); // the code doesn't stay in the address bar
  if (inPage()) return; // this machine's page has its token already
  try {
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && typeof j.key === "string") { key = j.key; keep(key); }
  } catch { /* not answering: a key already kept here still works */ }
}
