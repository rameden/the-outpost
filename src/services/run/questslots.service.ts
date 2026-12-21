// Quest slots: how many dispatched quests run at once, camp-wide, and how a quest waiting on its
// helpers lends them its slot.
//
// A quest also holds linked folders (folderlock.service.ts), and a slot and a folder are two things
// to wait for. So that no ring can form of quests each waiting for what the next one holds, a
// quest never waits for a folder while it holds a slot. A quest that has started waits for a
// folder in two places, and gives its slot back first in both (leaveSlot):
// - before its changes land (questtrees.service.ts). It takes a slot again (backInSlot), holding
//   no folder, only if it is sent back to make a merge fit;
// - a helper that git refused a worktree, before it waits for its sender's folder to work in
//   instead (sendQuest in quartermaster.service.ts). It takes a slot again once it has the folder.
// The other way round does happen: a quest that holds a folder waits for a slot once its helpers
// are in, and a helper takes its folders before its slot, and again after such a wait. That can't
// lock anything by itself: whoever waits for a folder holds nothing, so is in nobody's way, and
// whoever holds a slot waits for neither, so gets to the end of their work and frees it. Stop ends
// every wait for a slot.
import { questLimit } from "../outposts/settings.service.js";
import { currentSignal, runSignal } from "./context.service.js";

// How many dispatched quests run at once, camp-wide (settings "questsAtOnce", default 4). The
// Quartermaster can send several adventurers in one turn and several expeditions can run side by
// side; without a cap that can drain a plan's limits in minutes. Extra quests wait their turn.
export let questsRunning = 0;
const questWaiters: ((slot: boolean) => void)[] = [];
let promised = 0; // slots freed for quests that were waiting, which they haven't taken yet
export async function questSlot(signal?: AbortSignal): Promise<boolean> {
  // (A slot promised to a quest that waited isn't a newcomer's to take: first come, first served.)
  while (questsRunning + promised >= questLimit()) {
    if (signal?.aborted) return false;
    const mine = await new Promise<boolean>((ok) => {
      // Woken by a freed slot or by Stop. Either way it leaves the line: a stopped quest that stayed
      // in it would be handed the next free slot and waste it, leaving a quest behind it waiting
      // on a slot that's already free.
      const wake = (slot: boolean) => {
        signal?.removeEventListener("abort", stopped);
        const at = questWaiters.indexOf(wake);
        if (at >= 0) questWaiters.splice(at, 1);
        ok(slot);
      };
      const stopped = () => wake(false);
      questWaiters.push(wake);
      signal?.addEventListener("abort", stopped, { once: true });
    });
    if (!mine) continue;
    promised--;
    if (questsRunning < questLimit()) break; // (not so only when the limit was lowered meanwhile)
  }
  // Stopped just as a slot came free for it: the slot goes to whoever is next in line.
  if (signal?.aborted) { wakeWaiting(); return false; }
  questsRunning++;
  return true;
}
// As many of those waiting as there are free slots, first come first (each takes itself out of the
// line). One freed slot wakes one; a limit that was raised wakes as many as it made room for.
function wakeWaiting() {
  for (const wake of questWaiters.slice(0, Math.max(0, questLimit() - questsRunning - promised))) { promised++; wake(true); }
}
export function releaseQuestSlot() {
  questsRunning--;
  wakeWaiting();
}
// "Quests at once" was changed in Settings: the quests the new limit has room for start now,
// rather than one for each quest that ends.
export const questLimitChanged = () => wakeWaiting();
// A quest that sends helpers waits for them and does nothing else meanwhile, so its slot is theirs
// to use while it waits: the limit counts the quests working, at every depth, and a quest waiting
// on its helpers can never starve them of the slot it sits on. It takes a slot back (waiting its
// turn like anyone) when the last helper is in.
// out: helpers it has out. holding: it has a slot now.
export const slotHolders = new Map<string, { out: number; holding: boolean }>();
// signal: Stop on the quest's run, which ends its wait for a slot (left out: the run's it is called in).
export async function whileHelping<T>(questId: string | undefined, fn: () => Promise<T>, signal: AbortSignal | undefined = stopOfRun()): Promise<T> {
  const st = questId ? slotHolders.get(questId) : undefined;
  if (!st) return fn(); // whoever you talk to directly holds no slot: its helpers just take theirs
  st.out++;
  if (st.holding) { st.holding = false; releaseQuestSlot(); }
  try {
    return await fn();
  } finally {
    st.out--;
    // Stopped while it waited: it goes on to its end with no slot (it does no more work), so Stop
    // on its run is enough to end the wait, whatever the other runs are doing.
    if (!st.out && (await questSlot(signal))) {
      // While it waited, it may have sent another helper (the slot is theirs again), ended, or got
      // a slot already: a second helper sent during the wait and back before it ended waits here
      // too, and one slot is all the quest holds, so the other goes straight back.
      if (st.out || st.holding || slotHolders.get(questId!) !== st) releaseQuestSlot();
      else st.holding = true;
    }
  }
}
// Stop on the run this is called in. (Not a CLI's own call going away: the quest goes on then.)
function stopOfRun(): AbortSignal | undefined {
  const signal = currentSignal();
  return signal && runSignal(signal);
}

// A quest's work is over and its changes are about to land, which waits for the folder they land
// in: its slot goes back first. Whoever holds that folder may be waiting for a slot (a quest whose
// helper is on its way, or just back), so a quest that waited for the folder on a slot could wait
// for ever, and with every slot taken that way no quest in any conversation could start.
export function leaveSlot(questId: string): void {
  const st = slotHolders.get(questId);
  if (st?.holding) { st.holding = false; releaseQuestSlot(); }
}
// ...and it is sent back to work after all (its changes met other work in the same lines): it
// takes a slot again, waiting its turn like anyone. Call it holding no folder. false: the run was
// stopped while it waited.
export async function backInSlot(questId: string, signal?: AbortSignal): Promise<boolean> {
  const st = slotHolders.get(questId);
  if (!st || st.holding || st.out) return true; // it never held one (not a quest), has one, or its helpers have it
  if (!(await questSlot(signal))) return false;
  if (st.holding || st.out || slotHolders.get(questId) !== st) releaseQuestSlot();
  else st.holding = true;
  return true;
}
// For the tests: taking and freeing a slot directly, and how many quests hold one or wait for one.
export const questSlotsForTests = { take: questSlot, release: releaseQuestSlot, now: () => ({ running: questsRunning, waiting: questWaiters.length }),
  hold: (questId: string) => void slotHolders.set(questId, { out: 0, holding: true }), drop: (questId: string) => void slotHolders.delete(questId), whileHelping };
