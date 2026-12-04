import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import { showCost } from "../stores/prefs.store.ts";
import { outpostName } from "../config/outpost.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { tryIt } from "../components/StatusLine.tsx";
import { switchRuntime } from "../services/runtime.service.ts";
import { Row } from "./Row.tsx";
import { Choices } from "./Choices.tsx";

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
    <Row label="Outpost name" help={<>Shown under "Outpost" in the header and in the tab's title, notifications and the theme packs' places, so you can tell your outposts apart (say, Work and Home). Letters, digits and spaces, up to 24 characters. Kept in <code>camp/outpost.json</code>.</>}>
      <form className="inline-form" onSubmit={save}>
        <input aria-label="Outpost name" value={name} maxLength={24} onChange={(ev) => { setName(ev.target.value); setNote(""); }} />
        <button className="btn small primary" type="submit" disabled={!name.trim() || name.trim() === now}>Save</button>
        {note && <span className="meta" role="status"> {note}</span>}
      </form>
    </Row>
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
    <Row label="What this outpost is for" wide help={<>A sentence or three the whole {w("crew")} reads before every request, such as who it's for and what's off limits. Anything true of only one project belongs in that project instead. The star chart shows it too. Up to {DESCRIPTION_MAX} characters.</>}>
      <form className="outpost-about" onSubmit={save}>
        <textarea aria-label="What this outpost is for" rows={3} maxLength={DESCRIPTION_MAX} value={text} placeholder="Work: the payments team at Acme. Jira project PAY. Never touch personal repos."
          onChange={(ev) => { setText(ev.target.value); setNote(""); }} />
        <div className="inline-form">
          <button className="btn small primary" type="submit" disabled={text.trim() === now}>Save</button>
          <span className="meta">{text.length}/{DESCRIPTION_MAX}</span>
          {note && <span className="meta" role="status"> {note}</span>}
        </div>
      </form>
    </Row>
  );
}

// General: the outpost's name, what runs the crew, and a couple of small switches. How the page
// looks, notifications, and other devices and uploads each have a page of their own.
export function General({ S, refresh }: { S: CampState; refresh: () => void }) {
  const costShown = showCost.use();
  const locked = S.settings.runtimeLocked;
  const plan = S.login?.plan ? S.login.plan[0].toUpperCase() + S.login.plan.slice(1) : "";
  async function setRuntime(next: string) {
    if (next === S.runtime) return;
    await switchRuntime(next, refresh);
  }
  return (
    <>
      <OutpostName S={S} refresh={refresh} />
      <OutpostDescription S={S} refresh={refresh} />
      <Row label={`What runs the ${w("crew")}`} help={locked ? `CAMP_RUNTIME=${locked} is set for this server, so it can't be changed here.` : "Applies from the next run. Nothing running is interrupted."} wide>
        <Choices name="Runtime" value={S.runtime} onChange={setRuntime} options={[
          { id: "claude-code", label: `Claude subscription${plan ? ` (${plan})` : ""}`, help: S.login && !S.login.ok ? S.login.problem ?? "Not signed in" : "Through Claude Code. Counts against your plan's usage limits.", disabled: locked ? "Set by CAMP_RUNTIME" : undefined },
          { id: "api", label: "API key", help: "Billed per token to your Anthropic API account.", disabled: locked ? "Set by CAMP_RUNTIME" : undefined },
        ]} />
      </Row>
      <Row label="Name conversations automatically" help="After a new conversation's first answer, the smallest model writes it a short title. Each one uses a little of your plan (or a fraction of a cent on the API). Off, a conversation is named after its first request.">
        <label className="switch"><input type="checkbox" checked={S.settings.autoTitles}
          onChange={(ev) => tryIt(() => api("/api/auto-titles", { on: ev.target.checked }), refresh)} /> {S.settings.autoTitles ? "On" : "Off"}</label>
      </Row>
      <Row label="ADHD-style replies" help={`The ${w("crew")} lead with the next step, number what has steps, say where things stand, keep lists to five and leave out the filler. Applies from the next run; earlier replies stay as they were written. Also /adhd, in the / menu and ⌘K.`}>
        <label className="switch"><input type="checkbox" checked={S.settings.adhdReplies}
          onChange={(ev) => tryIt(() => api("/api/adhd-replies", { on: ev.target.checked }), refresh)} /> {S.settings.adhdReplies ? "On" : "Off"}</label>
      </Row>
      <Row label="Today's cost in the status menu" help={`${S.runtime === "claude-code" ? "The estimate at API prices (your plan isn't charged per run)" : "What the API has cost today"}. It's in the menu under the top bar's status chip (Idle, or what's running); hidden, Orbit leaves it out too. Remembered in this browser. Usage & ${w("expeditions")}, in this menu, always shows it.`}>
        <label className="switch"><input type="checkbox" checked={costShown} onChange={(ev) => showCost.set(ev.target.checked)} /> {costShown ? "Shown" : "Hidden"}</label>
      </Row>
    </>
  );
}
