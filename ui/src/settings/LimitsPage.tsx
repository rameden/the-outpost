// Settings → Limits & budget.
import type { FormEvent } from "react";
import { api } from "../services/api.service.ts";
import { leadName, money, nameNow } from "../utils/format.ts";
import { w, a as an } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { tryIt } from "../components/StatusLine.tsx";
import { Button, Input, LinkButton, Select, SettingRow, SettingsNote, Toggle } from "../parts/parts.tsx";

export function Limits({ S, refresh, onOpenModels }: { S: CampState; refresh: () => void; onOpenModels?: () => void }) {
  const sub = S.runtime === "claude-code";
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  function saveBudget(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const v = String(new FormData(ev.currentTarget).get("budget") ?? "").trim();
    void tryIt(() => api("/api/budget", { usd: v === "" || Number(v) === 0 ? null : Number(v) }), refresh);
  }
  return (
    <>
      <SettingRow label={`Budget per ${w("expedition")}`} help={S.budgetUsd ? `Stops ${an("expedition")} at ${money(S.budgetUsd)}, the whole ${w("crew")} together. It counts only models with a price: one whose price isn't known counts as $0, and the budget can't stop it, until you set its price in Settings → Models.` : `No limit.${sub ? " On your subscription, costs are estimates at API prices." : ""}`}>
        <form onSubmit={saveBudget}>
          <span>$</span><Input key={S.budgetUsd ?? "none"} name="budget" aria-label={`Budget per ${w("expedition")}`} type="number" min="0" step="0.25" placeholder="none" defaultValue={S.budgetUsd ?? ""} />
          <Button small variant="primary" type="submit">Save</Button>
        </form>
      </SettingRow>
      <SettingRow label={`${w("Expeditions")} at once`} help={`The rest wait their turn. More at once uses your ${sub ? "plan's limits" : "API budget"} faster.`}>
        <Select aria-label={`${w("Expeditions")} at once`} value={S.parallel} onChange={(ev) => tryIt(() => api("/api/parallel", { parallel: Number(ev.target.value) }), refresh)}>
          {range(S.settings.parallelMax).map((n) => <option key={n}>{n}</option>)}
        </Select>
      </SettingRow>
      <SettingRow label={`${w("Quests")} at once`} help={`${w("Crew")} members working at the same time across every ${w("expedition")}. One ${leadName()} can send several in a turn.`}>
        <Select aria-label={`${w("Quests")} at once`} value={S.settings.questsAtOnce} onChange={(ev) => tryIt(() => api("/api/quests-at-once", { n: Number(ev.target.value) }), refresh)}>
          {range(S.settings.questsMax).map((n) => <option key={n}>{n}</option>)}
        </Select>
      </SettingRow>
      <SettingRow label="Pick up runs a restart cut off" help={`When the ${w("camp")} is restarted (or goes down) with ${an("expedition")} part-way, that ${w("expedition")} can carry on from what it had done once the ${w("camp")} is back: it waits its turn like anything else, and what was queued behind it follows. Ask first shows a card on the page instead. One you had stopped, or that failed, is never picked up, and one that's cut off again within ten minutes of being picked up is left for you.`}>
        <Select aria-label="Pick up runs a restart cut off" value={S.settings.pickUp} onChange={(ev) => tryIt(() => api("/api/pick-up", { mode: ev.target.value }), refresh)}>
          <option value="on">By itself</option>
          <option value="ask">Ask first</option>
          <option value="off">Leave them</option>
        </Select>
      </SettingRow>
      <SettingRow label="When a check fails" help={`After ${an("quest")} changes files in a linked folder, the ${w("camp")} runs that folder's checks (set on its project page). If one fails, the same ${w("crew")} member is sent back with the failing output to fix what it broke, and the checks run again. Each time is another ${w("quest")}'s worth of usage.`}>
        <Select aria-label="When a check fails" value={S.settings.fixAttempts} onChange={(ev) => tryIt(() => api("/api/quest-checks", { fixAttempts: Number(ev.target.value) }), refresh)}>
          <option value={0}>Just report it</option>
          {range(S.settings.fixAttemptsMax).map((n) => <option key={n} value={n}>{n === 1 ? "Send it back once" : `Send it back up to ${n} times`}</option>)}
        </Select>
      </SettingRow>
      <SettingRow label="Review changes before reporting" help={`Before the ${leadName()} sums up ${an("expedition")} that changed files in a linked folder, it sends the ${nameNow("Warden")} to read the actual diff and look for bugs, missing pieces and changes beyond the request; a real problem gets one fix. Another ${w("quest")}'s worth of usage each time, so it's off unless you want it.`}>
        <Toggle kind="switch" label={S.settings.reviewChanges ? "On" : "Off"} aria-label="Review changes before reporting" checked={S.settings.reviewChanges}
          onChange={(ev) => tryIt(() => api("/api/quest-checks", { review: ev.target.checked }), refresh)} />
      </SettingRow>
      <SettingRow label="Review with a different provider" help={`When a change is reviewed, the ${nameNow("Warden")} can be moved to a model from a different maker than the one that wrote it: a second model from the same family tends to miss what the first one missed. Only a provider you've approved under Settings → Models (the same tick as for confidential projects), or a runner you've switched on there, is picked as that stand-in. It is sent the diff and the files the ${nameNow("Warden")} reads, and it bills you for the review. When none can take it (not approved, not connected, cooling down, too small a model, or over the budget) the ${nameNow("Warden")} reviews on its own model as before, and the feed says which it was. This covers only the stand-in: a ${nameNow("Warden")} you've put on Auto, or on another provider's model, runs where that sends it.`}>
        <Toggle kind="switch" label={S.settings.reviewOtherProvider === true ? "On" : "Off"} aria-label="Review with a different provider" checked={S.settings.reviewOtherProvider === true}
          onChange={(ev) => tryIt(() => api("/api/quest-checks", { otherProvider: ev.target.checked }), refresh)} />
      </SettingRow>
      {S.settings.reviewOtherProvider === true && (() => {
        const all = S.settings.reviewers ?? [];
        const can = all.filter((r) => r.approved);
        const not = all.filter((r) => !r.approved);
        const models = onOpenModels ? <LinkButton inherit icon={false} onClick={onOpenModels}>Settings → Models</LinkButton> : "Settings → Models";
        return (
          <SettingRow label="Who may stand in as the reviewer" wide>
            {!all.length ? <SettingsNote>No other provider is connected. Connect one, or switch on a runner, under {models}.</SettingsNote> : <>
              <SettingsNote>{can.length
                ? <>{can.map((r) => r.name).join(", ")} may be picked. Each time one is, it's sent the diff and the files the {nameNow("Warden")} reads, and bills you for that review.</>
                : <>None yet: no connected provider is approved.</>}</SettingsNote>
              {not.length > 0 && <SettingsNote>{not.map((r) => r.name).join(", ")} {not.length === 1 ? "isn't" : "aren't"} approved. Tick "approved for confidential projects" for {not.length === 1 ? "it" : "each"} under {models} to let {not.length === 1 ? "it" : "them"} review too.</SettingsNote>}
            </>}
          </SettingRow>
        );
      })()}
      <SettingRow label="Watch open pull requests" help={`Every minute while ${w("hq")} is open, the ${w("camp")} looks (with the GitHub CLI, as you) at the pull requests of worktrees the ${w("crew")} worked in lately: failing checks, review comments, conflicts with the base. A conversation whose pull request needs you says so at its top, where one click sends the feedback to the ${w("crew")} in that conversation. Nothing is answered, pushed or merged until you click.`}>
        <Toggle kind="switch" label={S.settings.prWatch ? "On" : "Off"} aria-label="Watch open pull requests" checked={S.settings.prWatch}
          onChange={(ev) => tryIt(() => api("/api/pr-watch", { on: ev.target.checked }), refresh)} />
      </SettingRow>
    </>
  );
}
