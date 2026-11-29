// A linked folder's own commands, each list editable where the folder is shown (Connectors, a project's folders).

import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { Link } from "../types/camp.ts";
import { complain } from "../components/StatusLine.tsx";

import { w, a as an } from "../utils/words.ts";

// Commands the camp runs by itself in a linked folder: checks after a quest changes files there,
// or setup in each new worktree it creates for it.
const COMMANDS = {
  verify: { title: "Checks after changes", noun: "checks", example: "npm run typecheck",
    get hint() { return `Commands the ${w("camp")} runs by itself after ${an("quest")} changes files here, one per line. Results go into the ${w("quest")}'s report.`; } },
  setup: { title: "Setup for new worktrees", noun: "setup", example: "npm ci",
    get hint() { return `Commands the ${w("camp")} runs once in each new worktree it makes for this repository, before the ${w("crew")} starts there, one per line. They run without the sandbox, since installs need the network.`; } },
} as const;
export function LinkCommands({ link, kind, refresh, open }: { link: Link; kind: keyof typeof COMMANDS; refresh: () => void; open?: boolean }) {
  const list = link[kind] ?? [];
  const saved = list.join("\n");
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const c = COMMANDS[kind];
  async function save() {
    try { await api(`/api/links/${kind}`, { name: link.name, commands: text.split("\n") }); refresh(); } catch (e) { complain(errorText(e)); }
  }
  return (
    <details className="checks-edit" open={open ?? !!list.length}>
      <summary>{c.title}{list.length ? ` (${list.length})` : ""}</summary>
      <div className="meta">{c.hint} For example <code>{c.example}</code>.</div>
      <textarea spellCheck={false} aria-label={`${c.title} for ${link.name}`} value={text} onChange={(ev) => setText(ev.target.value)} />
      <div><button type="button" className="btn small primary" disabled={text.trim() === saved} onClick={save}>Save {c.noun}</button></div>
    </details>
  );
}
