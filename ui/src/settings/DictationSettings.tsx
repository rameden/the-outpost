// Settings → Voice, the Dictation half (under reading aloud): which speech provider hears you,
// with the line on where your voice goes; whether the key is held or tapped; and the key itself,
// set by pressing the new one.
//
// Who hears you is the outpost's choice, kept by its server (services/dictation.service.ts asks
// and sets it). Hold or tap and the key are this browser's (stores/prefs.store.ts).

import { useEffect, useState, type KeyboardEvent } from "react";
import { Banner, Choices, Kbd, KeyCapture, LinkButton, Segmented, SettingRow, SettingsNote, SettingsSub, Spinner } from "../parts/parts.tsx";
import { bindingOf, captureKeys, keyTrouble, onMac, setDictateKey, useDictateKey } from "../config/shortcuts.ts";
import { errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { chooseProvider, chosenOf, listenState, providersOf, whereOf, type ListenState } from "../services/dictation.service.ts";
import { dictateMode } from "../stores/prefs.store.ts";
import { outpostName } from "../config/outpost.ts";

export function DictationSettings() {
  const [ear, setEar] = useState<ListenState | null>(null);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [refused, setRefused] = useState("");
  const key = useDictateKey();
  useEffect(() => {
    let on = true;
    listenState().then((s) => { if (on) setEar(s); }, (e) => { if (on) setError(errorText(e)); });
    return () => { on = false; };
  }, []);

  const chosen = ear && chosenOf(ear), providers = ear ? providersOf(ear) : [];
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
      {(ear || !error) && (
        <SettingRow wide label="Who hears you" help="The speech provider that turns what you say into text, with a key the outpost holds.">
          {!ear ? <Spinner label="Asking the outpost who can hear you…" /> : (
            <>
              <Choices name="Who hears you" value={chosen!.id} onChange={(id) => void choose(id)}
                options={providers.map((p) => ({ id: p.id, label: p.name, help: "Ready.", disabled: p.ready ? undefined : p.reason || `This outpost has no ${p.name} key.` }))} />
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
      <SettingRow label="Hold or tap" help="Hold the key while you talk, or tap it once to start and again to stop.">
        <Segmented label="Hold the key, or tap it" value={dictateMode.use()} onChange={(v) => dictateMode.set(v)}
          options={[{ value: "hold", label: "Hold to talk" }, { value: "tap", label: "Tap to start and stop" }]} />
      </SettingRow>
      <SettingRow label="Dictation key" help={`Press Change, then the key you want, with ${onMac() ? "Ctrl, Option or ⌘" : "Ctrl or Alt"} held. Kept in this browser.`}>
        <KeyCapture label="Dictation key" keys={key.label} onKey={press} onWaiting={(on) => { captureKeys(on); setRefused(""); }}
          onReset={key.changed ? () => { setRefused(""); setDictateKey(null); } : undefined}
          note={refused || caution} tone={refused ? "bad" : "wait"} />
      </SettingRow>
    </>
  );
}
