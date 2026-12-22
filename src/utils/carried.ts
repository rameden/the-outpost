// What a log of uses keeps from the lines it lets go of when it's cut to its newest: the first line it
// ever had (when it began) and the last line of everything the kept lines don't name (when that was last
// used). Without them a thing used a month ago and one never used look the same as soon as the log has
// been busy enough to be cut, and whatever goes by "not used since…" retires both, or neither.
//
// They stay in the log itself, marked carried, so one write keeps both and a backup has them together.
// Pure: no files here.

export type Carried = { time: string; carried?: true };

// lines: all of them, oldest first, those carried from before among them. most: how many of the newest
// stay as they are. days: how long the last line of a thing is carried (past it, "a long time ago" is
// all anybody asks). Returns the log as it should be now, and the lines leaving it for the first time.
export function cutTo<T extends Carried>(lines: readonly T[], most: number, keyOf: (l: T) => string, o: { days?: number; now?: number } = {}): { kept: T[]; dropped: T[] } {
  const own = lines.filter((l) => !l.carried);
  if (own.length <= most) return { kept: [...lines], dropped: [] };
  const newest = own.slice(own.length - most), dropped = own.slice(0, own.length - most);
  const leaving = new Set(dropped);
  const old = lines.filter((l) => l.carried || leaving.has(l));
  const named = new Set(newest.map(keyOf));
  const last = new Map<string, T>();
  for (const l of old) if (!named.has(keyOf(l)) && !(Date.parse(last.get(keyOf(l))?.time ?? "") > Date.parse(l.time))) last.set(keyOf(l), l);
  const since = (o.now ?? Date.now()) - (o.days ?? Infinity) * 86_400_000;
  const first = old.find((l) => Number.isFinite(Date.parse(l.time)));
  const stays = new Set([...last.values()].filter((l) => Date.parse(l.time) >= since));
  return { kept: [...old.filter((l) => l === first || stays.has(l)).map((l) => ({ ...l, carried: true as const })), ...newest], dropped };
}
export const ownCount = (lines: readonly Carried[]): number => lines.reduce((n, l) => n + (l.carried ? 0 : 1), 0);
