import { useCallback, useState, type ReactNode } from "react";
import { api } from "../services/api.service.ts";
import { decorAmbient, decorBank, decorPiles, garland, showMeter, tradingCards, visitorPace, visitorsAtOnce } from "../stores/prefs.store.ts";
import { GARLANDS } from "../utils/garlands.ts";
import { GarlandIcon } from "../components/GarlandIcon.tsx";
import { PALETTES, choosePack, modeNow, seasonChoice, seasonNow, setMode, setPalette, setSeason, useLook, type Look, type Mode, type PaletteId, type SeasonChoice, type Side } from "../stores/themes.store.ts";
import { ALL_SEASONS, SEASONS, seasonById, type Effect, type Season, type SeasonId } from "../utils/seasons.ts";
import { VISIT_PACES } from "../visitors/visit.ts";
import { shortDate } from "../utils/format.ts";
import { badgeWords, many, w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { PackDialog, type PackLine } from "../components/PackDialog.tsx";
import { tryIt } from "../components/StatusLine.tsx";
import { Icon } from "../components/bits.tsx";
import { Button, Segmented, Select, SettingRow, Slider, Toggle, type IconName } from "../parts/parts.tsx";
import { CrewPicture } from "../components/CrewPicture.tsx";
import { LookCard, LookGroup, LookNow, LookSheet } from "./LookSheet.tsx";

const PACK_CREW = ["quartermaster", "scout", "artificer", "scribe", "warden", "wizard", "surveyor"] as const; // in the order the crew is listed

// A pack's card shows its seven by their pictures and names: the marks drawn for that pack, each in its
// member's colour, or the pack's emoji when it's one of yours.
// They sit on the pack's own colours (the page's, for a pack that suggests none), on the side showing.
const crewArt = (p: PackLine, side: Side) => {
  const ink = p.palette && p.palette in PALETTE_INKS ? PALETTE_INKS[p.palette as PaletteId][side] : null;
  return <span className="look-crew" style={ink ? { background: ink[0] } : undefined}>{PACK_CREW.map((id) => <span key={id} className={`c-${id}`}><CrewPicture id={id} emoji={p.crew[id]?.emoji} pack={p.id} /></span>)}</span>;
};
const crewNames = (p: PackLine) => PACK_CREW.map((id) => p.crew[id]?.name).filter(Boolean).join(", ");
// The packs in three groups: the everyday ones, the ones that go with a decoration, and yours.
const groupPacks = (packs: PackLine[]) => [
  { heading: "Everyday", packs: packs.filter((p) => !p.custom && !seasonById(p.id)), mine: false },
  { heading: "With a decoration", packs: packs.filter((p) => !p.custom && seasonById(p.id)), mine: false },
  { heading: "Your own", packs: packs.filter((p) => p.custom), mine: true },
].filter((g) => g.packs.length || g.mine);

// Decorations (seasons.ts): off, whatever the calendar says, or one by name. Each card has the
// decoration's own falling thing on it, and when it's in season.
// The catalog has a drawing for snow; the other effects share the spark until it draws theirs.
const EFFECT_ART: Record<Effect, IconName> = { snow: "snowflake", bats: "spark", confetti: "spark", petals: "spark", leaves: "spark", pixels: "spark" };
const art = (name: IconName): ReactNode => <Icon name={name} />;
const monthDay = (mmdd: string) => { const [m, d] = mmdd.split("-").map(Number); return shortDate(new Date(2024, m - 1, d)); };
const decorChoices = (): { id: SeasonChoice; name: string; about: string; when: string; art: ReactNode }[] => [
  { id: "", name: "Off", about: "No decorations.", when: "No decorations", art: "–" },
  { id: "auto", name: "Follow the calendar", about: `${ALL_SEASONS.flatMap((s): string[] => (s.from && s.to ? [`${s.name} from ${monthDay(s.from)} to ${monthDay(s.to)}`] : [])).join("; ")}. Nothing the rest of the year.`, when: "Each in its season", art: art("calendar") },
  ...SEASONS.map((x) => { const s: Season = x; return { id: x.id, name: s.name, about: s.about, when: s.from && s.to ? `${monthDay(s.from)} to ${monthDay(s.to)}` : "Any time", art: art(s.effect ? EFFECT_ART[s.effect] : "spark") }; }), // about is read now: some of it names the pack's words
];
// Which side wears a palette: a sun for light mode, a moon for dark.
const SIDES: { side: Side; icon: "sun" | "moon"; name: string }[] = [{ side: "light", icon: "sun", name: "Light" }, { side: "dark", icon: "moon", name: "Dark" }];
// Each palette's four chips on each side, page, panel, words and accent, drawn as a swatch (the page's own
// are set by the palette on <html>, so these can't be read from it: they're tokens.css's and palettes.css's).
type Inks = [page: string, panel: string, words: string, accent: string];
const PALETTE_INKS: Record<PaletteId, Record<Side, Inks>> = {
  camp: { light: ["#f5efe4", "#fffcf6", "#2a231c", "#99590c"], dark: ["#13110f", "#1b1815", "#efe7da", "#f0a640"] },
  harbor: { light: ["#eef2f7", "#fbfcfe", "#1b2634", "#1d62ad"], dark: ["#0d131d", "#141c29", "#e4eaf3", "#63b0f4"] },
  moss: { light: ["#f0f3ea", "#fbfcf7", "#20271b", "#3b7528"], dark: ["#0f140f", "#161d16", "#e6ecdf", "#a5cf5c"] },
  heather: { light: ["#f4f0f5", "#fdfbfe", "#29212e", "#8a3f96"], dark: ["#15111a", "#1d1823", "#ece4f2", "#d79ae6"] },
  ochre: { light: ["#f3efe6", "#fbf9f4", "#141a2b", "#27408a"], dark: ["#141a2b", "#1c2541", "#f3efe6", "#e9b44c"] },
};
const swatch = (id: PaletteId, side: Side) => <span className="look-swatch">{PALETTE_INKS[id][side].map((c, i) => <i key={i} style={{ background: c }} />)}</span>;
const paletteName = (id: PaletteId) => PALETTES.find((p) => p.id === id)?.name ?? id;

// What a decoration hangs under the top bar, chosen on its card in the sheet: one small picture per
// choice, stacked down the card's right side, the one it wears marked. Choosing one changes only
// what that decoration hangs, not which decoration is on.
function GarlandPick({ season, name }: { season: SeasonId; name: string }) {
  const hung = garland.use(season);
  return (
    <span className="garland-pick" role="group" aria-label={`What ${name} hangs under the top bar`}>
      {GARLANDS[season].options.map((o) => (
        <Button key={o.id} variant="quiet" small className="garland-opt" aria-pressed={hung === o.id} aria-label={o.name} title={o.name}
          onClick={() => garland.set(season, o.id)}><GarlandIcon id={o.id} /></Button>
      ))}
    </span>
  );
}

// How a decoration shows, under its cards in the sheet while one is on: how much of it, whether
// anything piles up along the bottom or on the message box, and its visitors (while it isn't ambient). Each is the same
// for every decoration, and kept in this browser.
function DecorOptions() {
  const ambient = decorAmbient.use(), piles = decorPiles.use(), banked = decorBank.use();
  const pace = visitorPace.use(), many = visitorsAtOnce.use();
  const paceName = VISIT_PACES[pace]?.name ?? "Never";
  return (
    <section className="look-group look-options" aria-label="How the decoration shows">
      <h3>How it shows</h3>
      <div className="look-option">
        <span className="look-option-text"><b>How much</b><small>Everything is the whole decoration: what falls, the lights, and the scene along the bottom with its visitors. Ambient keeps what falls, the lights and what piles up along the bottom, with no visitors.</small></span>
        <Segmented label="How much of the decoration" value={ambient ? "ambient" : "all"} onChange={(v) => decorAmbient.set(v === "ambient")}
          options={[{ value: "all", label: "Everything" }, { value: "ambient", label: "Ambient" }]} />
      </div>
      <div className="look-option">
        <span className="look-option-text"><b>Piles along the bottom</b><small>The snow, leaves, petals, confetti or blocks that build up along the bottom of the window, and the scene the visitors build and play in. Off keeps the bottom clear; what falls, the lights and the visitors stay.</small></span>
        <Toggle kind="switch" label={piles ? "On" : "Off"} checked={piles} aria-label="Piles along the bottom" onChange={(ev) => decorPiles.set(ev.target.checked)} />
      </div>
      <div className="look-option">
        <span className="look-option-text"><b>Piles on the message box</b><small>The snow, leaves, petals, sweets or confetti also builds up along the top of the message box, and moving the pointer along through it moves it: snow rolls into a snowball that sinks back when it's left, and the rest is kicked up and comes down a little way on. Pushed off either end of the box it's gone. It takes no clicks, and shows only while nothing else sits on the box. Off keeps the box clear.</small></span>
        <Toggle kind="switch" label={banked ? "On" : "Off"} checked={banked} aria-label="Piles on the message box" onChange={(ev) => decorBank.set(ev.target.checked)} />
      </div>
      {!ambient && (
        <div className="look-option">
          <span className="look-option-text"><b>Visitors</b><small>How often a little visitor drops by to do an odd job, and how many can be about at once. Never keeps them away.</small></span>
          <div className="visitor-sliders">
            <div>
              <span className="pc-label">How often</span>
              <Slider label="How often" min={visitorPace.min} max={visitorPace.max} step={1} value={pace} format={() => paceName} onChange={(v) => visitorPace.set(v)} />
            </div>
            <div>
              <span className="pc-label">At once</span>
              <Slider label="At once" min={visitorsAtOnce.min} max={visitorsAtOnce.max} step={1} value={many} disabled={pace === 0}
                format={(v) => `Up to ${v}`} onChange={(v) => visitorsAtOnce.set(v)} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// Appearance: light or dark, the theme pack, colours and decorations.
export function Appearance({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [theme, setTheme] = useState<Mode>(modeNow);
  const badges = many(badgeWords().badge); // what the pack that's on calls the crew's badges: "commendations"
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
  const cardsOn = tradingCards.use();
  const closePack = useCallback(() => setPackDialog(null), []);
  return (
    <>
      <SettingRow label="Theme" help="Light or dark. Remembered in this browser.">
        <Select aria-label="Theme" value={theme} onChange={(ev) => { const t = ev.target.value as Mode; setTheme(t); setMode(t); }}>
          <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option>
        </Select>
      </SettingRow>
      <SettingRow label="Theme pack" wide help={<>Renames the {w("camp")}'s own seven, for you <b>and for the {w("crew")} too</b>: from the next run on they call themselves and each other by the pack's names in what they write. It also changes a few of the page's words and the orb's colours, and puts its colours on (choose others below whenever you like). Winter, Halloween and New Year put their decoration on as well. Old names still work after @, and history keeps the names it was written with. You can make a pack of your own: it's kept in <code>camp/packs.json</code>, and it leaves the orb's colours as they are.</>}>
        <LookNow art={packNow && crewArt(packNow, look.side)} name={packNow?.name ?? "Guild"} about={packNow && crewNames(packNow)} change="Change theme pack" onChange={() => setSheet("pack")} />
        {(S.packsLeftOut ?? []).map((p) => (
          <p key={p.id} className="pc-hint pack-left-out" role="note">The pack "{p.id}" in <code>camp/packs.json</code> was left out. {p.why}</p>
        ))}
      </SettingRow>
      {sheet === "pack" && (
        <LookSheet title="Theme pack" onClose={closeSheet}>
          {packGroups.map((g) => (
            <LookGroup key={g.heading} label={g.heading} heading={g.heading}>
              {g.packs.map((p) => {
                const card = (
                  <LookCard key={p.id} className="pack" art={crewArt(p, look.side)} name={p.name} about={crewNames(p)} on={S.pack === p.id}
                    title={p.about} onPick={() => { if (p.id !== S.pack) void setPack(p.id); }} />
                );
                return p.custom ? (
                  <span key={p.id} className="look-pair">{card}
                    <Button variant="quiet" small className="look-edit" aria-label={`Edit the ${p.name} pack`} title={`Edit the ${p.name} pack`} onClick={() => { closeSheet(); setPackDialog({ pack: p }); }}>Edit</Button>
                  </span>
                ) : card;
              })}
              {g.mine && <Button className="look-card pack-new" onClick={() => { closeSheet(); setPackDialog({ pack: null }); }}>New pack…</Button>}
            </LookGroup>
          ))}
        </LookSheet>
      )}
      {packDialog && (
        <PackDialog pack={packDialog.pack} packs={packs} on={packDialog.pack?.id === S.pack}
          onClose={closePack} onSaved={() => { closePack(); refresh(); }} />
      )}
      <SettingRow label="Colours" help="Each has a light and a dark side. What you pick goes on the mode showing, so light and dark can each keep their own; the tour wears them too." wide>
        <LookNow art={swatch(palette, look.side)} name={paletteLine?.name ?? ""} change="Change colours" onChange={() => setSheet("colours")}
          about={look.light === look.dark ? paletteLine?.about : (
            <span className="look-sides">{SIDES.map((s) => <span key={s.side} className={s.side === look.side ? "look-showing" : undefined}><span className="look-side" role="img" aria-label={`${s.name} mode:`}><Icon name={s.icon} /></span>{paletteName(look[s.side])}</span>)}</span>
          )} />
      </SettingRow>
      {sheet === "colours" && (
        <LookSheet title="Colours" onClose={closeSheet}>
          <div className="look-for">
            <span>Choosing for</span>
            <Segmented label="Choosing colours for" value={look.side} onChange={(side) => { if (look.side !== side) { setTheme(side); setMode(side); } }}
              options={SIDES.map((x) => ({ value: x.side, label: <><Icon name={x.icon} /> {x.name}</> }))} />
          </div>
          <LookGroup label="Colours">
            {PALETTES.map((p) => (
              <LookCard key={p.id} className="palette" art={swatch(p.id, look.side)} name={p.name} about={p.about} on={palette === p.id}
                onPick={() => setPalette(p.id)}
                marks={SIDES.filter((x) => look[x.side] === p.id).map((x) => <span key={x.side} role="img" aria-label={`${x.name} mode wears it`}><Icon name={x.icon} /></span>)} />
            ))}
          </LookGroup>
        </LookSheet>
      )}
      <SettingRow label="Decorations" wide help={<>Only for looks: snow, bats or confetti, something hung under the top bar (the little pictures down each card choose what), a tint on the orb, and a little visitor who drops by now and then to do an odd job, on top of any theme pack and colours. Nothing the {w("crew")} reads or writes changes, and the choice is kept in this browser. To rename the {w("crew")} to match, choose the theme pack of the same name. How much of it shows, whether anything piles up along the bottom, and its visitors are under Change. If your system asks for less motion, nothing moves.</>}>
        <LookNow art={decorNow.art} name={decorNow.name} about={decorAbout} change="Change decorations" onChange={() => setSheet("decor")} />
      </SettingRow>
      <SettingRow label="Show context and limits in the message box" help={`A small meter at the message box's edge: how full this conversation's context was at the end of its last run, and ${S.runtime === "claude-code" ? "how much of your plan's weekly limit is used, with when it resets" : "the latest run's spend against the budget, when one is set"}. It turns amber at 80% and red at 95%; hover it for the context and every limit in full, and a link to Usage. Remembered in this browser.`}>
        <Toggle kind="switch" label={meterShown ? "Shown" : "Hidden"} checked={meterShown} aria-label="Show context and limits in the message box" onChange={(ev) => showMeter.set(ev.target.checked)} />
      </SettingRow>
      <SettingRow label={`${w("Crew")} ${badges}`} help={`Each ${w("member")} earns ${badges} from finished work, and a ${badgeWords().streak} of ${w("quests")} finished in a row, counted from the ${w("log")} this outpost already keeps: no model is asked, and the ${w("crew")} never see them. On shows them on ${w("crew")} cards and pages, with one quiet line in the conversation when one is earned and a dot on that ring until you've looked. Quiet keeps to the cards and pages. Off shows nothing, and they're still counted, so switching back has the whole history. Kept for this outpost.`}>
        <Segmented label={`Where ${w("crew")} ${badges} show`} value={S.badges?.shown ?? "on"} onChange={(shown) => tryIt(() => api("/api/crew-badges", { shown }), refresh)}
          options={[{ value: "on", label: "On" }, { value: "quiet", label: "Quiet" }, { value: "off", label: "Off" }]} />
      </SettingRow>
      <SettingRow label="Trading cards" help={`A side feature, only for looks: Show their card, under a ${w("member")}'s ${badges} on About, opens a card in their colour to flip for their figures or save as a picture. Its foil comes with their ${badges}: a rainbow sheen, then sparkles and a gold edge. Off takes the button away and changes nothing else; there are none where ${w("crew")} ${badges} are off. Remembered in this browser.`}>
        <Toggle kind="switch" label={cardsOn ? "On" : "Off"} checked={cardsOn} aria-label="Trading cards" onChange={(ev) => tradingCards.set(ev.target.checked)} />
      </SettingRow>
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
