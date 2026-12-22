// Settings → Phone: approvals on your phone, through ntfy.
import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import { w } from "../utils/words.ts";
import { plural, when } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { Banner, Button, Input, SettingRow, Stamp, Toggle, SettingsActions, SettingsNote } from "../parts/parts.tsx";

type PhoneNow = { topic: string; server: string; approve: string[] | null; on: boolean };
const PHONE_KINDS: [string, string][] = [["plan", "Plans"], ["job", "New jobs"], ["shell", "Shell commands"], ["tool", "Connector writes"]];
export function Phone({ S, refresh }: { S: CampState; refresh: () => void }) {
  const p = S.settings.phone;
  // The topic answers asks from a phone, so it isn't in the state every page gets: on the camp's
  // own machine it's read here, for subscribing to it; from anywhere else it's set up and changed
  // nowhere but there, and only turned off.
  const away = S.here === false;
  const [topic, setTopic] = useState("");
  const [loaded, setLoaded] = useState(away || !p.topicSet);
  const [server, setServer] = useState(p.server);
  const [approve, setApprove] = useState<string[]>(p.approve ?? ["plan", "job", "question"]);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (away || !p.topicSet) return;
    let live = true;
    api<PhoneNow>("/api/phone")
      .then((now) => { if (live) { setTopic(now.topic); setServer(now.server); if (now.approve) setApprove(now.approve); setLoaded(true); } })
      .catch((e) => { if (live) setNote(errorText(e)); });
    return () => { live = false; };
  }, [away, p.topicSet]);
  async function save(ev: FormEvent) {
    ev.preventDefault();
    try { const r = await api<{ on: boolean }>("/api/phone", { topic, server, approve }); setNote(r.on ? "Saved. Phone approvals are on." : "Saved. Phone approvals are off."); refresh(); }
    catch (e) { setNote(errorText(e)); }
  }
  async function turnOff() {
    try { await api("/api/phone", { topic: "", server: "", approve: [] }); setNote("Phone approvals are off."); refresh(); }
    catch (e) { setNote(errorText(e)); }
  }
  function randomTopic() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    setTopic("camp-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(""));
  }
  const locked = away || !loaded;
  return (
    <form onSubmit={save}>
      <SettingsNote>
        Get a notification through <a href="https://ntfy.sh" target="_blank" rel="noreferrer">ntfy</a> when the {w("camp")} needs a decision, with Approve / Decline buttons.
        The text of each approval goes to the ntfy server, and anyone who knows the topic can read it and press the buttons, so make the topic long and random.
      </SettingsNote>
      {away && <p className="pc-setnote" role="note">You're on another machine. Phone approvals are set up and changed only on the {w("camp")}'s own machine, in a browser there, and the topic is shown only there. From here you can turn them off.</p>}
      <SettingRow label="Status"><Stamp tone={!p.on ? "idle" : p.failing ? "wait" : "done"}>{!p.on ? "Off" : p.failing ? "Not getting through" : "On"}</Stamp></SettingRow>
      {p.on && p.failing && (
        <Banner tone="bad" title="Notifications aren't reaching your phone.">
          Since {when(p.failing.since)}: {p.failing.why}.
          {p.failing.lost > 0 && <> {plural(p.failing.lost, "1 was given up on", `${p.failing.lost} were given up on`)}; the feed names {p.failing.lost === 1 ? "it" : "each"}.</>}
          {p.failing.waiting > 0 && <> {plural(p.failing.waiting, "1 is waiting to be tried again", `${p.failing.waiting} are waiting to be tried again`)}.</>}
          {" "}Check the topic and the server below; this clears when the next one gets through.
        </Banner>
      )}
      <SettingRow label="Topic" help="Subscribe to this topic in the ntfy app. Leave it empty to turn phone approvals off." wide>
        <div className="pc-setrow__form">
          <Input aria-label="ntfy topic" className="grow" value={topic} spellCheck={false} disabled={locked} placeholder={away && p.topicSet ? "Set (shown on its own machine)" : "camp-…"} onChange={(ev) => setTopic(ev.target.value)} />
          <Button small disabled={locked} onClick={randomTopic}>Generate</Button>
        </div>
      </SettingRow>
      <SettingRow label="Server" help="Your own ntfy server, or leave empty for https://ntfy.sh." wide>
        <Input aria-label="ntfy server" className="grow" value={server} spellCheck={false} disabled={locked} placeholder="https://ntfy.sh" onChange={(ev) => setServer(ev.target.value)} />
      </SettingRow>
      <SettingRow label="Approve from the phone" help="Anything not ticked is notify-only: you answer it at your desk. Questions always need typing, so they're answered here." wide>
        <div className="checks">
          {PHONE_KINDS.map(([k, label]) => (
            <Toggle key={k} kind="switch" label={label} checked={approve.includes(k)} disabled={locked}
              onChange={(ev) => setApprove((a) => ev.target.checked ? [...a, k] : a.filter((x) => x !== k))} />
          ))}
        </div>
      </SettingRow>
      <SettingsActions>
        {away ? p.topicSet && <Button small onClick={turnOff}>Turn off</Button> : <Button small variant="primary" type="submit" disabled={!loaded}>Save</Button>}
        <span className="meta">{note}</span>
      </SettingsActions>
    </form>
  );
}
