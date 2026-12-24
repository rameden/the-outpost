// The crew dialog: add a crew member of your own, or change one you added.
//
// A crew member is who they are (name, role, personality, where their job ends), how they work,
// and what they're able to do. Everyone can read and search files and keeps their own memory;
// the abilities here add the rest. The Quartermaster sees the role line when choosing who to
// send, and you can message a crew member directly with @handle.
// Model, effort, and turn limit are set from their card afterwards, like anyone's.
//
// A new one can start from a line about them: "Fill in the rest" asks the small model for a draft of
// every field here and a drawing for their ring (/api/crew/draft), which you read and change before
// adding them. "Draw an icon" asks for the drawing alone, from the name and what they're for.
//
// It's the catalog's CrewDialog card: a wide Dialog, the identity row with their ring beside the icon,
// name and handle, a SwatchPicker for the colour, and a CheckList for what they may do.

import { useRef, useState, type CSSProperties } from "react";
import { api, errorText } from "../services/api.service.ts";
import { nameNow } from "../utils/format.ts";
import type { Character } from "../types/camp.ts";
import { ask } from "./Confirm.tsx";
import { drawn, markFor } from "./CrewPicture.tsx";
import { Layer } from "./Dialog.tsx";
import { Avatar, Button, CheckList, Dialog, Disclosure, EmojiInput, Field, HandleInput, Input, NameGrid, OWN_CREW_SWATCHES, Select, SwatchPicker, TextArea, Toggle, WarnNote } from "../parts/parts.tsx";

import { w, a as an, packNow } from "../utils/words.ts";
import type { Mark } from "../../../src/shared/crewmark.ts";
import type { IconDraft, MemberDraft } from "../../../src/services/crew/draft.service.ts";
// The colours a member of your own can take: the catalog's OWN_CREW_SWATCHES, whose values are the
// classes' names (c-x-teal…, styles/tabs.css).
export const CREW_COLORS = OWN_CREW_SWATCHES.map((s) => s.value);
const handleFrom = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
type Write = "" | "outputs" | "project";

export function CrewDialog({ member, onClose, onSaved }: {
  member: Character | null;          // null: a new crew member
  onClose: () => void;
  onSaved: () => void;
}) {
  const a = member?.abilities ?? {};
  const [name, setName] = useState(member?.ownName ?? member?.name ?? "");
  const [emoji, setEmoji] = useState(member?.ownEmoji ?? member?.emoji ?? "");
  // Their names under theme packs: the one for the pack that's on is edited here; the rest are kept.
  const pack = packNow();
  const [matchTheme, setMatchTheme] = useState(!!member?.matchTheme);
  const [themedName, setThemedName] = useState(member?.themed?.[pack.id]?.name ?? "");
  const [themedEmoji, setThemedEmoji] = useState(member?.themed?.[pack.id]?.emoji ?? "");
  const [handle, setHandle] = useState(member?.id ?? "");
  const [typedHandle, setTypedHandle] = useState(!!member);
  const [color, setColor] = useState(member?.color ?? CREW_COLORS[0]);
  const [role, setRole] = useState(member?.role ?? "");
  const [personality, setPersonality] = useState(member?.personality ?? "");
  const [handles, setHandles] = useState(member?.handles ?? "");
  const [notFor, setNotFor] = useState(member?.notFor ?? "");
  const [persona, setPersona] = useState(member?.persona ?? "");
  const [write, setWrite] = useState<Write>(a.write ?? "outputs");
  // What they may do besides: each a box in the list.
  const [can, setCan] = useState({ web: !!a.web, shell: !!a.shell, wiki: member ? !!a.wiki : true, images: !!a.images, browser: !!a.browser, design: !!a.design });
  // The drawing made for them, if one was: it's in their ring in place of the emoji.
  const [mark, setMark] = useState<Mark | null>(member?.mark ?? null);
  // A line about someone new, and what's out to the small model: a whole draft, or the icon alone.
  const [about, setAbout] = useState("");
  const [asking, setAsking] = useState<"" | "draft" | "icon">("");
  const [drafted, setDrafted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const roleInput = useRef<HTMLInputElement>(null);

  async function send(body: object) {
    setSaving(true);
    setError("");
    try { await api("/api/crew", body); onSaved(); }
    catch (e) { setError(errorText(e)); setSaving(false); }
  }
  // The name for the pack that's on replaces the one kept for it; cleared, it's dropped. Names for other packs are kept.
  function themedDetails() {
    const { [pack.id]: _, ...others } = member?.themed ?? {};
    const themed = themedName.trim() ? { ...others, [pack.id]: { name: themedName.trim(), emoji: themedEmoji.trim() } } : others;
    return { ...(matchTheme ? { matchTheme } : {}), ...(Object.keys(themed).length ? { themed } : {}) };
  }
  // Every field from a line about them. What you'd typed is replaced, the handle too unless you chose it.
  async function draft() {
    if (asking || saving || about.trim().length < 3) return;
    setAsking("draft");
    setError("");
    try {
      const { draft: d } = await api<{ draft: MemberDraft }>("/api/crew/draft", { about });
      setName(d.name); if (!typedHandle) setHandle(handleFrom(d.name));
      setEmoji(d.emoji); setColor(d.color); setRole(d.role); setPersona(d.persona);
      setPersonality(d.personality); setHandles(d.handles); setNotFor(d.notFor); setMark(d.mark);
      setWrite(d.abilities.write ?? "");
      setCan((all) => ({ ...all, web: !!d.abilities.web, shell: !!d.abilities.shell, wiki: !!d.abilities.wiki }));
      setDrafted(true);
    } catch (e) { setError(errorText(e)); }
    setAsking("");
  }
  // The icon alone, for whoever is in the fields now.
  const iconFor = [name.trim(), role.trim() || about.trim()].filter(Boolean).join(": ");
  async function draw() {
    if (asking || saving || iconFor.length < 3) return;
    setAsking("icon");
    setError("");
    try {
      const icon = await api<IconDraft>("/api/crew/draft", { about: iconFor, icon: true });
      setMark(icon.mark);
      if (!emoji.trim() && icon.emoji) setEmoji(icon.emoji);
    } catch (e) { setError(errorText(e)); }
    setAsking("");
  }
  function save() {
    if (saving || asking) return;
    if (!name.trim()) { setError(`Give the ${w("crew")} member a name.`); nameInput.current?.focus(); return; }
    if (!role.trim()) { setError("Say in one line what they're for."); roleInput.current?.focus(); return; }
    const details = {
      id: handle, name, emoji, color, role, personality, handles, notFor, persona, ...(mark ? { mark } : {}),
      abilities: { web: can.web, ...(write ? { write } : {}), shell: can.shell, wiki: can.wiki, images: can.images, browser: can.browser, design: can.design },
      ...themedDetails(),
    };
    void send(member ? { action: "update", id: member.id, member: details } : { action: "add", member: details });
  }
  async function remove() {
    if (!member) return;
    if (await ask({ title: `Remove ${member.name} from the ${w("crew")}?`, body: `Their memory and files stay in camp/agents/${member.id}/, and adding ${an("crew")} member with the same handle later picks those up.`, action: "Remove", danger: true })) void send({ action: "remove", id: member.id });
  }

  // Reading the web and being able to change things is the combination to think twice about.
  const risky = can.web && (write === "project" || can.shell);
  const filled = [personality, handles, notFor].filter((s) => s.trim()).length;
  const tint = `var(--c-x-${color})`;

  return (
    <Layer>
      <Dialog wide title={member ? `Edit ${member.name}` : `New ${w("crew")} member`} sub={member ? undefined : `Someone of your own, for a job the ${w("crew")} doesn't cover`}
        onClose={() => { if (!saving) onClose(); }} onSubmit={save} closeOnScrim={false}
        foot={<>
          {error && <p className="pc-wizard__error" role="alert">{error}</p>}
          {member && <Button variant="danger" disabled={saving} onClick={() => void remove()} style={{ marginRight: "auto" }}>Remove from the {w("crew")}</Button>}
          <Button variant="quiet" disabled={saving} onClick={onClose} style={member ? undefined : { marginLeft: "auto" }}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={saving || !!asking} onClick={(ev) => { ev.preventDefault(); save(); }}>{saving ? "Saving…" : member ? "Save" : `Add to the ${w("crew")}`}</Button>
        </>}>
        {!member && (
          <Field label="Start from a line about them" hint="Optional. The small model fills in everything below and draws their icon. Nobody is added until you say.">
            <div className="crew-draft">
              <Input value={about} maxLength={600} placeholder="Reads our release notes and drafts the changelog" aria-label="A line about them"
                onChange={(ev) => { setAbout(ev.target.value); setError(""); }}
                onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); void draft(); } }} />
              <Button icon="spark" disabled={!!asking || saving || about.trim().length < 3} onClick={() => void draft()}>
                {asking === "draft" ? "Drafting…" : drafted ? "Draft again" : "Fill in the rest"}
              </Button>
            </div>
          </Field>
        )}
        <div className="pc-identity">
          {/* Who you're making, as the crew bar will draw them: the drawing made for them, or the line drawing for their emoji if there is one. */}
          <Avatar crew="other" size={56} mark={(mark ? drawn(mark) : markFor(null, emoji.trim())) ?? undefined} emoji={emoji.trim() || undefined} initial={name || "?"}
            style={{ "--c": tint, "--ring": tint } as CSSProperties} />
          <Field label="Icon">
            <EmojiInput value={emoji} placeholder="✦" aria-label="Icon (an emoji)" onChange={(ev) => setEmoji(ev.target.value)} />
          </Field>
          <Field label="Name" error={!!error && !name.trim()}>
            <Input ref={nameInput} data-autofocus value={name} maxLength={24} placeholder="Cartographer, Tester, Analyst…"
              onChange={(ev) => { setName(ev.target.value); setError(""); if (!typedHandle) setHandle(handleFrom(ev.target.value)); }} />
          </Field>
          <Field label="Handle">
            <HandleInput aria-label="Handle" value={handle} maxLength={20} disabled={!!member} placeholder="cartographer"
              onChange={(ev) => { setTypedHandle(true); setHandle(handleFrom(ev.target.value)); }} />
          </Field>
        </div>
        <div className="pc-identity__hint">{member ? `You message them with @${member.id}. The handle can't change: their memory and history are filed under it.` : `You'll message them with @${handle || "handle"}.`}</div>
        <div className="crew-draft__icon">
          <Button small disabled={!!asking || saving || iconFor.length < 3} title={iconFor.length < 3 ? "Give them a name or say what they're for first." : undefined} onClick={() => void draw()}>
            {asking === "icon" ? "Drawing…" : mark ? "Draw another icon" : "Draw an icon"}
          </Button>
          {mark && <Button small variant="quiet" disabled={!!asking || saving} onClick={() => setMark(null)}>Use the emoji instead</Button>}
          <span className="pc-meta">{mark ? "The drawing is in their ring. The emoji stands in where a drawing can't go." : "A line drawing for their ring, made by the small model."}</span>
        </div>

        <Field label="Colour">
          <SwatchPicker label="Colour" options={OWN_CREW_SWATCHES} value={color} onChange={setColor} size={24} />
        </Field>

        <div className="pc-themerow">
          <Toggle kind="switch" checked={matchTheme} onChange={(ev) => setMatchTheme(ev.target.checked)} label={`Go by a ${pack.name} name while that theme pack is on`} />
          {matchTheme && (
            <NameGrid label={`Under the ${pack.name} pack`}
              rows={[{ id: "themed", label: `${pack.name} name`, value: themedName, emoji: themedEmoji, placeholder: name || "Their name under this pack", emojiPlaceholder: emoji || "✦" }]}
              onChange={(_, p) => { if (p.value !== undefined) setThemedName(p.value); if (p.emoji !== undefined) setThemedEmoji(p.emoji); }} />
          )}
        </div>

        <Field label="What they're for" hint={`One line. The ${nameNow("Quartermaster")} reads this when choosing who to send.`} error={!!error && !!name.trim() && !role.trim()}>
          <Input ref={roleInput} value={role} maxLength={160} placeholder="Testing: writes and runs tests, and reports what fails and why." onChange={(ev) => { setRole(ev.target.value); setError(""); }} />
        </Field>
        <Field label="How they work">
          <TextArea value={persona} rows={4} maxLength={4000} placeholder="What to check first, what a good result looks like, what to hand back." onChange={(ev) => setPersona(ev.target.value)} />
        </Field>

        <Disclosure summary="Personality and boundaries" meta={filled ? `${filled} of 3 filled in` : "Optional"}>
          <div className="pc-stack">
            <Field label="Personality">
              <Input value={personality} maxLength={240} placeholder="Meticulous and a little dry. Never says a test passed without running it." onChange={(ev) => setPersonality(ev.target.value)} />
            </Field>
            <Field label="They handle">
              <Input value={handles} maxLength={300} placeholder="writing tests, running test suites, reproducing bugs" onChange={(ev) => setHandles(ev.target.value)} />
            </Field>
            <Field label="Not theirs" hint="Asked for something outside their job, they decline in one line and name who should take it.">
              <Input value={notFor} maxLength={300} placeholder={`fixing the code under test (the ${nameNow("Artificer")}), prose (the ${nameNow("Scribe")})`} onChange={(ev) => setNotFor(ev.target.value)} />
            </Field>
          </div>
        </Disclosure>

        <Field label="What they can do" hint="Everyone can read and search files in the conversation's project, and keeps their own memory. Model, effort and turn limit are set from their card: click the model line under their name.">
          <CheckList label="What they can do" onChange={(id, on) => setCan((all) => ({ ...all, [id]: on }))} items={[
            { id: "web", label: "Search the web and fetch pages", checked: can.web },
            { id: "write", label: "Write files", checked: !!write, control: (
              <Select aria-label="Write files" value={write} onChange={(ev) => setWrite(ev.target.value as Write)}>
                <option value="">No</option>
                <option value="outputs">Only their own outputs folder</option>
                <option value="project">In projects too</option>
              </Select>
            ) },
            { id: "shell", label: "Run shell commands", detail: `They ask you first, as the ${nameNow("Artificer")} does.`, checked: can.shell },
            { id: "wiki", label: `Save findings to the ${w("camp")} wiki's notes`, checked: can.wiki },
            { id: "images", label: "Draw pictures", detail: "With OpenAI's image model, into their outputs folder. Uses your OpenAI key, billed per picture.", checked: can.images },
            { id: "browser", label: "Use the outpost's browser", detail: "In a tab of their own you can watch and take over. Clicking and typing on sites that aren't local asks you first.", checked: can.browser },
            { id: "design", label: "Open designs in Figma", detail: "Once it's linked in Settings, Connectors. A comment goes out only after you approve its words.", checked: can.design },
          ]}>
            {risky && (
              <WarnNote>
                They read the web and can also change things, so a page they read could try to talk them into a change you didn't ask for.
                The {nameNow("Scout")} keeps to its own outputs folder for that reason. If you keep both, read their plans and approvals with that in mind.
              </WarnNote>
            )}
          </CheckList>
        </Field>
      </Dialog>
    </Layer>
  );
}
