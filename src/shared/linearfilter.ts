// A Linear filter (team, state, assignee, label) as words, and a trigger's own filter laid over
// the camp's. Kept here because the page says the same words the server does.

export type LinearFilterParts = { team: string; state: string; assignee: string; label: string };

// A filter as words, for the page and for a trigger's brief.
export function filterWords(f: LinearFilterParts): string {
  const a = f.assignee.trim().toLowerCase();
  return [
    a === "me" || !a ? "assigned to me" : a === "none" ? "unassigned" : a === "anyone" ? "anyone's" : `assigned to ${f.assignee.trim()}`,
    f.team.trim() ? `in ${f.team.trim().toUpperCase()}` : "in every team",
    f.state.trim() ? `in “${f.state.trim()}”` : "not done",
    f.label.trim() ? `labelled “${f.label.trim()}”` : "",
  ].filter(Boolean).join(", ");
}

// A trigger's filter: each part it fills in replaces that part of the camp's own; the parts it
// leaves empty stay as the camp's.
export function overFilter(saved: LinearFilterParts, own?: Partial<LinearFilterParts> | null): LinearFilterParts {
  const out = { ...saved };
  for (const k of ["team", "state", "assignee", "label"] as const) {
    const v = String(own?.[k] ?? "").trim();
    if (v) out[k] = v;
  }
  return out;
}
