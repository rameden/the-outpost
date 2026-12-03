// The top bar's two buttons for a decoration's drift (Ground.tsx), shown only while there is one,
// named as its pack says (Winter's: Clear calls the elves out to shovel it all away, and Melt melts
// it). Neither does anything while the drift is empty or already being cleared or melting. Each has a
// lamp: red while it's ready, green while its job runs, dark while it can't be pressed.
import { askGround, ground } from "../stores/ground.store.ts";

export function GroundControls() {
  const { words: w, any, doing } = ground.use();
  if (!w) return null;
  const idle = any && !doing;
  return (
    <div className="snow-controls" role="group" aria-label={`The ${w.what}`}>
      <button type="button" className="snow-btn" disabled={!idle} aria-pressed={doing === "clear"} onClick={() => askGround("clear")}
        title={doing === "clear" ? w.clearingTitle : any ? w.clearTitle : `No ${w.what} to clear`}>
        <span className="snow-lamp" aria-hidden="true" />{doing === "clear" ? w.clearing : w.clear}
      </button>
      <button type="button" className="snow-btn" disabled={!idle} aria-pressed={doing === "melt"} onClick={() => askGround("melt")}
        title={doing === "melt" ? w.meltingTitle : any ? w.meltTitle : `No ${w.what} to melt`}>
        <span className="snow-lamp" aria-hidden="true" />{doing === "melt" ? w.melting : w.melt}
      </button>
    </div>
  );
}
