// Quitting while a run is going. When the app started the star chart, quitting the app stops the
// chart, and the chart stops the outposts it started: a run going in one of them is cut off. So the
// app asks the chart what it would stop (GET /api/quitting, scripts/launch.ts) and warns first.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/quitting.test.ts). main.ts does
// the asking and shows the box.

// An outpost the chart would stop, and how many runs are going in it.
export type Stop = { name: string; runs: number };

// The chart's key, as its file holds it (camp/.chart-key in the checkout: CHART_KEY_FILE, under the
// checkout's folder). Everything asked of the chart takes it (scripts/launch.ts), and the app reads
// it from the checkout it runs, as anything you run yourself can, and proves it holds it. Null when the text isn't one.
export const CHART_KEY_FILE = ["camp", ".chart-key"] as const;
// The header the app and the panel ask the chart with: a proof of the key, never the key itself
// (src/utils/keyedask.ts), so whatever has taken the chart's port is sent nothing usable.
export const CHART_PROOF = "x-hub-proof";
export function chartKeyIn(text: string): string | null {
  const key = text.trim();
  return /^[0-9a-f]{48}$/.test(key) ? key : null;
}

// The one-time sign-in link in what the chart answered when asked for one (POST /api/login/link),
// if it's for the chart at this port on this machine: the address the app's chart window loads.
export function chartLinkIn(raw: unknown, port: number): string | null {
  const link = (raw as { link?: unknown } | null)?.link;
  return typeof link === "string" && new RegExp(`^http://localhost:${port}/#k=[0-9a-f]{16,64}$`).test(link) ? link : null;
}

// What the chart answered, kept only where it's what was asked for.
export function stopsIn(raw: unknown): Stop[] {
  const list = (raw as { stops?: unknown } | null)?.stops;
  if (!Array.isArray(list)) return [];
  return list.flatMap((s: { name?: unknown; runs?: unknown } | null) =>
    s && typeof s.name === "string" && typeof s.runs === "number" && Number.isInteger(s.runs) && s.runs >= 0 ? [{ name: s.name.slice(0, 60), runs: s.runs }] : []);
}

const runs = (n: number) => (n === 1 ? "A run is" : `${n} runs are`);
const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// What to say before quitting (or restarting, which quits first), or null when no run is going and there's nothing to ask.
export function quitWarning(stops: Stop[], how: "Quitting" | "Restarting" = "Quitting"): { message: string; detail: string } | null {
  const busy = stops.filter((s) => s.runs > 0);
  if (!busy.length) return null;
  const total = busy.reduce((n, s) => n + s.runs, 0);
  const one = total === 1;
  return {
    message: `${runs(total)} going in ${list(busy.map((s) => s.name))}`,
    detail: `${how} stops the outposts the star chart started, and cuts ${one ? "it" : "them"} off. ${one ? "It stays" : "They stay"} on record: start the outpost again and Resume picks ${one ? "it" : "each"} up where it stopped.`,
  };
}
