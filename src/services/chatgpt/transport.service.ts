import { setTimeout as delay } from "node:timers/promises";
import type { CompletedTurn, DispatchResult, OutputItem, PlanAuthorization, PlanBearer, PlanHttp } from "./contracts.js";
import { denied, mapPlanError } from "./errors.service.js";
import { isRecord, planId, planProvider } from "./policy.service.js";

// Raw fetch, not an SDK or the Platform transport. No implicit credentials, redirects,
// retries, alternate origins, default headers or automatic request adaptation.
const planHttp: PlanHttp = (bearer, request) => fetch(`https://api.openai.com${request.path}`, {
  method: request.method, redirect: "error", credentials: "omit", signal: bearer.signal,
  headers: { Authorization: `Bearer ${bearer.accessToken}`, ...(request.method === "POST" && { "Content-Type": "application/json" }) },
  ...(request.method === "POST" && { body: request.body }),
});

export interface TransportOptions {
  authorization: PlanAuthorization;
  http?: PlanHttp;
  // For stores that don't rotate in withBearer itself. A owns refresh/lock/revocation.
  refresh401: "withBearer" | ((ref: string, epoch: number, signal: AbortSignal, rejected: string) => Promise<boolean>);
}

export async function authorizedRequest<T>(options: TransportOptions, ref: string, epoch: number, caller: AbortSignal,
  request: Parameters<PlanHttp>[1], allowed: (bearer: PlanBearer) => boolean,
  read: (response: Response, signal: AbortSignal) => Promise<DispatchResult<T>>, probe = false): Promise<DispatchResult<T>> {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(300_000)]);
  const { authorization, http = planHttp } = options;
  let refreshed = false;
  let retries = 0;
  let started = false;
  let paused = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      let invoked = false;
      let canRefresh = false;
      let rejected = "";
      const result = await authorization.withBearer<T>(ref, signal, async bearer => {
        // A may itself re-lend a rotated token after a rejected request. Never let
        // that turn into a replay of a probe, a streamed response or a second 401.
        if (invoked) {
          if (!canRefresh || refreshed) return denied("identity", "check_auth");
          refreshed = true;
        }
        invoked = true;
        canRefresh = false;
        if (bearer?.source !== planProvider || bearer.registrationRef !== ref || bearer.epoch !== epoch
            || !Number.isSafeInteger(epoch) || epoch < 0 || typeof bearer.accessToken !== "string"
            || !/^[A-Za-z0-9._~+/-]+=*$/.test(bearer.accessToken)) return denied("identity", "check_auth");
        if (!allowed(bearer)) return denied("policy");
        const active = AbortSignal.any([signal, bearer.signal]);
        try {
          active.throwIfAborted();
          const response = await http({ ...bearer, signal: active }, request);
          if (!response.ok || response.redirected) {
            const payload: unknown = await response.json().catch(() => null);
            const error = mapPlanError({ shape: "http", status: response.status, payload, requestId: response.headers.get("x-request-id") ?? undefined,
              streamStarted: false, cancelled: active.aborted });
            rejected = bearer.accessToken;
            canRefresh = !probe && !started && error.status === 401 && error.issue === "identity" && (!error.code || error.code === "invalid_token");
            return { ok: false, error };
          }
          started = true;
          const parsed = await read(response, active);
          if (parsed.ok) active.throwIfAborted();
          return parsed;
        } catch (cause) {
          const timeout = active.reason?.name === "TimeoutError" || (!active.aborted && cause instanceof Error && cause.name === "TimeoutError");
          return { ok: false, error: mapPlanError({ shape: "network", payload: timeout ? { name: "TimeoutError" } : null,
            streamStarted: started, cancelled: active.aborted && !timeout }) };
        }
      });
      if (result.ok) return result;
      const { error } = result;
      if (error.action === "pause_registration") {
        paused = true;
        await authorization.pause(ref);
        return result;
      }
      if (canRefresh && !refreshed && typeof options.refresh401 === "function" && error.status === 401 && error.action === "check_auth") {
        refreshed = true;
        if (await options.refresh401(ref, epoch, signal, rejected)) continue;
      }
      if (error.action !== "retry_pre_stream") return result;
      if (!invoked || probe || started || retries >= 2) return { ok: false, error: { ...error, action: "pause_run" } };
      await delay(200 * 2 ** retries++, undefined, { signal });
    }
  } catch {
    if (paused) return denied("usage_limit", "pause_registration");
    if (signal.aborted) return denied(signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled", "pause_run");
    return denied("identity", "check_auth");
  }
}

// Both persisted history and the final response pass the same schema. Rebuild each
// item rather than letting unknown fields or hosted calls leak back into input.
export function outputItem(value: unknown) {
  if (!isRecord(value) || (value.status != null && value.status !== "completed")) return null;
  const { id, type, status } = value;
  if (id !== undefined && !planId(id)) return null;
  const fields = { ...(id && { id }), ...(status && { status }) };
  if (type === "function_call" && planId(value.call_id) && planId(value.name) && typeof value.arguments === "string"
    && (value.namespace === undefined || value.namespace === "outpost")) {
    return { type, ...fields, ...(value.namespace && { namespace: value.namespace }), call_id: value.call_id, name: value.name, arguments: value.arguments } as const;
  }
  if (type === "message" && value.role === "assistant" && Array.isArray(value.content)) {
    const content = [];
    for (const part of value.content) {
      if (!isRecord(part) || part.type !== "output_text" || typeof part.text !== "string") return null;
      content.push({ type: part.type, text: part.text, annotations: [] });
    }
    return { type, ...fields, role: "assistant", content } as const;
  }
  if (type === "reasoning" && Array.isArray(value.summary) && (value.encrypted_content == null || typeof value.encrypted_content === "string")) {
    const summary = [];
    for (const part of value.summary) {
      if (!isRecord(part) || part.type !== "summary_text" || typeof part.text !== "string") return null;
      summary.push({ type: part.type, text: part.text });
    }
    return { type, ...fields, summary, ...(value.encrypted_content != null && { encrypted_content: value.encrypted_content }) } as const;
  }
  return null;
}

async function* events(response: Response, signal: AbortSignal) {
  if (!response.body) throw new SyntaxError();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  let buffer = "";
  let data: string[] = [];
  let event = "";
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        signal.throwIfAborted();
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (!line) {
          if (data.length) {
            const frame: unknown = JSON.parse(data.join("\n"));
            if (!isRecord(frame) || typeof frame.type !== "string" || (event && event !== frame.type)) throw new SyntaxError();
            yield frame;
          }
          event = "";
          data = [];
        } else if (!/^(?:[ :]|id:|retry:)/.test(line)) throw new SyntaxError();
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export type ValidateCall = (name: string, args: string) => boolean;

export async function readTurn(response: Response, signal: AbortSignal, onDelta: (text: string) => void,
  valid: ValidateCall): Promise<DispatchResult<CompletedTurn>> {
  let text = "";
  const pending = new Map<string, { name: string; callId: string; args: string; done: boolean }>();
  const failure = (shape: "response.failed" | "stream" | "incomplete", payload: unknown = null) => ({
    ok: false, error: mapPlanError({ shape, payload, streamStarted: true, cancelled: signal.aborted,
      requestId: response.headers.get("x-request-id") ?? undefined }),
  } as const);
  try {
    for await (const frame of events(response, signal)) {
      switch (frame.type) {
        case "response.failed": return failure("response.failed", frame);
        case "response.incomplete": return failure("incomplete", frame);
        case "error": case "response.error": return failure("stream", frame);
        case "response.output_text.delta":
          if (typeof frame.delta !== "string") return failure("stream");
          text += frame.delta;
          onDelta(frame.delta);
          break;
        case "response.output_item.added": {
          const item = frame.item;
          if (!isRecord(item)) return failure("stream");
          if (item.type !== "function_call") break;
          if (!planId(item.id) || !planId(item.call_id) || !planId(item.name) || pending.has(item.id)) return failure("stream");
          if (item.namespace !== undefined && item.namespace !== "outpost") return failure("stream");
          if (item.arguments !== undefined && typeof item.arguments !== "string") return failure("stream");
          pending.set(item.id, { name: item.name, callId: item.call_id, args: item.arguments ?? "", done: false });
          break;
        }
        case "response.function_call_arguments.delta": case "response.function_call_arguments.done": {
          const item = planId(frame.item_id) && pending.get(frame.item_id);
          if (!item || item.done) return failure("stream");
          if (frame.type.endsWith(".done")) {
            item.done = true;
            if (item.args && item.args !== frame.arguments || typeof frame.arguments !== "string") return failure("stream");
            item.args = frame.arguments;
          } else if (typeof frame.delta === "string") item.args += frame.delta;
          else return failure("stream");
          break;
        }
        case "response.completed": {
          const final = frame.response;
          if (!isRecord(final) || final.error || final.status !== "completed" || !Array.isArray(final.output)) return failure("stream");
          const output: OutputItem[] = [];
          const calls: CompletedTurn["calls"][number][] = [];
          const ids = new Set<string>();
          const items = new Set<string>();
          let full = "";
          for (const raw of final.output) {
            const item = outputItem(raw);
            if (!item || item.id && items.has(item.id)) return failure("stream");
            if (item.id) items.add(item.id);
            if (item.type === "message") full += item.content.map(c => c.text).join("");
            if (item.type === "function_call") {
              const buffered = item.id && pending.get(item.id);
              if (buffered && (buffered.callId !== item.call_id || buffered.name !== item.name || buffered.args && buffered.args !== item.arguments)) return failure("stream");
              if (ids.has(item.call_id) || !valid(item.name, item.arguments)) return failure("stream");
              if (item.id) pending.delete(item.id);
              ids.add(item.call_id);
              calls.push({ call_id: item.call_id, name: item.name, arguments: item.arguments });
            }
            output.push(item);
          }
          if (pending.size || (text && text !== full) || (!full && !calls.length)) return failure("stream");
          const usage = final.usage;
          const tokens = isRecord(usage) && typeof usage.input_tokens === "number" && typeof usage.output_tokens === "number"
            && Number.isSafeInteger(usage.input_tokens) && Number.isSafeInteger(usage.output_tokens) && usage.input_tokens >= 0 && usage.output_tokens >= 0
            ? { input_tokens: usage.input_tokens, output_tokens: usage.output_tokens } : undefined;
          return { ok: true, value: { terminal: "response.completed", text: full, output, calls, ...(tokens && { usage: tokens }) } };
        }
      }
    }
    return failure("incomplete");
  } catch (error) {
    if (error instanceof SyntaxError) return failure("stream");
    throw error;
  }
}
