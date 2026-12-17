import { useState } from "react";
import { canNotify, notificationsOn, toggleNotifications } from "../services/notifications.service.ts";
import { chimeOn, playChime, setChime } from "../services/chime.service.ts";
import { w, a as an } from "../utils/words.ts";
import { Button, SettingRow, Toggle } from "../parts/parts.tsx";

// Notifications: a ping in this browser when the camp needs you, and the chime that goes with it.
export function Notifications() {
  const [, redraw] = useState(0);
  return (
    <>
      <SettingRow label="Browser notifications" help={!canNotify() ? "This browser can't show notifications." : Notification.permission === "denied" ? "Blocked for this page in your browser's settings." : `A ping when the ${w("camp")} needs a decision.`}>
        {canNotify() && (
          <Toggle kind="switch" label={notificationsOn() ? "On" : "Off"} checked={notificationsOn()} disabled={Notification.permission === "denied"}
            onChange={async () => { await toggleNotifications(); redraw((n) => n + 1); }} />
        )}
      </SettingRow>
      {notificationsOn() && (
        <SettingRow label="Notification sound" help={`A soft chime with each notification: rising when a decision is needed, settling when ${an("expedition")} finishes, falling when one fails. Remembered in this browser.`}>
          <Toggle kind="switch" label={chimeOn() ? "On" : "Off"} checked={chimeOn()}
            onChange={(ev) => { setChime(ev.target.checked); if (ev.target.checked) playChime("ask"); redraw((n) => n + 1); }} />
          <Button small onClick={() => playChime("ask")}>Decision</Button>
          <Button small onClick={() => playChime("done")}>Finished</Button>
          <Button small onClick={() => playChime("fail")}>Failed</Button>
        </SettingRow>
      )}
    </>
  );
}
