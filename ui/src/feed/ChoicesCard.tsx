// Choices a run offered for you to pick from (src/services/run/choices.service.ts), as rows under its
// reply, the way the log's file rows are: each choice's letter, name, a line on what it is and what
// it gives up, and its button at the row's end. Design options a crew member drew have their picture
// at the start of each row, Build this and Tweak, and Tweak all under them; a plain choice has Go with
// this, and Something else under them to answer in your own words. Either is a reply in this
// conversation that names the choice (src/shared/choices.ts), so the turn that takes it up has it.
// Once the conversation has moved on the card stays as a record, saying which was picked.

import { useState } from "react";
import { errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { say } from "../services/bus.service.ts";
import { complain } from "../components/StatusLine.tsx";
import { Button, Field, ImageGrid, Pill, TextArea } from "../parts/parts.tsx";
import { pictureUrl } from "./FileCard.tsx";
import { crewName, plural } from "../utils/format.ts";
import { letterOf, otherText, pickText, type ChoicesOffer, type ChoicesThen } from "../../../src/shared/choices.ts";

// writing: the box is open: for a design's tweak, the choice it's about or "all"; for a plain choice, "other".
type Writing = number | "all" | "other" | null;

export function ChoicesCard({ expId, offer, then }: { expId: string; offer: ChoicesOffer; then?: ChoicesThen }) {
  const [writing, setWriting] = useState<Writing>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<ChoicesThen | null>(null);
  const after = then ?? sent ?? undefined; // what became of them: picking is over
  const open = !after;
  const design = offer.kind === "design";
  const who = offer.who ? crewName(offer.who) : "";

  async function reply(text: string, did: ChoicesThen) {
    setSending(true);
    try { await sendOnce("/api/send", { text, replyTo: expId }, { slot: `choices:${expId}` }); setSent(did); setWriting(null); setNote(""); }
    catch (e) { complain(errorText(e)); }
    finally { setSending(false); }
  }
  const pick = (i: number) => void reply(pickText(offer, i), { picked: letterOf(i) });
  const other = () => {
    if (!note.trim() || writing === null) return;
    void reply(otherText(offer, note, typeof writing === "number" ? writing : undefined), { other: true });
  };
  const toggle = (w: Exclude<Writing, null>) => setWriting(writing === w ? null : w);

  const picked = after && "picked" in after ? after.picked : null;
  const title = design ? `Pick a design${offer.title ? ` · ${offer.title}` : ""}` : offer.title ?? "Pick one";
  const meta = picked ? `Picked ${picked}`
    : after && "other" in after ? (design ? "Tweak asked for" : "Answered another way")
    : after ? "Not picked"
    : `${offer.choices.length} ${plural(offer.choices.length, "option")}${who ? ` · ${who}` : ""}`;

  return (
    <div className="choices" role="group" aria-label={title}>
      <div className="choices-head"><span className="choices-title">{title}</span><span className="pc-meta">{meta}</span></div>
      {offer.choices.map((c, i) => {
        const letter = letterOf(i);
        const src = c.picture ? pictureUrl(c.picture) : null;
        return (
          <div key={letter} className={"choices-row" + (picked && picked !== letter ? " choices-row--off" : "")}>
            {src && (
              <ImageGrid label={`Option ${letter}, ${c.label}`} items={[{ src, alt: `option ${letter}, ${c.label}`, title: `Open ${c.picture}` }]}
                onOpen={() => say({ do: "open-file", path: c.picture! })} />
            )}
            <div className="choices-words">
              <div className="choices-name"><span className="pc-no">{letter}</span>{c.label}
                {c.pick && <Pill tone="live" title="The one I'd take">Recommended</Pill>}
                {picked === letter && <Pill tone="done">Picked</Pill>}
              </div>
              <div className="choices-detail">{c.detail}</div>
              {c.tradeoff && <div className="choices-tradeoff">{c.tradeoff}</div>}
            </div>
            <div className="choices-acts">
              {open && <Button small disabled={sending} onClick={() => pick(i)}>{design ? "Build this" : "Go with this"}</Button>}
              {open && design && <Button small variant="quiet" disabled={sending} aria-pressed={writing === i} onClick={() => toggle(i)}>Tweak</Button>}
              {c.page && <Button small variant="quiet" title={`Open ${c.page}`} onClick={() => say({ do: "open-file", path: c.page! })}>Mockup</Button>}
            </div>
          </div>
        );
      })}
      {open && writing !== null && (
        <div className="choices-write">
          <Field label={writing === "other" ? "What would you rather do?" : writing === "all" ? "What should change in all of them?" : `What should change in ${letterOf(writing)}?`}
            hint={writing === "other" ? "It goes as your reply." : `${who} draws another round. Nothing is built yet.`}>
            <TextArea rows={2} value={note} autoFocus
              placeholder={writing === "other" ? "Something none of these covers" : writing === "all" ? "Tighter spacing, and try a darker header" : "Keep this, but with A's header"}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); other(); } }} />
          </Field>
          <div className="choices-acts">
            <Button small variant="primary" disabled={sending || !note.trim()} onClick={other}>{sending ? "Sending…" : writing === "other" ? "Send" : "Ask for the tweak"}</Button>
            <Button small variant="quiet" disabled={sending} onClick={() => { setWriting(null); setNote(""); }}>Cancel</Button>
          </div>
        </div>
      )}
      {open && (
        <div className="choices-foot">
          <span>{design ? `Or ask ${who} for another round of all of them.` : "Or answer another way."}</span>
          <Button small variant="quiet" disabled={sending} aria-pressed={writing === (design ? "all" : "other")} onClick={() => toggle(design ? "all" : "other")}>
            {design ? "Tweak all" : "Something else"}
          </Button>
        </div>
      )}
    </div>
  );
}
