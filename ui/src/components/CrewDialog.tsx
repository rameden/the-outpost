// The crew dialog: add a crew member of your own, or change one you added.
//
// A crew member is who they are (name, role, personality, where their job ends), how they work,
// and what they're able to do. Everyone can read and search files and keeps their own memory;
// the abilities here add the rest. The Quartermaster sees the role line when choosing who to
// send, and you can message a crew member directly with @handle.
// Model, effort, and turn limit are set from their card afterwards, like anyone's.

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import { nameNow } from "../utils/format.ts";
import type { Character } from "../types/camp.ts";
import { ask } from "./Confirm.tsx";
import { Dialog } from "./Dialog.tsx";
import { FieldGroup } from "./FieldGroup.tsx";
import { Banner, Button, Disclosure, Field, Input, Select, SwatchPicker, TextArea, Toggle } from "../parts/parts.tsx";

import { w, a as an, packNow } from "../utils/words.ts";
export const CREW_COLORS = ["teal", "rose", "blue", "gold", "green", "violet", "slate"];
// Each as a swatch: its colour is the token the member's own class reads (styles/tabs.css).
const SWATCHES = CREW_COLORS.map((c) => ({ value: c, label: c, color: `var(--c-x-${c})` }));
const handleFrom = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);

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
  const [web, setWeb] = useState(!!a.web);
  const [write, setWrite] = useState<"" | "outputs" | "project">(a.write ?? "outputs");
  const [shell, setShell] = useState(!!a.shell);
  const [wiki, setWiki] = useState(member ? !!a.wiki : true);
  const [images, setImages] = useState(!!a.images);
  const [browser, setBrowser] = useState(!!a.browser);
  const [design, setDesign] = useState(!!a.design);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const form = useId();

  useEffect(() => {
    nameInput.current?.focus();
  }, []);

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
  function save(ev: FormEvent) {
    ev.preventDefault();
    if (!name.trim()) { setError(`Give the ${w("crew")} member a name.`); nameInput.current?.focus(); return; }
    if (!role.trim()) { setError("Say in one line what they're for."); return; }
    const details = {
      id: handle, name, emoji, color, role, personality, handles, notFor, persona,
      abilities: { web, ...(write ? { write } : {}), shell, wiki, images, browser, design },
      ...themedDetails(),
    };
    void send(member ? { action: "update", id: member.id, member: details } : { action: "add", member: details });
  }
  async function remove() {
    if (!member) return;
    if (await ask({ title: `Remove ${member.name} from the ${w("crew")}?`, body: `Their memory and files stay in camp/agents/${member.id}/, and adding ${an("crew")} member with the same handle later picks those up.`, action: "Remove", danger: true })) void send({ action: "remove", id: member.id });
  }

  // Reading the web and being able to change things is the combination to think twice about.
  const risky = web && (write === "project" || shell);

  return (
    <Dialog title={member ? `Edit ${member.name}` : `New ${w("crew")} member`} onClose={onClose} foot={<>
      {member && <Button variant="danger" disabled={saving} onClick={remove}>Remove from the {w("crew")}</Button>}
      <Button variant="quiet" onClick={onClose}>Cancel</Button>
      <Button variant="primary" type="submit" form={form} disabled={saving}>{saving ? "Saving…" : member ? "Save" : `Add to the ${w("crew")}`}</Button>
    </>}>
      <form id={form} className="dialog-form" onSubmit={save}>
        <div className="crew-who">
          <Field label="Icon" className="crew-emoji">
            <Input value={emoji} maxLength={8} placeholder="✦" aria-label="Icon (an emoji)" onChange={(ev) => setEmoji(ev.target.value)} />
          </Field>
          <Field label="Name">
            <Input ref={nameInput} value={name} maxLength={24} placeholder="e.g. Cartographer, Tester, Analyst"
              onChange={(ev) => { setName(ev.target.value); if (!typedHandle) setHandle(handleFrom(ev.target.value)); }} />
          </Field>
          <Field label="Handle">
            <Input value={handle} maxLength={20} disabled={!!member} placeholder="cartographer" spellCheck={false}
              onChange={(ev) => { setTypedHandle(true); setHandle(handleFrom(ev.target.value)); }} />
          </Field>
        </div>
        <Toggle checked={matchTheme} onChange={(ev) => setMatchTheme(ev.target.checked)} label={<>Match the theme: go by a {pack.name} name while that theme is on</>} />
        {matchTheme && (
          <div className="crew-who">
            <Field label={<>{pack.name} icon</>} className="crew-emoji">
              <Input value={themedEmoji} maxLength={8} placeholder={emoji || "✦"} aria-label={`Icon under the ${pack.name} theme`} onChange={(ev) => setThemedEmoji(ev.target.value)} />
            </Field>
            <Field label={<>{pack.name} name</>}>
              <Input value={themedName} maxLength={24} placeholder={name || "Their name under this theme"} aria-label={`Name under the ${pack.name} theme`} onChange={(ev) => setThemedName(ev.target.value)} />
            </Field>
          </div>
        )}
        <span className="pc-hint">{member ? `You message them with @${member.id}. The handle can't change: their memory and history are filed under it.` : `You'll message them with @${handle || "handle"}.`}</span>

        <FieldGroup label="Colour">
          <SwatchPicker label="Colour" options={SWATCHES} value={color} onChange={setColor} size={24} />
        </FieldGroup>

        <Field label="What they're for" hint={<>One line. The {nameNow("Quartermaster")} reads this when choosing who to send.</>}>
          <Input value={role} maxLength={160} placeholder="Testing: writes and runs tests, and reports what fails and why." onChange={(ev) => setRole(ev.target.value)} />
        </Field>
        <Field label="How they work">
          <TextArea value={persona} rows={4} maxLength={4000}
            placeholder="How they should go about the job: what to check first, what a good result looks like, what to hand back."
            onChange={(ev) => setPersona(ev.target.value)} />
        </Field>

        <Disclosure summary="Personality and boundaries (optional)">
          <div className="dialog-form">
            <Field label="Personality">
              <Input value={personality} maxLength={240} placeholder="Meticulous and a little dry. Never says a test passed without running it." onChange={(ev) => setPersonality(ev.target.value)} />
            </Field>
            <Field label="They handle">
              <Input value={handles} maxLength={300} placeholder="writing tests, running test suites, reproducing bugs" onChange={(ev) => setHandles(ev.target.value)} />
            </Field>
            <Field label="Not theirs" hint={<>Asked for something outside their job, {an("crew")} member declines in one line and names who should take it.</>}>
              <Input value={notFor} maxLength={300} placeholder={`fixing the code under test (the ${nameNow("Artificer")}), prose (the ${nameNow("Scribe")})`} onChange={(ev) => setNotFor(ev.target.value)} />
            </Field>
          </div>
        </Disclosure>

        <FieldGroup label="What they can do" name="Abilities" hint="Everyone can read and search files in the conversation's project, and keeps their own memory.">
          <Toggle checked={web} onChange={(ev) => setWeb(ev.target.checked)} label="Search the web and fetch pages" />
          <Field label="Write files">
            <Select aria-label="Write files" value={write} onChange={(ev) => setWrite(ev.target.value as typeof write)}>
              <option value="">No</option>
              <option value="outputs">Only in their own outputs folder</option>
              <option value="project">In projects too (create and edit files)</option>
            </Select>
          </Field>
          <Toggle checked={shell} onChange={(ev) => setShell(ev.target.checked)} label={<>Run shell commands (they ask you first, as the {nameNow("Artificer")} does)</>} />
          <Toggle checked={wiki} onChange={(ev) => setWiki(ev.target.checked)} label={<>Save findings to the {w("camp")} wiki's notes</>} />
          <Toggle checked={images} onChange={(ev) => setImages(ev.target.checked)} label="Draw pictures with OpenAI's image model, into their own outputs folder (uses your OpenAI key, billed per picture)" />
          <Toggle checked={browser} onChange={(ev) => setBrowser(ev.target.checked)} label="Use the outpost's browser, in a tab of their own you can watch and take over (clicking and typing on sites that aren't local asks you first)" />
          <Toggle checked={design} onChange={(ev) => setDesign(ev.target.checked)} label="Open designs in Figma (once it's linked in Settings → Connectors), and post a comment on one after you approve its words" />
          {risky && (
            <Banner tone="wait" title={<>This {w("crew")} member reads the web and can also change things.</>}>
              A page they read could try to talk them into a change you didn't ask for.
              The {nameNow("Scout")} is limited to its own outputs folder for that reason. If you keep both, read their plans and approvals with that in mind.
            </Banner>
          )}
        </FieldGroup>
        <span className="pc-hint">Their model, effort, and turn limit are set from their card: click the model line under their name.</span>

        {error && <Banner tone="bad" title={error} />}
      </form>
    </Dialog>
  );
}
