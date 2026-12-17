import { useContext, useId } from "react";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { useReading } from "../hooks/useReading.ts";
import { SPEEDS, player, readAloud, spoken } from "../services/readaloud.service.ts";
import { Button, IconButton } from "../parts/parts.tsx";


// A button that reads some text aloud in your ElevenLabs voice. The reading itself is run from the
// player (below), which stays in the top bar wherever you go; this button turns into Stop while its own text
// is the one being read. what: a few words naming the text, for the player. markdown: the text is
// Markdown, to be said without its marks. icon: a bare icon button (in a row of them, under an answer).
export function ReadAloud({ text, what, label = "Read aloud", markdown, icon }: { text: string; what: string; label?: string; markdown?: boolean; icon?: boolean }) {
  const id = useId();
  const r = useReading();
  if (!useContext(VoiceOn)) return null;
  const mine = r.from === id && r.state !== "idle";
  if (icon) return mine
    ? <IconButton icon="stop" label="Stop reading" on onClick={player.stop} />
    : <IconButton icon="speaker" label={label} disabled={!text.trim()} title="Read this aloud. Its text goes to ElevenLabs to be spoken." onClick={() => readAloud(markdown ? spoken(text) : text, { what, from: id })} />;
  return mine
    ? <Button small onClick={player.stop}>Stop reading</Button>
    : <Button small disabled={!text.trim()} title="Read this aloud. Its text goes to ElevenLabs to be spoken." onClick={() => readAloud(markdown ? spoken(text) : text, { what, from: id })}>{label}</Button>;
}

// The one player: it sits in the top bar, left of the status chip, while something is being read
// (and when a read failed, to say why), with back, pause, on, speed and stop. It's the same
// wherever the reading was started. Drawn as the catalog's MediaControls is, in the top bar's height: back and on
// quiet, play or pause the one filled button, the speed outlined in 600. It steps by parts, not seconds (the voice
// comes a part at a time), so it has no seek bar.
export function ReadingPlayer() {
  const r = useReading();
  if (r.state === "idle" && !r.error) return null;
  if (r.state === "idle") {
    return (
      <div className="player" role="region" aria-label="Reading aloud">
        <span className="form-error" role="alert" title={r.error}>{r.error}</span>
        <Button variant="quiet" small icon="x" aria-label="Dismiss" title="Dismiss" onClick={player.dismiss} />
      </div>
    );
  }
  const next = SPEEDS[(SPEEDS.indexOf(r.speed) + 1) % SPEEDS.length];
  const loading = r.state === "loading";
  return (
    <div className="player" role="region" aria-label="Reading aloud">
      <span className="player-what">
        <b title={r.what}>{r.what || "Reading aloud"}</b>
        <span role="status">{loading ? "Fetching the voice…" : r.parts > 1 ? `Part ${r.part} of ${r.parts}` : r.state === "paused" ? "Paused" : "Playing"}</span>
      </span>
      <Button variant="quiet" small icon="back" aria-label="Back a part" title="Back a part" disabled={r.part <= 1} onClick={() => player.skip(-1)} />
      {r.state === "paused"
        ? <Button variant="primary" small icon="play" aria-label="Resume" title="Resume" onClick={player.resume} />
        : <Button variant="primary" small icon="pause" aria-label="Pause" title="Pause" disabled={loading} onClick={player.pause} />}
      <Button variant="quiet" small icon="forward" aria-label="On a part" title="On a part" disabled={r.part >= r.parts} onClick={() => player.skip(1)} />
      <Button variant="outline" small aria-label={`Reading speed ${r.speed}×. Change to ${next}×`} title="Reading speed" onClick={() => player.setSpeed(next)}>{r.speed}×</Button>
      <Button variant="quiet" small icon="x" aria-label="Stop reading" title="Stop reading" onClick={player.stop} />
    </div>
  );
}
