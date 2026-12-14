import type { PlanSelection } from "../../shared/chatgpt-plan.js";
import type { ProviderPolicy } from "./contracts.js";

export const planProvider = "chatgpt_plan";

export function planEnabled(): boolean {
  return process.env.CAMP_CHATGPT_PLAN === "1";
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function planId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/.test(value);
}

function selection(value: unknown): value is PlanSelection {
  return isRecord(value) && value.provider === planProvider && planId(value.registrationRef) && planId(value.model);
}

// A selection is not an authorization. Require listing and verification at dispatch too.
export function snapshotPolicy(value: unknown): ProviderPolicy | null {
  if (!selection(value) || Object.keys(value).length !== 3) return null;
  return Object.freeze({
    provider: planProvider, registrationRef: value.registrationRef, model: value.model,
    allowedProviders: Object.freeze([planProvider] as const), allowPaidFallback: false, onUsageLimit: "pause",
  });
}

export function restorePolicy(value: unknown): ProviderPolicy | null {
  if (!isRecord(value) || !selection(value) || Object.keys(value).length !== 6
      || !Array.isArray(value.allowedProviders) || value.allowedProviders.length !== 1
      || value.allowedProviders[0] !== planProvider || value.allowPaidFallback !== false || value.onUsageLimit !== "pause") return null;
  return snapshotPolicy({ provider: value.provider, registrationRef: value.registrationRef, model: value.model });
}

// Check the *actual* destination, not the picker value. Registration refs are non-recycled
// principal mappings; A verifies the grants/identity and lends a bearer for this epoch only.
export function allowPlanDispatch(policy: unknown, target: {
  provider: string; registrationRef: string; model: string; credential: string; source: string;
  epoch: number; sessionEpoch: number;
}): boolean {
  const saved = restorePolicy(policy);
  return planEnabled() && saved !== null && target.provider === saved.provider && target.source === planProvider
    && target.credential === "oauth" && target.registrationRef === saved.registrationRef && target.model === saved.model
    && Number.isSafeInteger(target.epoch) && target.epoch >= 0 && target.epoch === target.sessionEpoch;
}
