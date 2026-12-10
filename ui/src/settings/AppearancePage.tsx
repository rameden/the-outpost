import { useCallback, useState } from "react";
import { api } from "../services/api.service.ts";
import { decorAmbient, decorPiles, garland, showMeter, visitorPace, visitorsAtOnce } from "../stores/prefs.store.ts";
import { GARLANDS } from "../utils/garlands.ts";
import { GarlandIcon } from "../components/GarlandIcon.tsx";
import { PALETTES, choosePack, modeNow, seasonChoice, seasonNow, setLook, setMode, setPalette, setSeason, useLook, type Look, type Mode, type PaletteId, type SeasonChoice, type Side } from "../stores/themes.store.ts";
import { ALL_SEASONS, SEASONS, seasonById, type Effect, type Season, type SeasonId } from "../utils/seasons.ts";
import { VISIT_PACES } from "../visitors/visit.ts";
import { shortDate } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { PackDialog, type PackLine } from "../components/PackDialog.tsx";
import { tryIt } from "../components/StatusLine.tsx";
import { Icon } from "../components/bits.tsx";
import { CrewPicture } from "../components/CrewPicture.tsx";
import { Row } from "./Row.tsx";
import { LookCard, LookGroup, LookNow, LookSheet } from "./LookSheet.tsx";

const PACK_CREW = ["quartermaster", "scout", "artificer", "scribe", "warden", "wizard"] as const; // in the order the crew is listed

// A pack's card shows its six by their pictures and names: the marks drawn for that pack, each in its
// member's colour, or the pack's emoji when it's one of yours.
const crewArt = (p: PackLine) => <span className="look-crew">{PACK_CREW.map((id) => <span key={id} className={`c-${id}`}><CrewPicture id={id} emoji={p.crew[id]?.emoji} pack={p.id} /></span>)}</span>;
const crewNames = (p: PackLine) => PACK_CREW.map((id) => p.crew[id]?.name).filter(Boolean).join(", ");
// The packs in three groups: the everyday ones, the ones that go with a decoration, and yours.
const groupPacks = (packs: PackLine[]) => [
  { heading: "Everyday", packs: packs.filter((p) => !p.custom && !seasonById(p.id)), mine: false },
  { heading: "With a decoration", packs: packs.filter((p) => !p.custom && seasonById(p.id)), mine: false },
  { heading: "Your own", packs: packs.filter((p) => p.custom), mine: true },
].filter((g) => g.packs.length || g.mine);

// Decorations (seasons.ts): off, whatever the calendar says, or one by name. Each card has the
// decoration's own falling thing on it, and when it's in season.
const EFFECT_ART: Record<Effect, string> = { snow: "❄️", bats: "🦇", confetti: "🎉", petals: "🌸", leaves: "🍂", pixels: "👾" };
const monthDay = (mmdd: string) => { const [m, d] = mmdd.split("-").map(Number); return shortDate(new Date(2024, m - 1, d)); };
const decorChoices = (): { id: SeasonChoice; name: string; about: string; when: string; art: string }[] => [
  { id: "", name: "Off", about: "No decorations.", when: "No decorations", art: "–" },
  { id: "auto", name: "Follow the calendar", about: `${ALL_SEASONS.flatMap((s): string[] => (s.from && s.to ? [`${s.name} from ${monthDay(s.from)} to ${monthDay(s.to)}`] : [])).join("; ")}. Nothing the rest of the year.`, when: "Each in its season", art: "📅" },
  ...SEASONS.map((x) => { const s: Season = x; return { id: x.id, name: s.name, about: s.about, when: s.from && s.to ? `${monthDay(s.from)} to ${monthDay(s.to)}` : "Any time", art: s.effect ? EFFECT_ART[s.effect] : "✨" }; }), // about is read now: some of it names the pack's words
];
// Which side wears a palette: a sun for light mode, a moon for dark.
const SIDES: { side: Side; icon: "sun" | "moon"; name: string }[] = [{ side: "light", icon: "sun", name: "Light" }, { side: "dark", icon: "moon", name: "Dark" }];
const paletteName = (id: PaletteId) => PALETTES.find((p) => p.id === id)?.name ?? id;
function sideMarks(look: Look, id: PaletteId) {
  const on = SIDES.filter((s) => look[s.side] === id);
  if (!on.length) return undefined;
  return <>{on.map((s) => <span key={s.side} className="look-side" role="img" aria-label={`${s.name} mode`} title={`${s.name} mode wears these`}><Icon name={s.icon} /></span>)}</>;
}

// What a decoration hangs under the top bar, chosen on its card in the sheet: one small picture per
// choice, stacked down the card's right side, the one it wears marked. Choosing one changes only
// what that decoration hangs, not which decoration is on.
function GarlandPick({ season, name }: { season: SeasonId; name: string }) {
  const hung = garland.use(season);
  return (
    <span className="garland-pick" role="group" aria-label={`What ${name} hangs under the top bar`}>
      {GARLANDS[season].options.map((o) => (
        <button key={o.id} type="button" className="garland-opt" aria-pressed={hung === o.id} aria-label={o.name} title={o.name}
          onClick={() => garland.set(season, o.id)}><GarlandIcon id={o.id} /></button>
      ))}
    </span>
  );
}

// How a decoration shows, under its cards in the sheet while one is on: how much of it, whether
// anything piles up along the bottom, and its visitors (while it isn't ambient). Each is the same
// for every decoration, and kept in this browser.
function DecorOptions() {
  const ambient = decorAmbient.use(), piles = decorPiles.use();
  const pace = visitorPace.use(), many = visitorsAtOnce.use();
  const paceName = VISIT_PACES[pace]?.name ?? "Never";
  return (
    <section className="look-group look-options" aria-label="How the decoration shows">
      <h3>How it shows</h3>
      <div className="look-option">
        <span className="look-option-text"><b>How much</b><small>Everything is the whole decoration: what falls, the lights, and the scene along the bottom with its visitors. Ambient keeps what falls, the lights and what piles up along the bottom, with no visitors.</small></span>
        <div className="seg" role="group" aria-label="How much of the decoration">
          <button type="button" className="seg-btn" aria-pressed={!ambient} onClick={() => decorAmbient.set(false)}>Everything</button>
          <button type="button" className="seg-btn" aria-pressed={ambient} onClick={() => decorAmbient.set(true)}>Ambient</button>
        </div>
      </div>
      <div className="look-option">
        <span className="look-option-text"><b>Piles along the bottom</b><small>The snow, leaves, petals, confetti or blocks that build up along the bottom of the window, and the scene the visitors build and play in. Off keeps the bottom clear; what falls, the lights and the visitors stay.</small></span>
        <label className="switch"><input type="checkbox" checked={piles} aria-label="Piles along the bottom" onChange={(ev) => decorPiles.set(ev.target.checked)} /> {piles ? "On" : "Off"}</label>
      </div>
      {!ambient && (
        <div className="look-option">
          <span className="look-option-text"><b>Visitors</b><small>How often a little visitor drops by to do an odd job, and how many can be about at once. Never keeps them away.</small></span>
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
        </div>
      )}
    </section>
  );
}

// Appearance: light or dark, the theme pack, colours and decorations.
export function Appearance({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [theme, setTheme] = useState<Mode>(modeNow);
  // The colours of each side, and the side showing: what you pick goes on that side.
  const look = useLook();
  const palette = look[look.side];
  const [season, setSeasonShown] = useState<SeasonChoice>(seasonChoice);
  const decors = decorChoices();
  const decorNow = decors.find((d) => d.id === season) ?? decors[0];
  const inSeason = seasonById(seasonNow())?.name;
  const decorAbout = season === "auto" ? (inSeason ? `Today that's ${inSeason}.` : "Nothing is in season today.") : season ? seasonById(season)?.about : "No decorations.";
  const paletteLine = PALETTES.find((p) => p.id === palette);
  // Which sheet of choices is open, if any.
  const [sheet, setSheet] = useState<"pack" | "colours" | "decor" | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  // The camp keeps the pack (the crew is renamed in what they read and write too); the page wears
  // it at once, colours and all: colours you chose before give way to the pack's.
  const packs = S.packs ?? [];
  const packNow = packs.find((p) => p.id === S.pack) ?? packs[0];
  const packGroups = groupPacks(packs);
  const setPack = (id: string) => tryIt(async () => {
    await api("/api/pack", { id });
    choosePack(id, packs);
    setSeasonShown(seasonChoice()); // a holiday pack brings its decoration
  }, refresh);
  // A pack of your own: the dialog that makes or changes one. The page wears what comes back (App
  // does, when the camp's state changes); the colours shown here follow it.
  const [packDialog, setPackDialog] = useState<{ pack: PackLine | null } | null>(null);
  const meterShown = showMeter.use();
  const closePack = useCallback(() => setPackDialog(null), []);
  return (
    <>
      <Row label="Theme" help="Light or dark. Remembered in this browser.">
        <select aria-label="Theme" value={theme} onChange={(ev) => { const t = ev.target.value as Mode; setTheme(t); setMode(t); }}>
          <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
      </Row>
      <Row label="Theme pack" wide help={<>Renames the {w("camp")}'s own six, for you <b>and for the {w("crew")} too</b>: from the next run on they call themselves and each other by the pack's names in what they write. It also changes a few of the page's words and the orb's colours, and puts its colours on (choose others below whenever you like). Winter, Halloween and New Year put their decoration on as well. Old names still work after @, and history keeps the names it was written with. You can make a pack of your own: it's kept in <code>camp/packs.json</code>, and it leaves the orb's colours as they are.</>}>
        <LookNow art={packNow && crewArt(packNow)} name={packNow?.name ?? "Guild"} about={packNow && crewNames(packNow)} change="Change theme pack" onChange={() => setSheet("pack")} />
        {(S.packsLeftOut ?? []).map((p) => (
          <p key={p.id} className="field-hint pack-left-out" role="note">The pack "{p.id}" in <code>camp/packs.json</code> was left out. {p.why}</p>
        ))}
      </Row>
      {sheet === "pack" && (
        <LookSheet title="Theme pack" onClose={closeSheet}>
          {packGroups.map((g) => (
            <LookGroup key={g.heading} label={g.heading} heading={g.heading}>
              {g.packs.map((p) => {
                const card = (
                  <LookCard key={p.id} className="pack" art={crewArt(p)} name={p.name} about={crewNames(p)} on={S.pack === p.id}
                    title={p.about} onPick={() => { if (p.id !== S.pack) void setPack(p.id); }} />
                );
                return p.custom ? (
                  <span key={p.id} className="look-pair">{card}
                    <button type="button" className="icon-btn look-edit" aria-label={`Edit the ${p.name} pack`} title={`Edit the ${p.name} pack`} onClick={() => { closeSheet(); setPackDialog({ pack: p }); }}>✎</button>
                  </span>
                ) : card;
              })}
              {g.mine && <button type="button" className="look-card pack-new" onClick={() => { closeSheet(); setPackDialog({ pack: null }); }}>New pack…</button>}
            </LookGroup>
          ))}
        </LookSheet>
      )}
      {packDialog && (
        <PackDialog pack={packDialog.pack} packs={packs} on={packDialog.pack?.id === S.pack}
          onClose={closePack} onSaved={() => { closePack(); refresh(); }} />
      )}
      <Row label="Colours" help="Each has a light and a dark side. What you pick goes on the mode showing, so light and dark can each keep their own; the tour wears them too." wide>
        <LookNow art={<i className={`look-swatch p-${palette}`} />} name={paletteLine?.name ?? ""} change="Change colours" onChange={() => setSheet("colours")}
          about={look.light === look.dark ? paletteLine?.about : (
            <span className="look-sides">{SIDES.map((s) => <span key={s.side} className={s.side === look.side ? "look-showing" : undefined}><span className="look-side" role="img" aria-label={`${s.name} mode:`}><Icon name={s.icon} /></span>{paletteName(look[s.side])}</span>)}</span>
          )} />
      </Row>
      {sheet === "colours" && (
        <LookSheet title="Colours" onClose={closeSheet}>
          <div className="look-for">
            <span>Choosing for</span>
            <div className="seg" role="group" aria-label="Choosing colours for">
              {SIDES.map((s) => (
                <button key={s.side} type="button" className="seg-btn" aria-pressed={look.side === s.side} onClick={() => { if (look.side !== s.side) { setTheme(s.side); setMode(s.side); } }}>
                  <Icon name={s.icon} /> {s.name}
                </button>
              ))}
            </div>
          </div>
          <LookGroup label="Colours">
            {PALETTES.map((p) => (
              <LookCard key={p.id} className="colours" art={<i className={`look-swatch p-${p.id}`} />} name={p.name} about={p.about} on={palette === p.id}
                marks={sideMarks(look, p.id)} onPick={() => setPalette(p.id)} />
            ))}
          </LookGroup>
        </LookSheet>
      )}
      <Row label="Decorations" wide help={<>Only for looks: snow, bats or confetti, something hung under the top bar (the little pictures down each card choose what), a tint on the orb, and a little visitor who drops by now and then to do an odd job, on top of any theme pack and colours. Nothing the {w("crew")} reads or writes changes, and the choice is kept in this browser. To rename the {w("crew")} to match, choose the theme pack of the same name. How much of it shows, whether anything piles up along the bottom, and its visitors are under Change. If your system asks for less motion, nothing moves.</>}>
        <LookNow art={decorNow.art} name={decorNow.name} about={decorAbout} change="Change decorations" onChange={() => setSheet("decor")} />
      </Row>
      <Row label="Show context and limits in the message box" help={`A small meter at the message box's edge: how full this conversation's context was at the end of its last run, and ${S.runtime === "claude-code" ? "how much of your plan's tightest limit is used, with when it resets" : "the latest run's spend against the budget, when one is set"}. It turns amber at 80% and red at 95%; hover it for both in full and a link to Usage. Remembered in this browser.`}>
        <label className="switch"><input type="checkbox" checked={meterShown} aria-label="Show context and limits in the message box" onChange={(ev) => showMeter.set(ev.target.checked)} /> {meterShown ? "Shown" : "Hidden"}</label>
      </Row>
      <Row label="Ledger look" help="A cleaner layout we are trying out. Off is the look you know.">
        <label className="switch"><input type="checkbox" checked={look.ledger} aria-label="Ledger look" onChange={(ev) => setLook(ev.target.checked ? "ledger" : "")} /> {look.ledger ? "On" : "Off"}</label>
      </Row>
      {sheet === "decor" && (
        <LookSheet title="Decorations" onClose={closeSheet}>
          <LookGroup label="Decorations">
            {decors.map((d) => {
              const card = <LookCard key={d.id || "off"} className="decor" art={d.art} name={d.name} about={d.when} title={d.about} on={season === d.id}
                onPick={() => { setSeasonShown(d.id); setSeason(d.id); }} />;
              // A decoration's top bar choices sit down the card's right side, as small pictures.
              return d.id && d.id !== "auto" && GARLANDS[d.id] ? <span key={d.id} className="look-pair decor-pair">{card}<GarlandPick season={d.id} name={d.name} /></span> : card;
            })}
          </LookGroup>
          {season && <DecorOptions />}
        </LookSheet>
      )}
    </>
  );
}
