// The pack dialog: make a theme pack of your own, or change one you made.
//
// A pack is a set of names: what it calls each of the camp's own seven (and, if it likes, Velocity's
// crew member, who is the Guild's Outrider in a pack that doesn't say), five of the page's words and eight phrases that go with them, what it calls the crew's badges,
// the line the crew reads about where they work, and the colours
// it suggests. The camp keeps yours in camp/packs.json, beside the ones it comes with, and checks
// that no name in it is already someone else's; what it says when one is, is shown here as it is.
//
// It's the catalog's PackDialog card: a wide Dialog, the names and words in NameGrids of two columns, and
// the colours as Choices that say what each palette is.

import { useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { PALETTES } from "../stores/themes.store.ts";
import { many, phrasesFor, w } from "../utils/words.ts";
export { phrasesFor };
import type { CampState } from "../types/camp.ts";
import { ask } from "./Confirm.tsx";
import { Layer } from "./Dialog.tsx";
import { Button, Choices, Dialog, Disclosure, Field, Input, NameGrid, Select } from "../parts/parts.tsx";
import { outpostName } from "../config/outpost.ts";
import { CREW_BADGES } from "../../../src/shared/crewbadges.ts";

export type PackLine = NonNullable<CampState["packs"]>[number];
type Named = { name: string; emoji: string };
type WordKey = "crew" | "quest" | "quests" | "camp" | "expedition";
type PhraseKey = "member" | "log" | "ready" | "close" | "closing" | "back" | "depart" | "hq";

const CREW = ["quartermaster", "scout", "artificer", "scribe", "warden", "wizard", "surveyor"] as const; // in the order the crew is listed
const WORDS: WordKey[] = ["crew", "quest", "quests", "camp", "expedition"];
const GUILD_WORDS: Record<WordKey, string> = { crew: "crew", quest: "quest", quests: "quests", camp: "camp", expedition: "expedition" };
// The phrases that go with the words, each optional: what a pack that leaves it out gets. This mirrors
// phrasesFor in src/shared/packs.ts, which makes the same ones when the pack is saved.
export const PHRASES: [PhraseKey, string][] = [
  ["member", "One member"], ["log", "Past work"], ["ready", "It's up"], ["close", "Shut down"],
  ["closing", "Shutting down"], ["back", "Comes back"], ["depart", "Heads out"], ["hq", "Watch from"],
];
// Just the five words (a pack's words also carry its phrases, which have a place of their own).
const wordsOf = (from: Partial<Record<WordKey, string>> | undefined): Record<WordKey, string> => Object.fromEntries(WORDS.map((k) => [k, from?.[k] ?? GUILD_WORDS[k]])) as Record<WordKey, string>;
const NO_PHRASES: Record<PhraseKey, string> = { member: "", log: "", ready: "", close: "", closing: "", back: "", depart: "", hq: "" };
// The phrases a pack gave itself: those that aren't just what its words would make.
const givenBy = (words: Record<string, string> | undefined): Record<PhraseKey, string> => {
  if (!words) return NO_PHRASES;
  const made = phrasesFor({ crew: words.crew ?? "", quest: words.quest ?? "", camp: words.camp ?? "" });
  return Object.fromEntries(PHRASES.map(([k]) => [k, words[k] && words[k] !== made[k] ? words[k] : ""])) as Record<PhraseKey, string>;
};
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function PackDialog({ pack, packs, on = false, onClose, onSaved }: {
  pack: PackLine | null;             // null: a new pack
  packs: PackLine[];                 // every pack the camp has; the first is the Guild's
  on?: boolean;                      // this pack is the one the camp is wearing
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const guild = packs[0];
  const said = (p: PackLine | null | undefined, who: string) => (p?.crew as Record<string, Named & { short?: string[] }> | undefined)?.[who];
  const guildName = (who: string) => said(guild, who)?.name ?? cap(who);
  const everyone = CREW;
  // A new pack starts with the Guild's icons and words, and every name still to give.
  const namesFrom = (p: PackLine | null | undefined, blank = false): Record<string, Named> =>
    Object.fromEntries(everyone.map((who) => [who, { name: blank ? "" : said(p, who)?.name ?? "", emoji: said(p, who)?.emoji ?? said(guild, who)?.emoji ?? "" }]));

  const [from, setFrom] = useState("");
  const [base, setBase] = useState<PackLine | null>(pack);   // the pack the names here came from: a name left as it was keeps its short handle
  const [name, setName] = useState(pack?.name ?? "");
  const [about, setAbout] = useState(pack?.about ?? "");
  const [names, setNames] = useState(() => namesFrom(pack ?? guild, !pack));
  // Velocity's crew member: not one of the seven, and a pack may leave them unnamed (they're the Guild's Outrider then).
  const seventhOf = (p: PackLine | null | undefined, blank = false): Named => ({ name: blank ? "" : p?.outrider?.name ?? "", emoji: p?.outrider?.emoji ?? guild?.outrider?.emoji ?? "" });
  const [seventh, setSeventh] = useState(() => seventhOf(pack ?? guild, !pack));
  const [words, setWords] = useState<Record<WordKey, string>>(() => wordsOf(pack?.words ?? guild?.words));
  const [phrases, setPhrases] = useState<Record<PhraseKey, string>>(() => givenBy(pack?.words as Record<string, string> | undefined));
  const [typedMany, setTypedMany] = useState(!!pack && pack.words.quests !== many(pack.words.quest));
  // What it calls the crew's badges: each yours to give or leave. One left as the Guild has it is shown blank.
  const guildBadges = guild?.badges;
  const badgesOf = (p: PackLine | null | undefined): Record<string, string> => Object.fromEntries(
    [["badge", p?.badges?.badge, guildBadges?.badge], ["streak", p?.badges?.streak, guildBadges?.streak],
      ...CREW_BADGES.map((b) => [b.id, p?.badges?.names?.[b.id], guildBadges?.names?.[b.id]])].map(([k, theirs, guilds]) => [k, theirs && theirs !== guilds ? theirs : ""]));
  const [badges, setBadges] = useState<Record<string, string>>(() => badgesOf(pack));
  const [place, setPlace] = useState(pack?.place ?? "");
  const [palette, setPalette] = useState<string>(pack?.palette ?? "camp");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);

  // "Start from": another pack's names, words, place and colours, to change from there. The pack's
  // own name and its line about itself stay as you've typed them.
  function startFrom(id: string) {
    setFrom(id);
    const p = packs.find((x) => x.id === id) ?? null;
    setBase(p);
    setNames(namesFrom(p ?? guild, !p));
    setSeventh(seventhOf(p ?? guild, !p));
    setWords(wordsOf(p?.words ?? guild?.words));
    setTypedMany(!!p && p.words.quests !== many(p.words.quest));
    setPhrases(givenBy(p?.words as Record<string, string> | undefined));
    setBadges(badgesOf(p));
    setPlace(p?.place ?? "");
    setPalette(p?.palette ?? "camp");
  }
  const setNamed = (who: string, part: Partial<Named>) => setNames((all) => ({ ...all, [who]: { ...all[who], ...part } }));
  function setWord(key: WordKey, value: string) {
    setWords((all) => ({ ...all, [key]: value, ...(key === "quest" && !typedMany ? { quests: value.trim() ? many(value.trim()) : "" } : {}) }));
    if (key === "quests") setTypedMany(true);
    // A phrase still as the pack you started from had it was made for that pack's place ("returns to the
    // ship"): once the place, the crew or the quest is renamed, it goes back to what the new words make.
    if (key === "camp" || key === "crew" || key === "quest") {
      const was = base?.words as Record<string, string> | undefined;
      if (was) setPhrases((all) => Object.fromEntries(PHRASES.map(([k]) => [k, all[k] && all[k] === was[k] ? "" : all[k]])) as Record<PhraseKey, string>);
    }
  }

  async function send(body: object) {
    setSaving(true);
    setError("");
    try { const r = await api("/api/packs", body) as { id?: string }; onSaved(r?.id ?? pack?.id ?? ""); }
    catch (e) { setError(errorText(e)); setSaving(false); }
  }
  function save() {
    if (saving) return;
    if (!name.trim()) { setError("Give the pack a name."); nameInput.current?.focus(); return; }
    const unnamed = everyone.find((who) => !names[who]?.name.trim());
    if (unnamed) { setError(`The ${guildName(unnamed)} needs a name in this pack.`); return; }
    const line = (who: string) => {
      const was = said(base, who);
      const n = names[who];
      return { name: n.name, emoji: n.emoji, ...(was?.short && was.name === n.name.trim() ? { short: was.short } : {}) };
    };
    const details = {
      name, about, place, palette,
      words: { ...words, ...Object.fromEntries(PHRASES.map(([k]) => [k, phrases[k].trim()]).filter(([, v]) => v)) }, // (a phrase left blank is made from the words)
      crew: Object.fromEntries(CREW.map((who) => [who, line(who)])),
      // (A badge's word or name left blank isn't sent: the camp gives it the Guild's. With all of them blank, nothing is.)
      ...(Object.values(badges).some((v) => v.trim()) ? { badges: {
        ...(badges.badge.trim() ? { badge: badges.badge.trim() } : {}), ...(badges.streak.trim() ? { streak: badges.streak.trim() } : {}),
        names: Object.fromEntries(CREW_BADGES.map((b) => [b.id, badges[b.id].trim()]).filter(([, v]) => v)),
      } } : {}),
      // (Left blank, they aren't sent: the camp gives them the Guild's name.)
      ...(seventh.name.trim() ? { outrider: { name: seventh.name, emoji: seventh.emoji, ...(base?.outrider?.short && base.outrider.name === seventh.name.trim() ? { short: base.outrider.short } : {}) } } : {}),
    };
    void send(pack ? { action: "update", id: pack.id, pack: details } : { action: "add", pack: details });
  }
  async function remove() {
    if (!pack) return;
    const body = `${on ? `The ${w("camp")} is wearing it now, so it goes back to the Guild pack. ` : ""}The names it gave still work after @, and history keeps them.`;
    if (await ask({ title: `Delete the ${pack.name} pack?`, body, action: "Delete", danger: true })) void send({ action: "remove", id: pack.id });
  }

  const own = PHRASES.filter(([k]) => phrases[k].trim()).length;
  const ownBadges = Object.values(badges).filter((v) => v.trim()).length;

  return (
    <Layer>
      <Dialog wide title={pack ? `Edit the ${pack.name} pack` : "New theme pack"} sub={pack ? undefined : "Names, words and colours of your own"}
        onClose={onClose} onSubmit={save}
        foot={<>
          {error && <p className="pc-wizard__error" role="alert">{error}</p>}
          {pack && <Button variant="danger" disabled={saving} onClick={() => void remove()} style={{ marginRight: "auto" }}>Delete this pack</Button>}
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={saving} onClick={(ev) => { ev.preventDefault(); save(); }}>{saving ? "Saving…" : pack ? "Save" : "Add pack"}</Button>
        </>}>
        {!pack && (
          <Field label="Start from">
            <Select value={from} onChange={(ev) => startFrom(ev.target.value)}>
              <option value="">The Guild's icons and words, and names of your own</option>
              {packs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        )}
        <div className="pc-ticket__row" style={{ gridTemplateColumns: "1fr 2fr" }}>
          <Field label="Pack name" error={!!error && !name.trim()}>
            <Input ref={nameInput} data-autofocus value={name} maxLength={24} placeholder="Pirate Ship, Kitchen" onChange={(ev) => { setName(ev.target.value); setError(""); }} />
          </Field>
          <Field label="About it">
            <Input value={about} maxLength={80} placeholder="One line, shown when you point at the pack in Settings." onChange={(ev) => setAbout(ev.target.value)} />
          </Field>
        </div>

        <Field label={<>What it calls the {w("crew")}</>}
          hint={<>An icon and a name for each. A name can't be one another {w("crew")} member has, in this pack or any other: every pack's names keep working after @.</>}>
          <NameGrid label={`What it calls the ${w("crew")}`} columns={2}
            rows={everyone.map((who) => ({ id: who, label: guildName(who), value: names[who]?.name ?? "", placeholder: guildName(who), emoji: names[who]?.emoji ?? "", emojiPlaceholder: "🙂" }))}
            onChange={(who, p) => { setError(""); setNamed(who, { ...(p.value !== undefined ? { name: p.value } : {}), ...(p.emoji !== undefined ? { emoji: p.emoji } : {}) }); }} />
        </Field>

        <Field label={<>Velocity's {w("crew")} member</>}
          hint={<>With the {w("crew")} only while Velocity is on. Leave the name blank and they're the Guild's {guild?.outrider?.name ?? "Outrider"}.</>}>
          <NameGrid label={`What it calls Velocity's ${w("crew")} member`} columns={2}
            rows={[{ id: "outrider", label: guild?.outrider?.name ?? "Outrider", value: seventh.name, placeholder: guild?.outrider?.name ?? "Outrider", emoji: seventh.emoji, emojiPlaceholder: "🙂" }]}
            onChange={(_, p) => { setError(""); setSeventh((s) => ({ ...s, ...(p.value !== undefined ? { name: p.value } : {}), ...(p.emoji !== undefined ? { emoji: p.emoji } : {}) })); }} />
        </Field>

        <Field label="Its words" hint="What the page says where the Guild says these. Lowercase; the page capitalises them where it needs to.">
          <NameGrid label="Its words" columns={2}
            rows={WORDS.map((key) => ({ id: key, label: cap(key), value: words[key], placeholder: GUILD_WORDS[key] }))}
            onChange={(key, p) => { if (p.value !== undefined) setWord(key as WordKey, p.value); }} />
        </Field>

        <Disclosure summary="More phrases" meta={own ? `${own} of ${PHRASES.length} your own` : "Made from the words"}>
          <p className="pc-ticket__from" style={{ marginBottom: 8 }}>Where a word alone won't read ("break camp" isn't "break ship"). Leave any blank and it's made from the words above, as shown.</p>
          <NameGrid label="More phrases" columns={2}
            rows={PHRASES.map(([key, what]) => ({ id: key, label: what, value: phrases[key], placeholder: phrasesFor(words)[key], maxLength: 40 }))}
            onChange={(key, p) => { if (p.value !== undefined) setPhrases((all) => ({ ...all, [key]: p.value ?? "" })); }} />
        </Disclosure>

        <Disclosure summary="Badges" meta={ownBadges ? `${ownBadges} of ${CREW_BADGES.length + 2} your own` : "The Guild's names"}>
          <p className="pc-ticket__from" style={{ marginBottom: 8 }}>What this pack calls a badge, a run of {w("quests")} finished in a row, and each of the ten badges. Leave any blank and it's what the Guild calls it, as shown. A badge's name is 24 characters at most, and no two alike.</p>
          <NameGrid label="Badges" columns={2}
            rows={[
              { id: "badge", label: "A badge", value: badges.badge, placeholder: guildBadges?.badge ?? "badge", maxLength: 24 },
              { id: "streak", label: "Finished in a row", value: badges.streak, placeholder: guildBadges?.streak ?? "streak", maxLength: 24 },
              ...CREW_BADGES.map((b) => ({ id: b.id, label: guildBadges?.names?.[b.id] ?? b.id, value: badges[b.id], placeholder: guildBadges?.names?.[b.id] ?? "", maxLength: 24 })),
            ]}
            onChange={(key, p) => { if (p.value !== undefined) setBadges((all) => ({ ...all, [key]: p.value ?? "" })); }} />
        </Disclosure>

        <Field label={<>Where the {w("crew")} works</>}
          hint={<>The {w("crew")} reads this: “You are the {names.scout?.name.trim() || "Scout"} of {place.trim() || `the ${outpostName()} ${words.camp.trim() || "camp"}`}.”</>}>
          <Input value={place} maxLength={60} placeholder={`the ${outpostName()} ${words.camp.trim() || "camp"}`} onChange={(ev) => setPlace(ev.target.value)} />
        </Field>

        <Field label="Colours it suggests" hint="Your own choice under Colours still wins. The orb keeps those colours too: a pack of your own doesn't recolour it.">
          <Choices name="Colours it suggests" value={palette} onChange={setPalette} options={PALETTES.map((p) => ({ id: p.id as string, label: p.name, help: p.about }))} />
        </Field>
      </Dialog>
    </Layer>
  );
}
