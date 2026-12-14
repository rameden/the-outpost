import { randomUUID } from "node:crypto";
import { createChatGPTPlan } from "../../providers/chatgpt-plan.provider.js";
import type { PlanUsage } from "../../routes/chatgpt.routes.js";
import type { PlanSettings } from "../../shared/chatgpt-plan.js";
import { planQueue } from "../run/plan-agent.service.js";
import { createPlanAuth } from "./auth.service.js";
import { openPlanStores } from "./auth-store.service.js";
import type { PlanHttp } from "./contracts.js";
import { currentPlan } from "./scope.service.js";
import { planEnabled } from "./policy.service.js";

// Construct only after checking the owner. Never add this provider to PRESETS.
export function planRuntime(eligible: () => boolean, stores = openPlanStores(), auth = createPlanAuth(stores), http?: PlanHttp) {
  const { db, registrations } = stores;
  db.exec(`CREATE TABLE IF NOT EXISTS plan_usage (row TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plan_tests (ref TEXT, epoch INTEGER, listing TEXT, model TEXT, PRIMARY KEY(ref,model))`);
  const log = (entry: PlanUsage) => db.prepare("INSERT INTO plan_usage VALUES (?)").run(JSON.stringify(entry));
  const evidence = {
    clear(ref: string) { db.prepare("DELETE FROM plan_tests WHERE ref=?").run(ref); },
    read(ref: string, epoch: number, listing: string) {
      db.prepare("DELETE FROM plan_tests WHERE ref=? AND (epoch<>? OR listing<>?)").run(ref, epoch, listing);
      return db.prepare("SELECT model FROM plan_tests WHERE ref=?").all(ref).map(r => String(r.model));
    },
  };
  const provider = createChatGPTPlan({ registrations, eligible, http, evidence,
    accountStatus: auth.account.status, authorization: auth.authorization, refresh401: auth.refresh401,
    preflight: turn => {
      const scope = currentPlan();
      return scope?.policy === turn.policy && scope.signal === turn.signal && !scope.signal.aborted;
    }, onPartial() { /* the queue marks provisional text on every failure */ },
  });
  const settings: PlanSettings = { ...auth.account, ...provider.discovery, async status() {
      const status = await provider.status();
      if (status.enabled && status.connection.planPermission === "granted" && status.connection.usage === "open" && status.connection.astraListed === "unknown") {
        const ref = status.connection.profile.registrationRef;
        // A listing is not inference. Revalidate saved evidence only for this registration.
        if (db.prepare("SELECT 1 FROM plan_tests WHERE ref=?").get(ref)) {
          await provider.discovery.models({ registrationRef: ref, refresh: false });
          return provider.status();
        }
      }
      return status;
    },
    async select(body) {
      const prior = await registrations.selected();
      const result = await auth.account.select(body);
      if (result.ok && prior !== body.registrationRef) {
        if (prior) provider.invalidate(prior);
        provider.invalidate(body.registrationRef);
      }
      return result;
    },
    async signout(body) {
      provider.invalidate(body.registrationRef);
      return auth.account.signout(body);
    },
    async test(selection) {
      const started = Date.now();
      const { registrationRef: ref, model } = selection;
      const session = await registrations.session(ref);
      db.prepare("DELETE FROM plan_tests WHERE ref=? AND model=?").run(ref, model);
      const list = await provider.discovery.models({ registrationRef: ref, refresh: false });
      if (!list.ok) return list;
      const result = await provider.discovery.test(selection);
      if (result.ok && session) db.prepare("INSERT OR REPLACE INTO plan_tests VALUES (?,?,?,?)").run(ref, session.epoch, JSON.stringify(list.value), model);
      log({ ...selection, runId: randomUUID(), latencyMs: Date.now() - started, terminal: result.ok ? "completed" : "failed", errorCode: result.ok ? undefined : result.issue });
      return result;
    },
  };
  const queue = planQueue(db, registrations, provider.transport, async policy => {
    if (!eligible() || !planEnabled()) return false;
    const list = await provider.discovery.models({ registrationRef: policy.registrationRef, refresh: false });
    return list.ok && list.value.models.some(x => x.slug === policy.model);
  }, log);
  return { settings, queue,
    async resume(id: string, ref: string) {
      const run = queue.recent(ref).find(x => x.id === id);
      if (!run || run.state !== "paused" || await registrations.selected() !== ref) throw new Error("Not paused");
      // Only an explicit owner Resume lifts an allowance hold. Preserve the credential epoch.
      db.prepare("UPDATE profiles SET state='connected' WHERE registrationRef=? AND state='paused'").run(ref);
      return queue.resume(id);
    }, selected: registrations.selected,
    // Whether the last sign-out here couldn't confirm revocation, for status while the plan is off.
    async revocationUnconfirmed() {
      const status = await auth.account.status();
      return status.enabled && status.revocationUnconfirmed;
    },
    async usageLog(): Promise<PlanUsage[]> {
      return db.prepare("SELECT row FROM plan_usage ORDER BY rowid DESC LIMIT 100").all().map(r => JSON.parse(String(r.row)));
    },
    async close() { queue.stop(); await queue.idle(); await auth.account.cancel(); stores.close(); },
  };
}
