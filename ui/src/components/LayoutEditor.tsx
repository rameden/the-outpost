// The layout editor: a small map of the page's zones. Click a zone to choose what it shows, add
// a zone beside it, or remove it; drag the lines between zones to resize them. Drag a zone onto
// another and the two trade places; onto another's edge, and it moves in beside it. Changes
// apply to the page behind as you make them, and are remembered in this browser.

import { useState, type DragEvent } from "react";
import { addZone, assign, canAssign, canRemove, defaultLayout, dirOf, dropPart, fitsContent, isGrow, MAX_ZONES, partName, PARTS, placed, removeZone, setSize, zonesOf, type Drop, type Layout, type Part, type Side, type Size, type Zone } from "../utils/layout.ts";
import { cx } from "../utils/format.ts";
import { Icon, type IconName } from "./bits.tsx";
import { Button, Chip, Dialog, Field, Select } from "../parts/parts.tsx";
import { LayoutFrame } from "./Zones.tsx";
import { Layer } from "./Dialog.tsx";
// What only the editor draws, out of the page's first stylesheet (styles/index.css says why).
import "../styles/layout-editor.css";

const MAP_WIDTH = 596;
const PART_ICON: Record<Part, IconName> = { chat: "reply", history: "list", roster: "users", files: "folder", notes: "note", terminal: "terminal" };
const SIDES: { side: Side; label: string }[] = [{ side: "left", label: "← Left" }, { side: "right", label: "Right →" }, { side: "above", label: "↑ Above" }, { side: "below", label: "↓ Below" }];
type Mode = "grow" | "px";
const modeOf = (s: Size): Mode => (isGrow(s) ? "grow" : "px");

// Where on a zone something is being dropped: near an edge is beside it on that side, anywhere
// else is into it.
const EDGE = 0.25;
export function dropSpot(box: { left: number; top: number; width: number; height: number }, x: number, y: number): Drop {
  if (!(box.width > 0 && box.height > 0) || !Number.isFinite(x + y)) return "into";
  const fx = (x - box.left) / box.width, fy = (y - box.top) / box.height;
  const near = Math.min(fx, 1 - fx, fy, 1 - fy);
  if (near > EDGE) return "into";
  return near === fx ? "left" : near === 1 - fx ? "right" : near === fy ? "above" : "below";
}

// How big a zone is on the page right now, along the split it sits in (for "keep this size").
function sizeOnPage(zone: Zone): number | null {
  const el = document.querySelector<HTMLElement>(`.zones [data-zone="${zone.id}"]`);
  const r = el?.getBoundingClientRect();
  if (!el || !r) return null;
  const px = el.dataset.in === "row" ? r.width : r.height;
  return px > 0 ? Math.round(px) : null;
}

export function LayoutEditor({ layout, onChange, onClose, select }: {
  layout: Layout; onChange: (next: Layout) => void; onClose: () => void; select?: string;
}) {
  const zones = zonesOf(layout);
  const [picked, setPicked] = useState<string>(select ?? zones.find((z) => z.part === "chat")?.id ?? zones[0].id);
  const zone = zones.find((z) => z.id === picked) ?? zones[0];
  const full = zones.length >= MAX_ZONES;
  const unplaced = PARTS.filter((p) => !placed(layout, p.id));
  const fitted = fitsContent(zone, dirOf(layout, zone.id) ?? "row"); // the roster's bar: no size of its own
  // A part being dragged, and the zone (and the spot on it) it's over.
  const [carried, setCarried] = useState<Part | null>(null);
  const [over, setOver] = useState<{ id: string; where: Drop } | null>(null);


  // The map has the window's own shape, so what you arrange is what you get.
  const w = typeof innerWidth === "number" && innerWidth > 0 ? innerWidth : 1280, h = typeof innerHeight === "number" && innerHeight > 0 ? innerHeight : 800;
  const mapHeight = Math.round(Math.min(380, Math.max(240, MAP_WIDTH * (h / w))));
  const scale = { x: MAP_WIDTH / w, y: mapHeight / h };

  function add(side: Side) {
    const r = addZone(layout, zone.id, side);
    if (!r.id) return;
    onChange(r.layout);
    setPicked(r.id); // so you can say what goes in it straight away
  }
  function remove() {
    const next = removeZone(layout, zone.id);
    onChange(next);
    setPicked(zonesOf(next).find((z) => z.part === "chat")?.id ?? zonesOf(next)[0].id);
  }
  function setMode(mode: Mode) {
    const size: Size = mode === "grow" ? { grow: 1 } : { px: sizeOnPage(zone) ?? 280 };
    onChange(setSize(layout, zone.id, size));
  }
  // Whether the part being carried can be dropped there: not onto itself, and (for a part that
  // isn't on the page yet, beside a zone) only while there's room for another zone.
  const lands = (z: Zone, where: Drop) => !!carried && dropPart(layout, carried, z.id, where).layout !== layout;
  function onDragOver(ev: DragEvent<HTMLElement>, z: Zone) {
    if (!carried) return;
    const where = dropSpot(ev.currentTarget.getBoundingClientRect(), ev.clientX, ev.clientY);
    if (!lands(z, where)) { if (over?.id === z.id) setOver(null); return; }
    ev.preventDefault(); // (this is what lets it be dropped here)
    if (over?.id !== z.id || over.where !== where) setOver({ id: z.id, where });
  }
  function onDrop(ev: DragEvent<HTMLElement>, z: Zone) {
    ev.preventDefault();
    const where = dropSpot(ev.currentTarget.getBoundingClientRect(), ev.clientX, ev.clientY);
    const r = carried ? dropPart(layout, carried, z.id, where) : null;
    setCarried(null); setOver(null);
    if (!r?.id) return;
    onChange(r.layout);
    setPicked(r.id);
  }
  const carry = (part: Part) => ({
    draggable: true,
    onDragStart: (ev: DragEvent<HTMLElement>) => { ev.dataTransfer?.setData("text/plain", part); if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move"; setCarried(part); },
    onDragEnd: () => { setCarried(null); setOver(null); },
  });

  return (
    <Layer className="layout-layer">
      <Dialog title="Layout" width={644} onClose={onClose}
        foot={<>
          <span className="pc-foot__left"><Button variant="quiet" onClick={() => { const next = defaultLayout(); onChange(next); setPicked("z3"); }}>Reset</Button></span>
          <Button variant="primary" data-autofocus onClick={onClose}>Done</Button>
        </>}>
        <p className="layout-hint">Click a zone to change it. Drag one onto another to trade places, or onto its edge to move it beside. Drag the lines to resize.</p>

        <div className="layout-map" style={{ height: mapHeight }}>
          <LayoutFrame layout={layout} onChange={onChange} scale={scale} className="map-root">
            {(z) => (
              <Button className={cx("map-zone", !z.part && "empty", carried && carried === z.part && "carried", over?.id === z.id && `drop-${over.where}`)} aria-pressed={z.id === zone.id}
                aria-label={`${partName(z.part)} zone`} title={z.part ? PARTS.find((p) => p.id === z.part)?.about : "Nothing here yet"} onClick={() => setPicked(z.id)}
                {...(z.part ? carry(z.part) : {})} onDragOver={(ev) => onDragOver(ev, z)} onDragLeave={() => { if (over?.id === z.id) setOver(null); }} onDrop={(ev) => onDrop(ev, z)}>
                {z.part && <Icon name={PART_ICON[z.part]} />}<span>{partName(z.part)}</span>
              </Button>
            )}
          </LayoutFrame>
        </div>

        <div className="layout-zone">
          <Field label="This zone shows">
            <Select aria-label="This zone shows" value={zone.part ?? ""} onChange={(ev) => onChange(assign(layout, zone.id, (ev.target.value || null) as Part | null))}>
              <option value="" disabled={!canAssign(layout, zone.id, null)}>Nothing (empty)</option>
              {PARTS.map((p) => {
                const elsewhere = placed(layout, p.id) && zone.part !== p.id;
                return <option key={p.id} value={p.id} disabled={!canAssign(layout, zone.id, p.id)}>{p.name}{elsewhere ? " (swap places)" : ""}</option>;
              })}
            </Select>
          </Field>
          <Field label="Its size">
            <Select aria-label="Its size" value={fitted ? "auto" : modeOf(zone.size)} disabled={fitted}
              title={fitted ? "The roster's bar is always as tall as what's in it: slim, or opened up into cards" : undefined} onChange={(ev) => setMode(ev.target.value as Mode)}>
              <option value="grow">Shares the leftover space</option>
              <option value="px">Stays the size it is now</option>
              {fitted && <option value="auto">Fits what's in it</option>}
            </Select>
          </Field>
          <div className="layout-add" role="group" aria-label="Add a zone beside it">
            <span>Add a zone beside it</span>
            {SIDES.map((s) => (
              <Button key={s.side} small disabled={full} aria-label={`Add a zone ${s.side === "left" || s.side === "right" ? `to the ${s.side}` : s.side}`}
                title={full ? `A layout holds up to ${MAX_ZONES} zones` : undefined} onClick={() => add(s.side)}>{s.label}</Button>
            ))}
            <Button small variant="danger" disabled={!canRemove(layout, zone.id)}
              title={zone.part === "chat" ? "Chat needs a zone. Put Chat somewhere else first." : zones.length === 1 ? "The last zone stays" : "Remove this zone. What it showed is taken off the page."}
              onClick={remove}>Remove zone</Button>
          </div>
        </div>
        {zone.part === "chat" && <p className="layout-hint">Chat always has a zone. To move it, pick a zone that shows something else and set that one to Chat.</p>}
        <p className="layout-hint layout-note">
          {unplaced.length ? <>Not on the page: {unplaced.map((p) => <span key={p.id} className="map-chip" title={`Drag ${p.name} onto a zone`} {...carry(p.id)}><Chip icon={PART_ICON[p.id]}>{p.name}</Chip></span>)} Drag one onto a zone, or pick a zone and choose it, to bring it back. </> : null}
          History, Files and the terminal each close to a slim tab on the page, and Files shows only while a folder is attached.
        </p>
      </Dialog>
    </Layer>
  );
}
