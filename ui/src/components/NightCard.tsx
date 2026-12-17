// "While you were away": what the night shift (src/services/jobs/nightshift.service.ts) left for the morning, on Today.
//
// Mostly the night shift drafts and reports: memory tidies drafted and waiting for your say, and what
// housekeeping could clear. The one thing it does on its own is archive notes nobody has used in 45
// days (90 for a project's): those are listed with why each went, and come back from Memory (Undo
// for 7 days, or Restore in the place's Archived fold). A night on record from before the archive
// listed old lines without moving them, and still reads that way. Dismiss marks it read.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { plural, shown, when } from "../utils/format.ts";
import type { HomePage } from "../types/camp.ts";
import { LinkButton, NightCard as NightCardPart, type NightLine } from "../parts/parts.tsx";

import { a as an } from "../utils/words.ts";
export type Night = NonNullable<HomePage["night"]>;
const names = (list: { name: string }[]) => list.map((x) => x.name).join(", ");
type Stale = Night["stale"][number];
// Listed, not moved: a night from before the archive (as the server's nightLine reads it).
const onlyListed = (stale: Stale[]) => stale.every((s) => !s.reason || s.reason === "old");
// Why a note went to the archive.
const whyGone = (s: Stale) => s.reason === "missing-path" ? "names a path that's gone" : `not used in ${s.where.startsWith("project:") ? 90 : 45} days`;

// onOpenInbox: where the drafts wait for your say (Activity → Inbox). onOpenMemory: the lines themselves.
export function NightCard({ night, onOpenMemory, onOpenInbox = onOpenMemory, onDone }: { night: Night; onOpenMemory: () => void; onOpenInbox?: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function dismiss() {
    setBusy(true); setNote("");
    try { await api("/api/night/seen", {}); onDone(); } catch (e) { setNote(errorText(e)); }
    setBusy(false);
  }
  const { tidied, stale, housekeeping } = night;
  const archived = stale.length > 0 && !onlyListed(stale);
  // "Memory", in a fold's closing line: the way to the lines themselves.
  const memory = <LinkButton inherit onClick={onOpenMemory}>Memory</LinkButton>;
  const lines: NightLine[] = [];
  if (tidied.length > 0) lines.push({
    text: <>Drafted {plural(tidied.length, "a shorter version of 1 memory", `shorter versions of ${tidied.length} memories`)}</>, meta: `(${names(tidied)})`,
    action: { label: <>Look {tidied.length === 1 ? "it" : "them"} over</>, onClick: onOpenInbox },
  });
  if (archived) lines.push({ fold: {
    summary: <>Archived {plural(stale.length, "1 unused note", `${stale.length} unused notes`)}</>,
    items: stale.map((s) => ({ text: s.text, meta: `${s.name} · ${s.date ? `${s.date} · ` : ""}${whyGone(s)}` })),
    foot: <>Recall still finds them. Put one back from {memory}: Undo for 7 days, or Restore in its place's Archived fold.</>,
  } });
  if (stale.length > 0 && !archived) lines.push({ fold: {
    summary: <>{plural(stale.length, "1 old line", `${stale.length} old lines`)} worth a look</>,
    items: stale.map((s) => ({ text: s.text, meta: `${s.name} · ${s.date}` })),
    foot: <>Not pinned, and more than 90 days old. Nothing was changed: keep, pin or remove them in {memory}.</>,
  } });
  if (housekeeping.length > 0) lines.push({
    text: <>Housekeeping could {housekeeping.map((f) => shown(f.title)).join("; ")}{night.frees ? ` (about ${night.frees})` : ""}.</>,
    meta: <>Nothing was cleared: ask for {an("camp")} cleanup when you want it done.</>,
  });
  for (const n of night.notes) lines.push({ meta: n });
  return (
    <NightCardPart meta={<>Night shift, {when(night.finished)}</>} lines={lines} busy={busy} onDismiss={dismiss}
      foot={note ? <span role="alert">{note}</span> : archived ? "Besides archiving those notes, it only drafted and reported." : "It only drafted and reported. Nothing was applied or deleted."} />
  );
}
