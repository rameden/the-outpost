// Another view on a finished answer, from someone who wasn't part of it: a second opinion on
// what was said, or a review of what was changed. Whoever you pick steps into the conversation
// for that one turn (they read it, check the same code, and answer in it); the conversation
// stays with whoever it was with. A review ends with findings the page shows as a list.

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { cClass, crewNow, takesQuests } from "../utils/format.ts";
import { partCrew, ringOf } from "../components/CrewPicture.tsx";
import { complain } from "../components/StatusLine.tsx";
import { Avatar, IconButton, Menu, MenuItem, MenuLabel, Popover } from "../parts/parts.tsx";

// kind: what's being asked for. answeredBy: the crew member whose answer this is (they aren't offered).
export function AsideButton({ expId, kind, answeredBy }: { expId: string; kind: "opinion" | "review"; answeredBy?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const crew = crewNow().filter((c) => c.id !== "quartermaster" && c.id !== answeredBy && takesQuests(c));
  if (!crew.length) return null;
  async function ask(id: string) {
    setBusy(true);
    // The camp has the standing brief for each (src/config/review.ts): a review's ends in findings the page shows as a list.
    try { await sendOnce("/api/send", { text: `@${id}`, replyTo: expId, aside: true, brief: kind }); setOpen(false); btn.current?.focus(); }
    catch (e) { complain(errorText(e)); }
    setBusy(false);
  }
  const name = kind === "review" ? "Review changes" : "Second opinion";
  return (
    <>
      <IconButton ref={btn} icon={kind === "review" ? "eye" : "users"} label={`${name}…`} on={open} aria-haspopup="menu" aria-expanded={open}
        title={kind === "review" ? "Have someone else read the diff and list what's wrong with it" : "Have someone else check this answer against the same code and say where it's wrong"}
        onClick={() => setOpen((o) => !o)} />
      {/* At the page's root: a run's card holds what's fixed inside itself (content-visibility, feed.css), and the menu is placed by the window.
          It stays open until the request is in, so a pick that fails can be made again. */}
      {createPortal(
        <Popover open={open} onClose={() => setOpen(false)} anchor={btn} placement="top-end" closeOnPick={false}>
          <Menu label={`${name} from`}>
            <MenuLabel>{name} from</MenuLabel>
            {crew.map((c) => (
              <MenuItem key={c.id} disabled={busy} meta={c.role} onClick={() => ask(c.id)}>
                <Avatar crew={partCrew(c.id)} size={22} className={cClass(c.name) || undefined} {...ringOf(c.id, c.emoji)} />{c.name}
              </MenuItem>
            ))}
          </Menu>
        </Popover>, document.body)}
    </>
  );
}
