import type { IncomingMessage } from "node:http";
import { PlanStoreConflict } from "../services/chatgpt/auth-store.service.js";
import type { PlanIssue, PlanModelList, PlanProfile, PlanResult, PlanSelection, PlanSettings, PlanSignOut, PlanStatus } from "../shared/chatgpt-plan.js";
import { refuse, send } from "../utils/http.js";
import { get, post, type Ctx, type Route } from "./router.js";

// Separate from the API cost ledger. Integration supplies recent, owner-scoped records.
export interface PlanUsage extends PlanSelection {
  runId: string;
  parentId?: string;
  latencyMs: number;
  usage?: { input_tokens: number; output_tokens: number };
  terminal: "completed" | "failed" | "interrupted" | "cancelled" | "paused";
  errorCode?: string;
}

interface Access {
  enabled: () => boolean;
  isOwner: (req: IncomingMessage) => boolean | Promise<boolean>;
  usageLog?: () => Promise<readonly PlanUsage[]>;
  // What an owner needs to sign out while the plan is off. Read only after the owner check.
  signOut?: () => Promise<PlanSignOut>;
}

const base = "/api/chatgpt-plan";
const local = { localOnly: true, bodyLimit: 2048 };
const invalid = () => refuse(400, "Invalid plan request.");
function only(raw: unknown, ...names: string[]): asserts raw is Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k => !names.includes(k))) throw invalid();
}
function id(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,191}$/.test(value)) throw invalid();
  return value;
}
function profileBody(raw: unknown) {
  only(raw, "registrationRef");
  return { registrationRef: id(raw.registrationRef) };
}
function connectBody(raw: unknown) {
  only(raw, "registrationRef");
  return "registrationRef" in raw ? profileBody(raw) : {};
}
function modelsBody(raw: unknown) {
  only(raw, "registrationRef", "refresh");
  if (typeof raw.refresh !== "boolean") throw invalid();
  return { registrationRef: id(raw.registrationRef), refresh: raw.refresh };
}
function testBody(raw: unknown): PlanSelection {
  only(raw, "registrationRef", "provider", "model");
  return selection(raw);
}

// Project even typed service results: a Registration is structurally a PlanProfile but
// contains identity fields that must never be returned. Don't forward exception messages.
function selection({ registrationRef, model, provider }: Record<string, unknown> | PlanSelection): PlanSelection {
  if (provider !== "chatgpt_plan") throw invalid();
  return { provider, registrationRef: id(registrationRef), model: id(model) };
}
function label(text: string) {
  if (typeof text !== "string" || !text.trim() || text.length > 256 || /[\x00-\x1f]|:\/\/|Bearer |^sk-/i.test(text)) throw invalid();
  return text;
}
const profile = (p: PlanProfile) => ({ registrationRef: id(p.registrationRef), label: label(p.label) });
const issues = new Set<PlanIssue>(["disabled", "policy", "identity", "permission", "ineligible", "unsupported", "usage_limit",
  "unavailable", "throttled", "timeout", "interrupted", "cancelled", "invalid_response", "unknown"]);
const issue = (i: PlanIssue): PlanIssue => issues.has(i) ? i : "unknown";
function status(s: PlanStatus): PlanStatus {
  if (!s.enabled) return { enabled: false };
  const c = s.connection;
  const info = {
    enabled: true, profiles: s.profiles.map(profile), revocationUnconfirmed: s.revocationUnconfirmed === true,
    attempt: s.attempt.state === "failed" ? { state: "failed", issue: issue(s.attempt.issue) }
      : { state: s.attempt.state === "pending" ? "pending" : "idle" },
  } satisfies Omit<Extract<PlanStatus, { enabled: true }>, "connection">;
  if (!c.signedIn) return { ...info, connection: { signedIn: false, planPermission: "unknown", astraVerified: false } };
  const active = profile(c.profile);
  if (c.planPermission !== "granted") return { ...info, connection: { signedIn: true, profile: active, planPermission: "disabled", astraVerified: false } };
  const tested = c.tested.filter(t => t.registrationRef === active.registrationRef).map(selection);
  const granted = { signedIn: true, profile: active, planPermission: "granted", usage: c.usage === "open" ? "open" : "paused", tested } as const;
  return { ...info, connection: c.astraListed === true
    ? { ...granted, astraListed: true, astraVerified: c.astraVerified === true && tested.some(t => t.model === "gpt-6.3-astra") }
    : { ...granted, astraListed: c.astraListed === false ? false : "unknown", astraVerified: false } };
}
function models(list: PlanModelList, ref: string): PlanModelList {
  if (list.registrationRef !== ref) throw invalid();
  return { registrationRef: ref, models: list.models.filter(m => m.visibility === "list").map(m => ({
    slug: id(m.slug), display_name: label(m.display_name), visibility: "list",
  })) };
}
function count(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw invalid();
  return n;
}
function activity(row: PlanUsage): PlanUsage {
  const { terminal, usage } = row;
  if (!["completed", "failed", "interrupted", "cancelled", "paused"].includes(terminal)) throw invalid();
  return { ...selection(row), runId: id(row.runId), parentId: row.parentId === undefined ? undefined : id(row.parentId),
    latencyMs: count(row.latencyMs), terminal, errorCode: row.errorCode?.match(/^[a-z][a-z0-9_]{0,79}$/)?.[0],
    usage: usage && { input_tokens: count(usage.input_tokens), output_tokens: count(usage.output_tokens) } };
}
function result<T>(r: PlanResult<T>, clean: (v: T) => T): PlanResult<T> {
  return r.ok ? { ok: true, value: clean(r.value) } : { ok: false, issue: issue(r.issue) };
}

// Mounted by plan-owner.routes.ts. Neither a loopback socket nor a camp key alone establishes ownership.
export function chatgptRoutes(source: PlanSettings | (() => PlanSettings), access?: Access): Route[] {
  const settings = () => typeof source === "function" ? source() : source;
  async function answer(ctx: Ctx<unknown>, action: keyof PlanSettings | "usage-log", run: () => Promise<unknown>) {
    const { req, res, url } = ctx;
    if (url.search || (req.method === "GET" && (req.headers["transfer-encoding"] || Number(req.headers["content-length"])))) throw invalid();
    const disabled = () => send(res, 200, action === "status" ? { enabled: false } : { ok: false, issue: "disabled" });
    if (!access) return disabled();
    let owner = false;
    try { owner = await access.isOwner(req); } catch { /* deny */ }
    if (owner !== true) throw refuse(403, "Only the local owner can manage this plan.");
    // A rollback lease permits only explicit sign-out: status says which refs to sign out and
    // whether a revocation went unconfirmed, and nothing else about the accounts.
    const cleanup = async (unconfirmed = false): Promise<PlanStatus> => {
      if (!access.signOut) return { enabled: false };
      const { registrationRefs, revocationUnconfirmed } = await access.signOut();
      if (!Array.isArray(registrationRefs)) throw invalid();
      return { enabled: false, signOut: { registrationRefs: registrationRefs.map(id), revocationUnconfirmed: unconfirmed || revocationUnconfirmed === true } };
    };
    try {
      if (access.enabled() !== true && action === "status") return send(res, 200, await cleanup());
      if (access.enabled() !== true && action !== "signout") return disabled();
      if (action !== "status" && action !== "signout" && !(await settings().status()).enabled) return disabled();
      const reply = await run();
      if (access.enabled() !== true) {
        if (action === "signout" && reply && typeof reply === "object" && "ok" in reply && reply.ok === true) {
          // Keep the warning: a clear that couldn't confirm revocation still says so.
          const value = "value" in reply ? reply.value : undefined;
          const unconfirmed = !!value && typeof value === "object" && "revocationUnconfirmed" in value && value.revocationUnconfirmed === true;
          return send(res, 200, { ok: true, value: await cleanup(unconfirmed) });
        }
        return disabled();
      }
      send(res, 200, reply);
    } catch (error) {
      // The one diagnostic passed on: it names this machine's two store folders, to the local owner only.
      if (error instanceof PlanStoreConflict) throw refuse(409, error.message);
      throw refuse(503, "ChatGPT plan settings are unavailable.");
    }
  }
  const change = (ctx: Ctx<unknown>, action: keyof PlanSettings, run: () => Promise<PlanResult<PlanStatus>>) =>
    answer(ctx, action, async () => result(await run(), status));
  return [
    get(`${base}/status`, ctx => answer(ctx, "status", async () => status(await settings().status())), { localOnly: true }),
    post(`${base}/connect`, connectBody, ctx => change(ctx, "connect", () => settings().connect(ctx.body)), local),
    post(`${base}/cancel`, (raw: unknown) => { only(raw); }, ctx => change(ctx, "cancel", () => settings().cancel()), local),
    post(`${base}/select`, profileBody, ctx => change(ctx, "select", () => settings().select(ctx.body)), local),
    post(`${base}/signout`, profileBody, ctx => change(ctx, "signout", () => settings().signout(ctx.body)), local),
    post(`${base}/test`, testBody, ctx => change(ctx, "test", () => settings().test(ctx.body)), local),
    post(`${base}/models`, modelsBody, ctx => answer(ctx, "models", async () =>
      result(await settings().models(ctx.body), list => models(list, ctx.body.registrationRef))), local),
    get(`${base}/usage-log`, ctx => answer(ctx, "usage-log", async () => access?.usageLog
      ? { ok: true, value: (await access.usageLog()).map(activity) } : { ok: false, issue: "unavailable" }), { localOnly: true }),
  ];
}
