// A crew member's trading card: a side feature, opened from About on their page (About.tsx) and fetched
// then. The card is in their colour with their mark drawn large, and gets a foil as they earn badges:
// a rainbow sheen, then sparkles and a gold edge (utils/tradingcard.ts says when, and what each face
// says). Flip it for their figures and badges, or save its front as a picture.
//
// Everything on it is what their page already has, in the theme pack's words: it asks the camp nothing.
// A press on the card turns it over, as the Flip button does; the button is the one the keyboard and a
// screen reader use, and the face that's turned away is hidden from both.
import { useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { saveFile } from "../browser/copying.ts";
import { Button, Dialog } from "../parts/parts.tsx";
import { errorText } from "../services/api.service.ts";
import type { AgentDetail } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { INK, PICTURE, cardOf, drawCard, foilLine, pictureName } from "../utils/tradingcard.ts";
import { markFor, partCrew } from "./CrewPicture.tsx";
import { Layer } from "./Dialog.tsx";
import "../styles/trading-card.css";

// Their mark as a picture a canvas can draw: the drawing on the card, in the card's ink.
async function markPicture(drawn: SVGElement | null): Promise<HTMLImageElement | null> {
  if (!drawn) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="648" height="648" viewBox="0 0 24 24" fill="none" stroke="${INK}" stroke-opacity=".9" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${drawn.innerHTML}</svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  return img;
}

/** The card's front as a PNG, drawn to match the card on the page. */
export async function cardPicture(card: ReturnType<typeof cardOf>, el: HTMLElement, emoji: string): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = PICTURE.w; canvas.height = PICTURE.h;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("No 2D canvas here");
  // The faces the picture's words are in: asked for by name, so they're here before anything is drawn.
  await Promise.all(['700 34px "Outpost Display"', '500 11px "Outpost Mono"'].map((f) => document.fonts?.load(f))).catch(() => { /* drawn in what there is */ });
  const mark = await markPicture(el.querySelector<SVGElement>(".tcard-mark")).catch(() => null);
  drawCard(g, card, { colour: getComputedStyle(el).getPropertyValue("--tc").trim(), mark, emoji: mark ? undefined : emoji });
  return await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Couldn't make the picture"))), "image/png"));
}

export function TradingCard({ a, onClose }: { a: AgentDetail; onClose: () => void }) {
  const card = useMemo(() => cardOf(a), [a]);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const mark = markFor(a.id, a.emoji);
  const flip = () => setFlipped((f) => !f);
  async function save() {
    if (!box.current || busy) return;
    setBusy(true); setSaid(null);
    try {
      const name = pictureName(a.name);
      saveFile(name, await cardPicture(card, box.current, a.emoji), "image/png");
      setSaid({ text: `Saving as ${name}` });
    } catch (e) { setSaid({ text: errorText(e), bad: true }); }
    setBusy(false);
  }
  return createPortal(
    <Layer>
      <Dialog title="Trading card" sub={a.name} onClose={onClose} width={400}
        foot={<>
          <Button icon="image" disabled={busy} onClick={() => void save()}>Save as a picture</Button>
          <Button variant="primary" data-autofocus aria-pressed={flipped} onClick={flip}>{flipped ? "Show the front" : "Flip for stats"}</Button>
        </>}>
        <div className="tcard-stage">
          <div ref={box} className={cx("tcard", `tcard--foil${card.foil}`, flipped && "is-flipped")} style={{ "--tc": `var(--c-${partCrew(a.id)})` } as CSSProperties} onClick={flip}>
            <div className="tcard-in">
              <div className="tcard-face tcard-front" aria-hidden={flipped}>
                {mark ? <svg className="tcard-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{mark}</svg> : <span className="tcard-emoji" aria-hidden="true">{a.emoji}</span>}
                <span className="tcard-foil" /><span className="tcard-spark" />
                <div className="tcard-top"><span className="tcard-chip">{card.badges}</span><span className="tcard-chip">{card.level}</span></div>
                <div className="tcard-foot">
                  <span className="tcard-role">{card.role}</span>
                  <span className="tcard-name">{card.name}</span>
                  <span className="tcard-line"><span>{card.streak}</span><span>{card.runs}</span></span>
                </div>
                <span className="tcard-edge" />
              </div>
              <div className="tcard-face tcard-back" aria-hidden={!flipped}>
                <div className="tcard-head"><span className="tcard-name">{card.name}</span><span className="tcard-lv">{card.level}</span></div>
                <dl className="tcard-stats">{card.stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                <div className="tcard-earned"><span className="tcard-label">{card.badges}</span><span>{card.earned.join(" · ") || "None yet"}</span></div>
                <p className="tcard-said">{card.line}</p>
              </div>
            </div>
          </div>
          <p className="tcard-note" role="status" data-tone={said?.bad ? "bad" : undefined}>{said?.text ?? foilLine(card.count)}</p>
        </div>
      </Dialog>
    </Layer>, document.body);
}
