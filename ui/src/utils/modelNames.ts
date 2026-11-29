// A model's name as a person reads it. The lists can carry a raw id for a name (Claude Code on a
// subscription names some models by id), and a 1M-context model is the base id with "[1m]" on the
// end: "claude-fable-5-2[1m]" reads "Claude Fable 5.2 · 1M context". The same rule as the server's
// modelName() in src/services/run/agent.service.ts, which names it for the Quartermaster.

import { autoName, isAuto } from "./format.ts";

type Named = { id: string; name: string };
const ONE_M = /\s*\[1m\]$/i;

// "claude-fable-5-2" → "Claude Fable 5.2": words capitalised, the version's numbers joined by dots.
function fromId(id: string): string {
  const parts = id.split("-");
  const words: string[] = [];
  let version: string[] = [];
  for (const p of parts) {
    if (/^\d+$/.test(p)) version.push(p);
    else {
      if (version.length) { words.push(version.join(".")); version = []; }
      words.push(p ? p[0].toUpperCase() + p.slice(1) : p);
    }
  }
  if (version.length) words.push(version.join("."));
  return words.join(" ");
}

// Whether a name is really an id: no spaces and the id's own spelling.
const looksLikeId = (name: string, id: string) => !name || name === id || (!/\s/.test(name) && name.toLowerCase() === id.toLowerCase());

export function friendlyModel(id: string, name?: string, all: readonly Named[] = []): string {
  if (isAuto(id)) return autoName(id);
  const long = ONE_M.test(id) || ONE_M.test(name ?? "");
  const base = id.replace(ONE_M, "");
  const own = (name ?? "").replace(ONE_M, "").replace(/\s*\(1M context\)$/i, "");
  let shown = own && !looksLikeId(own, base) ? own : "";
  if (!shown) {
    const known = all.find((m) => m.id === base && !looksLikeId(m.name, m.id));
    shown = known ? known.name : /^claude-/.test(base) ? fromId(base) : own || base;
  }
  return long ? `${shown} · 1M context` : shown;
}
