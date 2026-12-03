// The top bar's two buttons for Winter's drift (components/Snowdrift.tsx), shown only while there is
// one: Clear calls the elves out to shovel it all away, and Melt melts it. Neither does anything
// while the drift is empty or already being cleared or melting.
import { askSnow, snow } from "../stores/snow.store.ts";

export function SnowControls() {
  const { on, any, doing } = snow.use();
  if (!on) return null;
  const idle = any && !doing;
  return (
    <div className="snow-controls" role="group" aria-label="The snow">
      <button type="button" className="snow-btn" disabled={!idle} aria-pressed={doing === "clear"} onClick={() => askSnow("clear")}
        title={doing === "clear" ? "The elves are out clearing the snow" : any ? "Clear: call the elves out to shovel the snow away" : "No snow to clear"}>
        {doing === "clear" ? "Clearing…" : "Clear"}
      </button>
      <button type="button" className="snow-btn" disabled={!idle} aria-pressed={doing === "melt"} onClick={() => askSnow("melt")}
        title={doing === "melt" ? "The snow is melting" : any ? "Melt: melt the snow away" : "No snow to melt"}>
        {doing === "melt" ? "Melting…" : "Melt"}
      </button>
    </div>
  );
}
