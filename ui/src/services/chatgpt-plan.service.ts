import type { PlanConnection, PlanIssue, PlanModel, PlanModelList, PlanProfile, PlanResult, PlanSelection, PlanSettings, PlanStatus } from "../../../src/shared/chatgpt-plan.ts";
import type { PlanUsage } from "../../../src/routes/chatgpt.routes.ts";
import { api, ApiError } from "./api.service.ts";

export interface PlanClient extends PlanSettings {
  usageLog?: () => Promise<PlanResult<readonly PlanUsage[]>>;
}
export const astra = "gpt-6.3-astra";
export const messages: Record<PlanIssue, string> = {
  disabled: "Plan access is off.", policy: "Policy does not allow plan use here.", identity: "Reconnect to verify this account.",
  permission: "Reauthorize to grant plan access.", ineligible: "This account is not eligible for plan sharing.",
  unsupported: "This request is not supported by the plan.", usage_limit: "Plan allowance reached. Work on this account is paused.",
  unavailable: "Plan service is temporarily unavailable.", throttled: "Too many requests. Try again later.",
  timeout: "The request timed out.", interrupted: "The response was interrupted.", cancelled: "Request cancelled.",
  invalid_response: "Could not verify the response.", unknown: "Could not complete the request. Check the connection.",
};

const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,191}$/.test(v);
const text = (v: unknown) => typeof v === "string" && v.trim().length > 0 && v.length <= 256;
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const issue = (v: unknown): v is PlanIssue => typeof v === "string" && Object.hasOwn(messages, v);
const profile = (v: unknown): v is PlanProfile => object(v) && id(v.registrationRef) && text(v.label);
const selection = (v: unknown): v is PlanSelection => object(v) && v.provider === "chatgpt_plan" && id(v.registrationRef) && id(v.model);
function connection(c: unknown): c is PlanConnection {
  if (!object(c) || typeof c.astraVerified !== "boolean") return false;
  if (c.signedIn === false) return c.planPermission === "unknown" && !c.astraVerified;
  const p = c.profile;
  if (c.signedIn !== true || !profile(p)) return false;
  if (c.planPermission === "disabled") return !c.astraVerified;
  return c.planPermission === "granted" && (c.usage === "open" || c.usage === "paused")
    && (typeof c.astraListed === "boolean" || c.astraListed === "unknown")
    && Array.isArray(c.tested) && c.tested.every((t: unknown) => selection(t) && t.registrationRef === p.registrationRef)
    && (!c.astraVerified || (c.astraListed === true && c.tested.some((t: unknown) => selection(t) && t.model === astra)));
}
// Only refs and a flag: a sign-out lease never sees labels or other account data.
const signOut = (v: unknown) => v === undefined || (object(v) && Object.keys(v).length === 2 && Array.isArray(v.registrationRefs)
  && v.registrationRefs.every(id) && typeof v.revocationUnconfirmed === "boolean");
function status(v: unknown): v is PlanStatus {
  if (!object(v)) return false;
  return (v.enabled === false && signOut(v.signOut)) || (v.enabled === true && connection(v.connection) && Array.isArray(v.profiles) && v.profiles.every(profile)
    && typeof v.revocationUnconfirmed === "boolean" && object(v.attempt) && (v.attempt.state === "idle" || v.attempt.state === "pending"
      || (v.attempt.state === "failed" && issue(v.attempt.issue))));
}
function listing(v: unknown): v is PlanModelList {
  return object(v) && id(v.registrationRef) && Array.isArray(v.models) && v.models.every((m: unknown) =>
    object(m) && id(m.slug) && m.visibility === "list" && text(m.display_name));
}
function activity(v: unknown): v is readonly PlanUsage[] {
  return Array.isArray(v) && v.every((r: unknown) => object(r) && selection(r) && id(r.runId) && (r.parentId === undefined || id(r.parentId))
    && count(r.latencyMs) && typeof r.terminal === "string" && ["completed", "failed", "paused", "interrupted", "cancelled"].includes(r.terminal)
    && (r.errorCode === undefined || (typeof r.errorCode === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(r.errorCode)))
    && (r.usage === undefined || (object(r.usage) && count(r.usage.input_tokens) && count(r.usage.output_tokens))));
}
const base = "/api/chatgpt-plan/";
async function request<T>(name: string, valid: (value: unknown) => value is T, body?: object): Promise<PlanResult<T>> {
  const result = await api(base + name, body);
  if (object(result)) {
    if (result.ok === true && valid(result.value)) return { ok: true, value: result.value };
    if (result.ok === false && issue(result.issue)) return { ok: false, issue: result.issue };
  }
  return { ok: false, issue: "invalid_response" };
}
export const chatgptPlan: PlanClient = {
  async status() {
    const s = await api(base + "status");
    if (!status(s)) throw new Error(messages.invalid_response);
    return s;
  },
  connect: body => request("connect", status, body), cancel: () => request("cancel", status, {}),
  select: body => request("select", status, body), signout: body => request("signout", status, body),
  test: body => request("test", status, body), models: body => request("models", listing, body),
  usageLog: () => request("usage-log", activity),
};

interface Snapshot {
  status?: PlanStatus;
  models?: readonly PlanModel[];
  log?: PlanResult<readonly PlanUsage[]>;
  busy?: string;
  error?: PlanIssue;
  // What to do when the camp can't open the plan's store (409: two store folders). The camp's own words.
  notice?: string;
}

// One external query per settings panel. Invalidate late polls on cancel, switch or unmount.
export function planQuery(client: PlanClient) {
  let snapshot: Snapshot = {};
  let notify = () => {};
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = (next: Snapshot) => { snapshot = next; notify(); };
  async function load(busy = "", change?: () => Promise<PlanResult<PlanStatus>>, refresh = false) {
    const token = ++generation;
    clearTimeout(timer);
    if (busy) update({ ...snapshot, busy, error: undefined, notice: undefined });
    try {
      const answer = await change?.();
      if (token !== generation) return;
      let error = answer && !answer.ok ? answer.issue : undefined;
      let s: PlanStatus = error === "disabled" ? { enabled: false } : answer?.ok ? answer.value : await client.status();
      if (token !== generation) return;
      let models: readonly PlanModel[] | undefined;
      if (s.enabled && s.connection.planPermission === "granted" && s.attempt.state !== "pending" && s.connection.usage === "open") {
        const registrationRef = s.connection.profile.registrationRef;
        const previous = snapshot.status;
        const sameProfile = previous?.enabled && previous.connection.signedIn && previous.connection.profile.registrationRef === registrationRef;
        update({ status: s, models: sameProfile ? snapshot.models : undefined, busy: "Checking models…", error });
        const result = await client.models({ registrationRef, refresh });
        if (token !== generation) return;
        if (!result.ok) {
          error ??= result.issue;
          if (result.issue === "disabled") s = { enabled: false };
        } else if (result.value.registrationRef !== registrationRef) error = "identity";
        else {
          models = result.value.models;
          if (refresh || s.connection.astraListed === "unknown") s = await client.status();
          if (!s.enabled || s.connection.planPermission !== "granted" || s.connection.profile.registrationRef !== registrationRef) models = undefined;
        }
      }
      if (token !== generation) return;
      update({ status: s, models, error });
      if (s.enabled && s.attempt.state === "pending") timer = setTimeout(() => void load(), 1200);
    } catch (e) {
      const notice = e instanceof ApiError && e.status === 409 && e.message ? e.message : undefined;
      if (token === generation) update({ status: snapshot.status, error: "unknown", notice });
    }
  }
  return {
    read: () => snapshot,
    subscribe(onChange: () => void) {
      notify = onChange;
      void load();
      return () => { ++generation; clearTimeout(timer); notify = () => {}; };
    },
    load,
    async log() {
      const token = generation;
      update({ ...snapshot, busy: "Loading plan usage…" });
      let log: PlanResult<readonly PlanUsage[]>;
      try { log = client.usageLog ? await client.usageLog() : { ok: false, issue: "unavailable" }; }
      catch { log = { ok: false, issue: "unknown" }; }
      if (token !== generation) return;
      if (!log.ok && log.issue === "disabled") update({ status: { enabled: false } });
      else update({ ...snapshot, busy: undefined, log });
    },
  };
}
