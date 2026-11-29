// Quest slots: how many dispatched quests run at once, camp-wide, and how a quest waiting on its
// helpers lends them its slot.
import { questLimit } from "../outposts/settings.service.js";

// How many dispatched quests run at once, camp-wide (settings "questsAtOnce", default 4). The
// Quartermaster can send several adventurers in one turn and several expeditions can run side by
// side; without a cap that can drain a plan's limits in minutes. Extra quests wait their turn.
export let questsRunning = 0;
const questWaiters: (() => void)[] = [];
export async function questSlot(signal?: AbortSignal): Promise<boolean> {
  while (questsRunning >= questLimit()) {
    if (signal?.aborted) return false;
    await new Promise<void>((ok) => {
      // Woken by a freed slot or by Stop. Either way it leaves the line: a stopped quest that stayed
      // in it would be handed the next free slot and waste it, leaving a quest behind it waiting
      // on a slot that's already free.
      const wake = () => {
        signal?.removeEventListener("abort", wake);
        const at = questWaiters.indexOf(wake);
        if (at >= 0) questWaiters.splice(at, 1);
        ok();
      };
      questWaiters.push(wake);
      signal?.addEventListener("abort", wake, { once: true });
    });
  }
  if (signal?.aborted) return false;
  questsRunning++;
  return true;
}
export function releaseQuestSlot() {
  questsRunning--;
  questWaiters[0]?.(); // it takes itself out of the line
}
// A quest that sends helpers waits for them and does nothing else meanwhile, so its slot is theirs
// to use while it waits: the limit counts the quests working, at every depth, and a quest waiting
// on its helpers can never starve them of the slot it sits on. It takes a slot back (waiting its
// turn like anyone) when the last helper is in.
// out: helpers it has out. holding: it has a slot now.
export const slotHolders = new Map<string, { out: number; holding: boolean }>();
export async function whileHelping<T>(questId: string | undefined, fn: () => Promise<T>): Promise<T> {
  const st = questId ? slotHolders.get(questId) : undefined;
  if (!st) return fn(); // whoever you talk to directly holds no slot: its helpers just take theirs
  st.out++;
  if (st.holding) { st.holding = false; releaseQuestSlot(); }
  try {
    return await fn();
  } finally {
    st.out--;
    if (!st.out) {
      await questSlot(); // not stopped by Stop: the quest goes on to end, and frees what it holds then
      // While it waited, it may have sent another helper (the slot is theirs again) or ended.
      if (st.out || slotHolders.get(questId!) !== st) releaseQuestSlot();
      else st.holding = true;
    }
  }
}
// For the tests: taking and freeing a slot directly, and how many quests hold one or wait for one.
export const questSlotsForTests = { take: questSlot, release: releaseQuestSlot, now: () => ({ running: questsRunning, waiting: questWaiters.length }),
  hold: (questId: string) => void slotHolders.set(questId, { out: 0, holding: true }), drop: (questId: string) => void slotHolders.delete(questId), whileHelping };
