// Settings → Voice: reading aloud with ElevenLabs, and under it dictation (DictationSettings.tsx).
//
// Connect by pasting your ElevenLabs API key: the camp checks it with ElevenLabs, keeps it on your
// machine beside the other keys (camp/providers.json, readable only by you, off limits to the
// crew), and never shows it again. Then choose which voice and model read, and try it.
// The key is a tile that opens its card, as the API keys on Settings → Models are: open to begin
// with while there's no key, so the box to paste one into is there.

import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { ask } from "../components/Confirm.tsx";
import { Banner, Button, Field, Input, ProviderCard, ProviderTiles, Select, SettingsActions, SettingsNote, SettingsSub } from "../parts/parts.tsx";
import { ReadAloud } from "../components/ReadAloud.tsx";
import { DictationSettings } from "./DictationSettings.tsx";
import type { CampState } from "../types/camp.ts";

import { w, many } from "../utils/words.ts";
import { outpostName } from "../config/outpost.ts";
type Voice = { id: string; name: string; about: string };
const sample = () => `This is the voice ${outpostName()} reads in. A debrief sounds like this: three ${many(w("expedition"))}, two ${w("quests")}, and one lesson worth keeping.`;

export function VoicePage({ S, refresh }: { S: CampState; refresh: () => void }) {
  // (A camp server started before reading aloud existed doesn't send this: say so rather than fall over.)
  const v = (S.voice as CampState["voice"] | undefined) ?? { connected: false, from: null, voice: "", voiceName: "", model: "", models: [], stale: true as const };
  const [key, setKey] = useState("");
  const [open, setOpen] = useState(v.connected ? "" : "elevenlabs");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [voices, setVoices] = useState<{ voices: Voice[]; limited: boolean } | null>(null);
  useEffect(() => {
    if (!v.connected) { setVoices(null); return; }
    let on = true;
    api<{ voices: Voice[]; limited: boolean }>("/api/voice/voices", {}).then((r) => { if (on) setVoices(r); }, (e) => { if (on) setError(errorText(e)); });
    return () => { on = false; };
  }, [v.connected]);

  const run = async (path: string, body: object, after?: () => void) => {
    setBusy(true); setError("");
    try { await api(path, body); after?.(); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const disconnect = async () => {
    if (!await ask({ title: "Remove the saved ElevenLabs key?", body: "Reading aloud stops working until you connect a key again. Speech already made stays on this machine.", action: "Disconnect and forget the key", danger: true })) return;
    void run("/api/voice/disconnect", {});
  };
  const listed = voices?.voices ?? [];
  if ("stale" in v) return <SettingsNote>Restart the {w("camp")} to turn on reading aloud: the one that's running started before it was added.</SettingsNote>;

  return (
    <div>
      <SettingsNote>{outpostName()} can read to you. Press <b>Read aloud</b> under an answer, a job's report, an inbox item or a ticket's debrief, or select some text in a conversation and choose <b>Read aloud</b>. A small player appears while it reads.</SettingsNote>
      <ProviderTiles label="API key" open={open} onOpen={setOpen}
        note={<>Billed by ElevenLabs, by the character. The key is kept on this machine in <code>camp/providers.json</code>, which only you can read and no {w("crew")} member can open, and is never shown again.</>}
        tiles={[{
          id: "elevenlabs", name: "ElevenLabs", ok: v.connected, status: v.connected ? "Connected" : "Add key",
          panel: (
            <ProviderCard name="ElevenLabs" ok={v.connected} status={v.connected ? "Connected" : "Not connected"}
              note="What you play is sent to ElevenLabs to be turned into speech, and counts against your plan's characters. Nothing is sent until you press Read aloud. Each piece of speech is kept on this machine, so hearing it again is instant and free.">
              {v.connected ? (
                <SettingsActions>
                  {v.from === "env"
                    ? <span className="pc-meta">Its key comes from where the {w("camp")} was started (ELEVENLABS_API_KEY), so it's changed there.</span>
                    : <Button small variant="danger" disabled={busy} onClick={disconnect}>Disconnect and forget the key</Button>}
                </SettingsActions>
              ) : (
                <form className="pc-rowline prov-key" onSubmit={(ev) => { ev.preventDefault(); if (key.trim()) void run("/api/voice/connect", { key }, () => setKey("")); }}>
                  <Input type="password" value={key} autoComplete="off" spellCheck={false} aria-label="ElevenLabs API key" placeholder="Paste your ElevenLabs API key" onChange={(ev) => { setKey(ev.target.value); setError(""); }} />
                  <Button small variant="primary" type="submit" disabled={busy || !key.trim()}>{busy ? "Checking…" : "Connect"}</Button>
                  <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noopener noreferrer">Get a key</a>
                </form>
              )}
            </ProviderCard>
          ),
        }]} />
      {error && <Banner tone="bad" title={error} />}

      {v.connected && (
        <>
          <SettingsSub>Voice</SettingsSub>
          <Field label="Voice" className="prov-small">
            <Select value={v.voice} disabled={busy || !voices} aria-label="Voice"
              onChange={(ev) => void run("/api/voice/set", { voice: ev.target.value, voiceName: listed.find((x) => x.id === ev.target.value)?.name })}>
              {!listed.some((x) => x.id === v.voice) && <option value={v.voice}>{voices ? v.voiceName : "Loading voices…"}</option>}
              {listed.map((x) => <option key={x.id} value={x.id}>{x.name}{x.about ? ` (${x.about})` : ""}</option>)}
            </Select>
          </Field>
          {voices?.limited && <SettingsNote>These are ElevenLabs' library voices. To choose from your own, clones included, give the key the “Voices: Read” permission on elevenlabs.io and connect it again.</SettingsNote>}
          <Field label="Model" className="prov-small">
            <Select value={v.model} disabled={busy} aria-label="Voice model" onChange={(ev) => void run("/api/voice/set", { model: ev.target.value })}>
              {v.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
          <SettingsActions>
            <ReadAloud text={sample()} what="Voice test" label="Test voice" />
          </SettingsActions>
        </>
      )}
      <DictationSettings />
    </div>
  );
}
