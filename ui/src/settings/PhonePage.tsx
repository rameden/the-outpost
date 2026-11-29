// Settings → Phone: approvals on your phone, through ntfy.
import { useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import { cx } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { Row } from "./Row.tsx";

const PHONE_KINDS: [string, string][] = [["plan", "Plans"], ["job", "New jobs"], ["shell", "Shell commands"], ["tool", "Connector writes"]];
export function Phone({ S, refresh }: { S: CampState; refresh: () => void }) {
  const p = S.settings.phone;
  const [topic, setTopic] = useState(p.topic);
  const [server, setServer] = useState(p.server);
  const [approve, setApprove] = useState<string[]>(p.approve ?? ["plan", "job", "question"]);
  const [note, setNote] = useState("");
  async function save(ev: FormEvent) {
    ev.preventDefault();
    try { const r = await api<{ on: boolean }>("/api/phone", { topic, server, approve }); setNote(r.on ? "Saved. Phone approvals are on." : "Saved. Phone approvals are off."); refresh(); }
    catch (e) { setNote(errorText(e)); }
  }
  function randomTopic() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    setTopic("camp-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(""));
  }
  return (
    <form onSubmit={save}>
      <p className="set-note">
        Get a notification through <a href="https://ntfy.sh" target="_blank" rel="noreferrer">ntfy</a> when the {w("camp")} needs a decision, with Approve / Decline buttons.
        The text of each approval goes to the ntfy server, and anyone who knows the topic can read it and press the buttons, so make the topic long and random.
      </p>
      <Row label="Status"><span className={cx("pill", p.on ? "done" : "")}>{p.on ? "On" : "Off"}</span></Row>
      <Row label="Topic" help="Subscribe to this topic in the ntfy app. Leave it empty to turn phone approvals off." wide>
        <div className="inline-form">
          <input aria-label="ntfy topic" className="grow" value={topic} spellCheck={false} placeholder="camp-…" onChange={(ev) => setTopic(ev.target.value)} />
          <button type="button" className="btn small" onClick={randomTopic}>Generate</button>
        </div>
      </Row>
      <Row label="Server" help="Your own ntfy server, or leave empty for https://ntfy.sh." wide>
        <input aria-label="ntfy server" className="grow" value={server} spellCheck={false} placeholder="https://ntfy.sh" onChange={(ev) => setServer(ev.target.value)} />
      </Row>
      <Row label="Approve from the phone" help="Anything not ticked is notify-only: you answer it at your desk. Questions always need typing, so they're answered here." wide>
        <div className="checks">
          {PHONE_KINDS.map(([k, label]) => (
            <label key={k} className="switch"><input type="checkbox" checked={approve.includes(k)}
              onChange={(ev) => setApprove((a) => ev.target.checked ? [...a, k] : a.filter((x) => x !== k))} /> {label}</label>
          ))}
        </div>
      </Row>
      <div className="set-actions"><button className="btn small primary" type="submit">Save</button><span className="meta">{note}</span></div>
    </form>
  );
}
