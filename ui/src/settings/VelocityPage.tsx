// Settings → Velocity: hold a key, say what you want, and a crew member of its own works the app.
// Here: on or off, the talk key, the model that crew member thinks on, what a spoken yes may
// answer, and whether a send or an answer is read back first; and, as one line from dictation's
// own state, who hears you (chosen in Settings → Voice, not here).
//
// It's all the outpost's, kept by its server (services/velocity.service.ts asks and sets it), and
// set only on the outpost's own machine: from anywhere else the page says so instead.
// Spoken replies are kept by the server but nothing speaks them yet, so they aren't offered.

import { useEffect, useState, type KeyboardEvent } from "react";
import { Banner, KeyCapture, LinkButton, SettingRow, SettingsNote, SettingsSub, Toggle } from "../parts/parts.tsx";
import { ModelSelect } from "../components/ModelSelect.tsx";
import { useModelList } from "../hooks/useModelList.ts";
import { bindingLabel, bindingOf, captureKeys, keyTrouble, onMac, sameBinding, type Binding } from "../config/shortcuts.ts";
import { errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { chosenOf, listenState, whereOf, type ListenState } from "../services/dictation.service.ts";
import { setVelocity, type SpokenKind, type VelocityChange, type VelocityState } from "../services/velocity.service.ts";
import { friendlyModel } from "../utils/modelNames.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";

const KIND_LABEL: Record<SpokenKind, string> = { plan: "Plan cards", question: "Question cards" };
const KIND_HELP: Record<SpokenKind, string> = { plan: "Approve or turn down a plan.", question: "Answer a question one of them asks." };
const open = (section: string) => say({ do: "command", name: "settings", arg: section });

// The seventh's name as a sentence says it: "the Outrider", "Turbo".
const calledOf = (v: VelocityState) => v.crew.called ?? `the ${v.crew.name}`;

export function VelocityPage({ S, refresh }: { S: CampState; refresh: () => void }) {
  // (A camp server from before Velocity doesn't send it.)
  const kept = S.velocity as VelocityState | undefined;
  const [v, setV] = useState(kept);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The state as the page has it follows the outpost's, however it was changed.
  useEffect(() => { setV(S.velocity as VelocityState | undefined); }, [S.velocity]);

  if (!v) return <><SettingsSub>Velocity</SettingsSub><SettingsNote>This {w("camp")}'s server is older than this page and has no Velocity. Update it, then look again.</SettingsNote></>;
  const called = calledOf(v);
  if (!S.here) {
    return (
      <>
        <SettingsSub>Velocity</SettingsSub>
        <SettingsNote>Velocity is {v.on ? "on" : "off"}. It works the page in front of you, so it's set on the {w("camp")}'s own machine: open Settings → Velocity in a browser there.</SettingsNote>
      </>
    );
  }

  const change = async (c: VelocityChange): Promise<boolean> => {
    setBusy(true); setError("");
    try { setV(await setVelocity(c)); refresh(); return true; } catch (e) { setError(errorText(e)); return false; } finally { setBusy(false); }
  };

  return (
    <>
      <SettingsSub>Velocity</SettingsSub>
      <SettingsNote>Hold the talk key, say what you want, and let go: {called} works the app for you while you watch.</SettingsNote>
      {error && <Banner tone="bad" title={error} />}
      <SettingRow label="Velocity" help={`While it's on, ${called} is with the ${w("crew")}.`}>
        <Toggle kind="switch" label={v.on ? "On" : "Off"} checked={v.on} disabled={busy} onChange={(ev) => void change({ on: ev.target.checked })} />
      </SettingRow>
      <TalkKey v={v} change={change} />
      <Model v={v} S={S} change={change} busy={busy} />
      <SettingRow label="A spoken yes may answer" help="Everything else waits for a click.">
        {v.kinds.map((k) => (
          <Toggle key={k} label={KIND_LABEL[k] ?? k} checked={v.spokenYes.includes(k)} disabled={busy}
            onChange={(ev) => void change({ spokenYes: v.kinds.filter((x) => (x === k ? ev.target.checked : v.spokenYes.includes(x))) })} />
        ))}
        <SettingsNote>{v.kinds.map((k) => KIND_HELP[k]).filter(Boolean).join(" ")} Shell commands, connector writes, posts under your name and “always allow” always need a click.</SettingsNote>
      </SettingRow>
      <SettingRow label="Read back first" help={`Before a send or an answer, ${called} says it back and waits for your yes.`}>
        <Toggle kind="switch" label={v.readBack ? "On" : "Off"} checked={v.readBack} disabled={busy} onChange={(ev) => void change({ readBack: ev.target.checked })} />
        {!v.readBack && <SettingsNote>Off: sends and answers go the moment you let go, and Stop is what's left.</SettingsNote>}
      </SettingRow>
      <Hearing />
    </>
  );
}

// The talk key, set by pressing the new one, as dictation's is. A key that's refused says why, and
// it waits for another; one the outpost won't take shows the outpost's line.
function TalkKey({ v, change }: { v: VelocityState; change: (c: VelocityChange) => Promise<boolean> }) {
  const [refused, setRefused] = useState("");
  const mac = onMac();
  const key = v.talkKey as Binding, label = bindingLabel(key, mac);
  const changed = !sameBinding(key, v.defaultTalkKey as Binding);
  const press = (ev: KeyboardEvent<HTMLButtonElement>) => {
    const b = bindingOf(ev);
    if (!b) return false;
    const { refuse } = keyTrouble(b, mac, ev.key, "velocity");
    if (refuse) { setRefused(refuse); return false; }
    void change({ talkKey: b });
    return true;
  };
  const reset = () => {
    const { refuse } = keyTrouble(v.defaultTalkKey as Binding, mac, undefined, "velocity");
    if (refuse) return setRefused(refuse);
    setRefused("");
    void change({ talkKey: null });
  };
  return (
    <SettingRow label="Talk key" help={`Press Change, then the key you want, with ${mac ? "Ctrl, Option or ⌘" : "Ctrl or Alt"} held.`}>
      <KeyCapture label="Talk key" keys={label} onKey={press} onWaiting={(on) => { captureKeys(on); setRefused(""); }}
        onReset={changed ? reset : undefined}
        note={refused || keyTrouble(key, mac, undefined, "velocity").warn} tone={refused ? "bad" : "wait"} />
    </SettingRow>
  );
}

// The model the crew member thinks on: the default (what it comes to, said), or any the outpost
// has. Velocity's agent runs on the API with the outpost's Anthropic key, and on the Claude plan
// when there's none, which is slower: that's said, with the way to connect one.
function Model({ v, S, change, busy }: { v: VelocityState; S: CampState; change: (c: VelocityChange) => Promise<boolean>; busy: boolean }) {
  const { list, error } = useModelList(S.runtime);
  const all = list?.models ?? [];
  const claude = !v.modelNow.includes(":"); // another provider's model is named provider:model
  const noKey = !S.anthropic?.connected;
  return (
    <SettingRow label="Model" help={`What ${calledOf(v)} thinks on, for asks that aren't a plain command.`}>
      <ModelSelect label="Velocity's model" value={v.model ?? ""} models={list?.models} disabled={busy}
        extras={[{ value: "", label: `${friendlyModel(v.defaultModel, undefined, all)} (the default)` }]}
        onChange={(m) => void change({ model: m || null })} />
      {error && <Banner tone="bad" title={error} />}
      {claude && noKey && (
        <SettingsNote>
          With no Anthropic key, it runs on the Claude plan, which is slower: about two and a half seconds an ask, against about one with a key.{" "}
          <LinkButton inherit onClick={() => open("models")}>Connect a key in Settings → Models</LinkButton>
        </SettingsNote>
      )}
    </SettingRow>
  );
}

// Who hears you: dictation's choice, said in one line, with the way to Settings → Voice where it's made.
function Hearing() {
  const [ear, setEar] = useState<ListenState | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let on = true;
    listenState().then((s) => { if (on) setEar(s); }, (e) => { if (on) setError(errorText(e)); });
    return () => { on = false; };
  }, []);
  const chosen = ear && chosenOf(ear);
  const line = error ? error
    : !ear || !chosen ? "Asking the outpost who hears you…"
    : ear.engine === "machine" ? "A speech model on this machine hears you, and your voice stays here."
    : `${whereOf(chosen)}${chosen.ready ? "" : ` ${chosen.reason || `This outpost has no ${chosen.name} key yet.`}`}`;
  return (
    <SettingRow label="Who hears you" help="The same as for dictation.">
      <SettingsNote>{line} <LinkButton inherit onClick={() => open("voice")}>Change it in Settings → Voice</LinkButton></SettingsNote>
    </SettingRow>
  );
}
