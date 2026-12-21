import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import { showCost } from "../stores/prefs.store.ts";
import { outpostName } from "../config/outpost.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { tryIt } from "../components/StatusLine.tsx";
import { Banner, Button, Input, SettingRow, TextArea, Toggle } from "../parts/parts.tsx";

// This outpost's name: "Outpost <name>" in the header, the tab's title and notifications. Kept in
// camp/outpost.json; the folder it lives in stays where it is.
function OutpostName({ S, refresh }: { S: CampState; refresh: () => void }) {
  const now = S.settings.outpost ?? outpostName();
  const [name, setName] = useState(now);
  const [note, setNote] = useState("");
  useEffect(() => { setName(now); }, [now]);
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setNote("");
    try {
      const r = await api<{ name?: string }>("/api/outpost/name", { name });
      const saved = r.name ?? name.trim();
      setName(saved);
      setNote(saved === now ? "" : "Saved.");
      refresh();
    } catch (e) { setNote(errorText(e)); }
  };
  return (
    <SettingRow label="Outpost name" help={<>Shown under "Outpost" in the header and in the tab's title, notifications and the theme packs' places, so you can tell your outposts apart (say, Work and Home). Letters, digits and spaces, up to 24 characters. Kept in <code>camp/outpost.json</code>.</>}>
      <form onSubmit={save}>
        <Input aria-label="Outpost name" value={name} maxLength={24} onChange={(ev) => { setName(ev.target.value); setNote(""); }} />
        <Button small variant="primary" type="submit" disabled={!name.trim() || name.trim() === now}>Save</Button>
        {note && <span className="meta" role="status"> {note}</span>}
      </form>
    </SettingRow>
  );
}

// What this outpost is for, in a sentence or three: the crew reads it in every prompt, and the star
// chart shows it on the outpost's card. Kept in camp/outpost.json beside the name.
const DESCRIPTION_MAX = 400; // src/config/outpost.ts
function OutpostDescription({ S, refresh }: { S: CampState; refresh: () => void }) {
  const now = S.settings.outpostDescription ?? "";
  const [text, setText] = useState(now);
  const [note, setNote] = useState("");
  useEffect(() => { setText(now); }, [now]);
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setNote("");
    try {
      const r = await api<{ description?: string }>("/api/outpost/description", { description: text });
      const saved = r.description ?? text.trim();
      setText(saved);
      setNote(saved ? "Saved." : "Removed.");
      refresh();
    } catch (e) { setNote(errorText(e)); }
  };
  return (
    <SettingRow label="What this outpost is for" wide help={<>A sentence or three the whole {w("crew")} reads before every request, such as who it's for and what's off limits. Anything true of only one project belongs in that project instead. The star chart shows it too. Up to {DESCRIPTION_MAX} characters.</>}>
      <form className="outpost-about" onSubmit={save}>
        <TextArea aria-label="What this outpost is for" rows={3} maxLength={DESCRIPTION_MAX} value={text} placeholder="Work: the payments team at Acme. Jira project PAY. Never touch personal repos."
          onChange={(ev) => { setText(ev.target.value); setNote(""); }} />
        <div className="pc-setrow__form">
          <Button small variant="primary" type="submit" disabled={text.trim() === now}>Save</Button>
          <span className="meta">{text.length}/{DESCRIPTION_MAX}</span>
          {note && <span className="meta" role="status"> {note}</span>}
        </div>
      </form>
    </SettingRow>
  );
}

// General: the outpost's name and what it's for, and a couple of small switches. What runs the crew
// is on Models; how the page looks, notifications, and other devices and uploads each have a page of their own.
export function General({ S, refresh }: { S: CampState; refresh: () => void }) {
  const costShown = showCost.use();
  return (
    <>
      {!!S.unreadable?.length && (
        <Banner tone="bad" title={S.unreadable.length === 1 ? "One of this outpost's files can't be read." : `${S.unreadable.length} of this outpost's files can't be read.`}>
          What's in {S.unreadable.length === 1 ? "it" : "them"} is missing from these pages, and nothing is saved over {S.unreadable.length === 1 ? "it" : "them"} until {S.unreadable.length === 1 ? "it" : "they"} can be read. Check the permissions and the disk: {S.unreadable.map((f) => `${f.path} (${f.why})`).join("; ")}.
        </Banner>
      )}
      <OutpostName S={S} refresh={refresh} />
      <OutpostDescription S={S} refresh={refresh} />
      <SettingRow label="Name conversations automatically" help="After a new conversation's first answer, the smallest model writes it a short title. Each one uses a little of your plan (or a fraction of a cent on the API). Off, a conversation is named after its first request.">
        <Toggle kind="switch" label={S.settings.autoTitles ? "On" : "Off"} checked={S.settings.autoTitles}
          onChange={(ev) => tryIt(() => api("/api/auto-titles", { on: ev.target.checked }), refresh)} />
      </SettingRow>
      <SettingRow label="ADHD-style replies" help={`The ${w("crew")} lead with the next step, number what has steps, say where things stand, keep lists to five and leave out the filler. Applies from the next run; earlier replies stay as they were written. Also /adhd, in the / menu and ⌘K.`}>
        <Toggle kind="switch" label={S.settings.adhdReplies ? "On" : "Off"} checked={S.settings.adhdReplies}
          onChange={(ev) => tryIt(() => api("/api/adhd-replies", { on: ev.target.checked }), refresh)} />
      </SettingRow>
      <SettingRow label="Today's cost in the status menu" help={`${S.runtime === "claude-code" ? "The estimate at API prices (your plan isn't charged per run)" : "What the API has cost today"}. It's in the menu under the top bar's status chip (Idle, or what's running); hidden, Orbit leaves it out too. Remembered in this browser. Usage & ${w("expeditions")}, in this menu, always shows it.`}>
        <Toggle kind="switch" label={costShown ? "Shown" : "Hidden"} checked={costShown} onChange={(ev) => showCost.set(ev.target.checked)} />
      </SettingRow>
    </>
  );
}
