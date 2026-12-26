// The work going in the outposts, as it's told to whoever is about to update Outpost under them:
// the star chart's Updates panel and the Linux box's panel say it in the same words, and the
// updater's own refusal is made of them (services/outposts/update.service.ts asks,
// services/outposts/going.service.ts reads it).

// One outpost with work: the runs going in it and the requests waiting their turn. unsure: what
// else is going there can't be told, so nobody can say it's idle.
export type Going = { name: string; running: number; queued: number; unsure?: true };

const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const total = (g: Going[], of: "running" | "queued") => g.reduce((n, x) => n + x[of], 0);
const named = (g: Going[], of: "running" | "queued") => list(g.filter((x) => x[of] > 0).map((x) => x.name));

// "2 runs are going in Tosche Station and Work. 1 request is waiting in Work. What's going in Lab can't be told".
// "" with nothing going. No full stop at the end: it's a title.
export function goingLine(g: Going[]): string {
  const r = total(g, "running"), q = total(g, "queued"), unsure = g.filter((x) => x.unsure).map((x) => x.name);
  return [
    ...(r ? [`${r === 1 ? "A run is" : `${r} runs are`} going in ${named(g, "running")}`] : []),
    ...(q ? [`${q} ${q === 1 ? "request is" : "requests are"} waiting in ${named(g, "queued")}`] : []),
    ...(unsure.length ? [`What's going in ${list(unsure)} can't be told`] : []),
  ].join(". ");
}

// Why it's worth waiting.
export const UPDATE_UNDER_WORK = "An update changes Outpost's code and packages while they work. What's running keeps the code it started with, but what it opens afresh (a helper it starts, a package) would be the new one. Updating once they're done is surest.";
export const CHECKOUT_UNDER_WORK = "Checking out main changes Outpost's code while they work. What's running keeps the code it started with, but what it opens afresh (a helper it starts) would be main's. Checking it out once they're done is surest.";

// What was sent back with a refusal, kept only where it's what was asked for. Null: no such list.
export function goingFrom(raw: unknown): Going[] | null {
  const g = (raw as { going?: unknown } | null)?.going;
  if (!Array.isArray(g)) return null;
  const count = (n: unknown) => (typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 0);
  const kept = g.flatMap((x: Partial<Record<keyof Going, unknown>> | null) =>
    x && typeof x.name === "string" ? [{ name: x.name.slice(0, 60), running: count(x.running), queued: count(x.queued), ...(x.unsure === true ? { unsure: true as const } : {}) }] : []);
  return kept.length ? kept : null;
}
