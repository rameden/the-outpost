// Settings → Voice, the Dictation half (under reading aloud): which speech provider hears you, or
// a model on this machine (which one, its size, its download and removing it), with the line on
// where your voice goes; whether words show as you speak, where the chosen provider can do that;
// whether the key is held or tapped; and the key itself, set by pressing the new one.
//
// Who hears you is the outpost's choice, kept by its server (services/dictation.service.ts asks
// and sets it; services/listenmachine.service.ts fetches and removes the machine's models). Hold
// or tap, words as you speak and the key are this browser's (stores/prefs.store.ts).

import { useEffect, useState, type KeyboardEvent } from "react";
import { Banner, Button, Choices, Kbd, KeyCapture, LinkButton, Progress, Segmented, SettingRow, SettingsNote, SettingsSub, Spinner, Toggle } from "../parts/parts.tsx";
import { DICTATE_DEFAULT, bindingOf, captureKeys, keyTrouble, onMac, setDictateKey, useDictateKey } from "../config/shortcuts.ts";
import { errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { chooseProvider, chosenOf, listenState, providersOf, whereOf, type ListenState } from "../services/dictation.service.ts";
import { chooseMachineModel, fetchMachineModel, removeMachineModel, sizeText, type ListenMachine } from "../services/listenmachine.service.ts";
import { dictateLive, dictateMode } from "../stores/prefs.store.ts";
import { outpostName } from "../config/outpost.ts";

export function DictationSettings() {
  const [ear, setEar] = useState<ListenState | null>(null);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [refused, setRefused] = useState("");
  const key = useDictateKey();
  const live = dictateLive.use();
  useEffect(() => {
    let on = true;
    listenState().then((s) => { if (on) setEar(s); }, (e) => { if (on) setError(errorText(e)); });
    return () => { on = false; };
  }, []);

  // While a model comes in, the outpost is asked how far it's got, once a second.
  const coming = !!ear?.machine?.fetch && !ear.machine.fetch.failed;
  useEffect(() => {
    if (!coming) return;
    let on = true;
    const t = setInterval(() => { listenState().then((s) => { if (on) setEar(s); }, () => { /* asked again in a second */ }); }, 1000);
    return () => { on = false; clearInterval(t); };
  }, [coming]);

  const chosen = ear && chosenOf(ear), providers = ear ? providersOf(ear) : [];
  const machine = ear?.machine;
  const onMachine = ear?.engine === "machine";
  const choose = async (id: string) => {
    if (choosing || id === chosen?.id) return;
    setChoosing(true); setError("");
    try { setEar(await chooseProvider(id)); } catch (e) { setError(errorText(e)); }
    setChoosing(false);
  };
  // A key pressed while the control waits for the new one. Ctrl, Shift, Alt or ⌘ alone is the
  // start of one: it waits for the rest. A key that's refused says why, and it waits for another.
  const press = (ev: KeyboardEvent<HTMLButtonElement>) => {
    const b = bindingOf(ev);
    if (!b) return false;
    const { refuse } = keyTrouble(b, onMac(), ev.key);
    if (refuse) { setRefused(refuse); return false; }
    setDictateKey(b);
    return true;
  };
  const caution = keyTrouble(key.key).warn;
  const needKey = providers.filter((p) => !p.ready);

  return (
    <>
      <SettingsSub>Dictation</SettingsSub>
      <SettingsNote>
        {key.tap ? "Press" : "Hold"} <Kbd>{key.label}</Kbd> in the message box, or press its mic button, and talk. Your words go in at the cursor and wait for your Enter.
        Nothing is recorded outside that, and {outpostName()} keeps none of the sound.
      </SettingsNote>
      {error && <Banner tone="bad" title={error} />}
      {/* The outpost's record of who hears can't be read: nobody does until one is chosen again below. */}
      {ear?.unread && <Banner tone="bad" title="Nobody is chosen to hear you">{ear.reason}</Banner>}
      {(ear || !error) && (
        <SettingRow wide label="Who hears you" help={machine ? "What turns what you say into text: a speech provider, with a key the outpost holds, or a model on this machine." : "The speech provider that turns what you say into text, with a key the outpost holds."}>
          {!ear ? <Spinner label="Asking the outpost who can hear you…" /> : (
            <>
              <Choices name="Who hears you" value={onMachine ? "machine" : chosen!.id} onChange={(id) => void choose(id)}
                options={[
                  ...providers.map((p) => ({ id: p.id, label: p.name, help: "Ready.", disabled: p.ready ? undefined : p.reason || `This outpost has no ${p.name} key.` })),
                  // A camp from before there was a machine sends no `machine`: it isn't offered.
                  ...(machine ? [{ id: "machine", label: "On this machine", help: `A speech model that runs here, with no key. ${machine.languages}`, disabled: machine.state === "unavailable" ? machine.reason : undefined }] : []),
                ]} />
              {/* Where your voice goes with the one that's chosen: in full, never folded behind More. */}
              <SettingsNote>{whereOf(chosen!)}</SettingsNote>
              {needKey.length > 0 && (
                <SettingsNote>
                  A provider is ready once the outpost holds a key for it, connected on the outpost's own machine.
                  {needKey.some((p) => p.id === "elevenlabs") && " ElevenLabs' is the one reading aloud uses, above."}
                  {needKey.some((p) => p.id === "gemini") && " Gemini has a free tier, so a key need not cost money."}
                  {needKey.some((p) => p.id !== "elevenlabs") && <>{" "}<LinkButton inherit onClick={() => say({ do: "command", name: "settings", arg: "models" })}>Open Settings → Models</LinkButton></>}
                </SettingsNote>
              )}
            </>
          )}
        </SettingRow>
      )}
      {onMachine && machine && <MachineModel machine={machine} onState={setEar} />}
      {/* Only where the chosen provider has live words: with any other, a clip is all there is. */}
      {ear?.live === true && (
        <SettingRow label="Words as you speak" help="Your words show dimmed in the box while you talk, and firm up when you let go.">
          <Toggle kind="switch" label={live ? "On" : "Off"} checked={live} onChange={(ev) => dictateLive.set(ev.target.checked)} />
          {/* What it costs, in full: never folded behind More. */}
          <SettingsNote>On a billed {chosen!.name} project this costs about twice what a clip does. Off, one clip goes when you let go.</SettingsNote>
        </SettingRow>
      )}
      <SettingRow label="Hold or tap" help="Hold the key while you talk, or tap it once to start and again to stop.">
        <Segmented label="Hold the key, or tap it" value={dictateMode.use()} onChange={(v) => dictateMode.set(v)}
          options={[{ value: "hold", label: "Hold to talk" }, { value: "tap", label: "Tap to start and stop" }]} />
      </SettingRow>
      <SettingRow label="Dictation key" help={`Press Change, then the key you want, with ${onMac() ? "Ctrl, Option or ⌘" : "Ctrl or Alt"} held. Kept in this browser.`}>
        <KeyCapture label="Dictation key" keys={key.label} onKey={press} onWaiting={(on) => { captureKeys(on); setRefused(""); }}
          onReset={key.changed ? () => { const { refuse } = keyTrouble(DICTATE_DEFAULT); setRefused(refuse ?? ""); if (!refuse) setDictateKey(null); } : undefined}
          note={refused || caution} tone={refused ? "bad" : "wait"} />
      </SettingRow>
    </>
  );
}

// The model on this machine, once it's chosen: which one, each with its size and whether it's
// here, its download with how far it's got, and removing it. Nothing is fetched until you ask.
function MachineModel({ machine, onState }: { machine: ListenMachine; onState: (s: ListenState) => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const model = machine.models.find((m) => m.id === machine.model) ?? machine.models[0];
  if (!model) return null;
  const act = (what: string, go: () => Promise<ListenState>) => async () => {
    if (busy) return;
    setBusy(what); setError("");
    try { onState(await go()); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  const fetch = machine.fetch;
  const comingIn = fetch && !fetch.failed ? machine.models.find((m) => m.id === fetch.model) : undefined;
  const others = machine.models.filter((m) => m.fetched && m.id !== model.id);
  return (
    <SettingRow wide label="Model" help="Each is fetched once from Hugging Face and kept for every outpost on this machine.">
      <Choices name="On-machine model" value={model.id} onChange={(id) => void act("choose", () => chooseMachineModel(id))()}
        options={machine.models.map((m) => ({ id: m.id, label: `${m.name}, ${sizeText(m.bytes)}`, help: `${m.about}${m.fetched ? " On this machine." : ""}` }))} />
      {error && <Banner tone="bad" title={error} />}
      {fetch?.failed && fetch.model === model.id && <Banner tone="bad" title={`The download stopped: ${fetch.failed}`} />}
      {machine.state === "failed" && machine.reason && <Banner tone="bad" title={machine.reason} />}
      {comingIn ? (
        <>
          <Progress value={fetch!.got} max={fetch!.bytes} label={`Downloading ${comingIn.name}`} figure={`${sizeText(fetch!.got)} of ${sizeText(fetch!.bytes)}`} />
          <Button small variant="quiet" disabled={!!busy} onClick={act("remove", () => removeMachineModel(comingIn.id))}>{busy === "remove" ? "Stopping…" : "Stop and remove"}</Button>
        </>
      ) : model.fetched ? (
        <SettingsNote>
          {model.name} is on this machine{machine.state === "ready" ? ", and listening for you" : ""}.{" "}
          <Button small variant="danger" disabled={!!busy} onClick={act("remove", () => removeMachineModel(model.id))}>{busy === "remove" ? "Removing…" : `Remove ${model.name}`}</Button>
        </SettingsNote>
      ) : (
        <Button small variant="primary" disabled={!!busy} onClick={act("fetch", () => fetchMachineModel(model.id))}>
          {busy === "fetch" ? "Starting…" : fetch?.failed && fetch.model === model.id ? `Try the download again (${sizeText(model.bytes)})` : `Download ${model.name} (${sizeText(model.bytes)})`}
        </Button>
      )}
      {others.length > 0 && (
        <SettingsNote>
          Also on this machine: {others.map((m, i) => (
            <span key={m.id}>{i ? ", " : ""}{m.name} ({sizeText(m.bytes)}) <LinkButton inherit icon={false} disabled={!!busy} onClick={act("remove", () => removeMachineModel(m.id))}>remove</LinkButton></span>
          ))}
        </SettingsNote>
      )}
    </SettingRow>
  );
}
