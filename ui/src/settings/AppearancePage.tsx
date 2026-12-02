import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api.service.ts";
import { visitorPace, visitorsAtOnce } from "../stores/prefs.store.ts";
import { PALETTES, choosePack, modeNow, paletteNow, seasonChoice, seasonNow, setMode, setPalette, setSeason, type Mode, type PaletteId, type SeasonChoice } from "../stores/themes.store.ts";
import { ALL_SEASONS, SEASONS, seasonById } from "../utils/seasons.ts";
import { VISIT_PACES } from "../visitors/visit.ts";
import { shortDate } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { PackDialog, type PackLine } from "../components/PackDialog.tsx";
import { tryIt } from "../components/StatusLine.tsx";
import { Row } from "./Row.tsx";

const PACK_CREW = ["quartermaster", "scout", "artificer", "scribe", "warden", "wizard"] as const; // in the order the crew is listed

// Decorations (seasons.ts): off, whatever the calendar says, or one by name.
const monthDay = (mmdd: string) => { const [m, d] = mmdd.split("-").map(Number); return shortDate(new Date(2024, m - 1, d)); };
const decorChoices = (): { id: SeasonChoice; name: string; about: string }[] => [
  { id: "", name: "Off", about: "No decorations." },
  { id: "auto", name: "Follow the calendar", about: `${ALL_SEASONS.flatMap((s): string[] => (s.from && s.to ? [`${s.name} from ${monthDay(s.from)} to ${monthDay(s.to)}`] : [])).join("; ")}. Nothing the rest of the year.` },
  ...SEASONS.map((s) => ({ id: s.id, name: s.name, about: s.about })), // about is read now: some of it names the pack's words
];
// Appearance: light or dark, the theme pack, colours and decorations.
export function Appearance({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [theme, setTheme] = useState<Mode>(modeNow);
  const [palette, setPaletteShown] = useState<PaletteId>(paletteNow);
  const [season, setSeasonShown] = useState<SeasonChoice>(seasonChoice);
  const inSeason = seasonById(seasonNow())?.name;
  const pace = visitorPace.use(), many = visitorsAtOnce.use();
  const paceName = VISIT_PACES[pace]?.name ?? "Never";
  const decorNow = season === "auto" ? (inSeason ? `Today that's ${inSeason}.` : "Nothing is in season today.") : season ? seasonById(season)?.about ?? "" : "";
  // The camp keeps the pack (the crew is renamed in what they read and write too); the page wears
  // it at once, colours and all: colours you chose before give way to the pack's.
  const packs = S.packs ?? [];
  const setPack = (id: string) => tryIt(async () => {
    await api("/api/pack", { id });
    choosePack(id, packs);
    setPaletteShown(paletteNow());
    setSeasonShown(seasonChoice()); // a holiday pack brings its decoration
  }, refresh);
  // A pack of your own: the dialog that makes or changes one. The page wears what comes back (App
  // does, when the camp's state changes); the colours shown here follow it.
  const [packDialog, setPackDialog] = useState<{ pack: PackLine | null } | null>(null);
  const closePack = useCallback(() => setPackDialog(null), []);
  useEffect(() => { setPaletteShown(paletteNow()); }, [S.pack, S.packs]);
  return (
    <>
      <Row label="Theme" help="Light or dark. Remembered in this browser.">
        <select aria-label="Theme" value={theme} onChange={(ev) => { const t = ev.target.value as Mode; setTheme(t); setMode(t); }}>
          <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
      </Row>
      <Row label="Theme pack" wide help={<>Renames the {w("camp")}'s own six, for you <b>and for the {w("crew")} too</b>: from the next run on they call themselves and each other by the pack's names in what they write. It also changes a few of the page's words and the orb's colours, and puts its colours on (choose others below whenever you like). Winter, Halloween and New Year put their decoration on as well. Old names still work after @, and history keeps the names it was written with. You can make a pack of your own: it's kept in <code>camp/packs.json</code>, and it leaves the orb's colours as they are.</>}>
        <div className="looks" role="group" aria-label="Theme pack">
          {packs.map((p) => {
            const button = (
              <button key={p.id} type="button" className="look pack" aria-pressed={S.pack === p.id} title={`${p.about} ${PACK_CREW.map((id) => p.crew[id]?.name).filter(Boolean).join(", ")}.`}
                onClick={() => { if (p.id !== S.pack) void setPack(p.id); }}><span aria-hidden="true">{p.crew.quartermaster?.emoji}</span>{p.name}</button>
            );
            return p.custom ? (
              <span key={p.id} className="look-pair">{button}
                <button type="button" className="icon-btn look-edit" aria-label={`Edit the ${p.name} pack`} title={`Edit the ${p.name} pack`} onClick={() => setPackDialog({ pack: p })}>✎</button>
              </span>
            ) : button;
          })}
          <button type="button" className="look pack-new" onClick={() => setPackDialog({ pack: null })}>New pack…</button>
        </div>
        {(S.packsLeftOut ?? []).map((p) => (
          <p key={p.id} className="field-hint pack-left-out" role="note">The pack "{p.id}" in <code>camp/packs.json</code> was left out. {p.why}</p>
        ))}
      </Row>
      {packDialog && (
        <PackDialog pack={packDialog.pack} packs={packs} on={packDialog.pack?.id === S.pack}
          onClose={closePack} onSaved={() => { closePack(); refresh(); }} />
      )}
      <Row label="Colours" help={`${PALETTES.find((p) => p.id === palette)?.about ?? ""} Each has a light and a dark side, and the tour wears it too.`} wide>
        <div className="looks" role="group" aria-label="Colours">
          {PALETTES.map((p) => (
            <button key={p.id} type="button" className={`look p-${p.id}`} aria-pressed={palette === p.id}
              onClick={() => { setPaletteShown(p.id); setPalette(p.id); }}><i aria-hidden="true" />{p.name}</button>
          ))}
        </div>
      </Row>
      <Row label="Decorations" wide help={<>Only for looks: snow, bats or confetti, a string of lights, a tint on the orb, and a little visitor who drops by now and then to do an odd job, on top of any theme pack and colours. Nothing the {w("crew")} reads or writes changes, and the choice is kept in this browser. To rename the {w("crew")} to match, choose the theme pack of the same name. {decorNow} If your system asks for less motion, nothing moves.</>}>
        <div className="looks" role="group" aria-label="Decorations">
          {decorChoices().map((d) => (
            <button key={d.id || "off"} type="button" className="look decor" aria-pressed={season === d.id} title={d.about}
              onClick={() => { setSeasonShown(d.id); setSeason(d.id); }}>{d.name}</button>
          ))}
        </div>
      </Row>
      {season && <Row label="Visitors" wide help="How often a decoration's little visitor drops by to do an odd job, and how many can be about at once. Never keeps them away, and leaves the rest of the decoration as it is. Kept in this browser.">
        <div className="visitor-sliders">
          <label>
            <span>How often</span>
            <input type="range" min={visitorPace.min} max={visitorPace.max} step={1} value={pace} aria-valuetext={paceName}
              onChange={(ev) => visitorPace.set(Number(ev.target.value))} />
            <output>{paceName}</output>
          </label>
          <label>
            <span>At once</span>
            <input type="range" min={visitorsAtOnce.min} max={visitorsAtOnce.max} step={1} value={many} disabled={pace === 0}
              aria-valuetext={`Up to ${many}`} onChange={(ev) => visitorsAtOnce.set(Number(ev.target.value))} />
            <output>{`Up to ${many}`}</output>
          </label>
        </div>
      </Row>}
    </>
  );
}
