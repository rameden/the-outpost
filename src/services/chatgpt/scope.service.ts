import { AsyncLocalStorage } from "node:async_hooks";
import type { ProviderPolicy } from "./contracts.js";
import { planEnabled, restorePolicy } from "./policy.service.js";

// Defence in depth for indirect calls. Durable work must separately restore its snapshot.
const scope = new AsyncLocalStorage<{ policy: ProviderPolicy; signal: AbortSignal }>();
export const currentPlan = () => scope.getStore();
export class PlanDecision extends Error {
  constructor() { super("Paused: this operation needs a different provider. Start a separate run to change billing."); }
}
export function legacyOnly() {
  if (currentPlan()) throw new PlanDecision();
}
export function withPlan<T>(saved: unknown, signal: AbortSignal, work: (policy: ProviderPolicy, signal: AbortSignal) => T): T {
  const policy = restorePolicy(saved);
  const parent = currentPlan();
  if (!planEnabled() || !policy || (parent && (parent.policy.registrationRef !== policy.registrationRef || parent.policy.model !== policy.model))) throw new PlanDecision();
  const combined = parent ? AbortSignal.any([parent.signal, signal]) : signal;
  combined.throwIfAborted();
  return scope.run({ policy, signal: combined }, work, policy, combined);
}
