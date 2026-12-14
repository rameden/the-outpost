import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import type { PlanStatus } from "../shared/chatgpt-plan.js";
import type { PlanTransport, PlanTurn, ProviderPolicy, RegistrationStore } from "../services/chatgpt/contracts.js";
import { denied } from "../services/chatgpt/errors.service.js";
import { createDiscovery, parseModels, PlanCatalog } from "../services/chatgpt/models.service.js";
import { allowPlanDispatch, isRecord, planEnabled, planId, planProvider, restorePolicy } from "../services/chatgpt/policy.service.js";
import { authorizedRequest, outputItem, readTurn, type TransportOptions, type ValidateCall } from "../services/chatgpt/transport.service.js";

interface Options extends TransportOptions {
  evidence?: { read(ref: string, epoch: number, listing: string): string[]; clear(ref: string): void };
  registrations: Pick<RegistrationStore, "session">;
  accountStatus: () => Promise<PlanStatus>;
  eligible: () => boolean;
  // The run supervisor owns budgets, workspace permissions, approval and journaling.
  preflight: (turn: PlanTurn) => boolean;
  onPartial: (turn: PlanTurn, text: string) => void;
}

function prepare(turn: PlanTurn, policy: ProviderPolicy) {
  if (!Array.isArray(turn.input) || !turn.input.length || typeof turn.instructions !== "string" || !Array.isArray(turn.tools)) return null;
  const input = [];
  const calls = new Set<string>();
  const needed = new Set<string>();
  for (const entry of turn.input) {
    if (entry.kind === "message" && (entry.role === "user" || entry.role === "assistant") && typeof entry.content === "string") {
      if (needed.size) return null;
      input.push({ role: entry.role, content: entry.content });
    } else if (entry.kind === "output") {
      const item = outputItem(entry.item);
      if (!item) return null;
      if (item.type === "function_call") {
        if (calls.has(item.call_id)) return null;
        calls.add(item.call_id);
        needed.add(item.call_id);
      }
      input.push(item);
    } else if (entry.kind === "function_call_output" && needed.delete(entry.call_id) && typeof entry.output === "string") {
      input.push({ type: "function_call_output", call_id: entry.call_id, output: entry.output });
    } else return null;
  }
  if (needed.size) return null;
  const schemas = new AjvJsonSchemaValidator();
  const validators = new Map<string, (args: unknown) => boolean>();
  const tools = [];
  for (const tool of turn.tools) {
    const { name, description, parameters } = tool;
    if (tool.namespace !== "outpost" || "type" in tool || typeof name !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(name)
        || validators.has(name) || typeof description !== "string" || !isRecord(parameters) || parameters.type !== "object") return null;
    const check = schemas.getValidator(parameters);
    validators.set(name, args => check(args).valid);
    tools.push({ type: "function", name, description, parameters, strict: false });
  }
  const valid: ValidateCall = (name, args) => {
    const parsed: unknown = JSON.parse(args);
    return isRecord(parsed) && validators.get(name)?.(parsed) === true;
  };
  const body = JSON.stringify({ model: policy.model, input, instructions: turn.instructions, store: false, stream: true,
    include: ["reasoning.encrypted_content"], ...(tools.length && { tools: [{ type: "namespace", name: "outpost", tools }] }) });
  return { body, valid };
}

// No legacy provider imports, model parsing or default account. One instance per local owner.
export function createChatGPTPlan(options: Options) {
  const enabled = () => planEnabled() && options.eligible();
  const catalog = new PlanCatalog(options.registrations, enabled, options.evidence);
  const status = async () => enabled() ? catalog.status(await options.accountStatus()) : { enabled: false } as const;

  function post(policy: ProviderPolicy, epoch: number, body: string, valid: ValidateCall, turn?: PlanTurn) {
    const test = !turn;
    const { registrationRef, model } = policy;
    let provisional = "";
    return authorizedRequest(options, registrationRef, epoch, turn?.signal ?? new AbortController().signal,
      { method: "POST", path: "/v1/responses", body },
      bearer => enabled() && allowPlanDispatch(policy, { provider: planProvider, registrationRef: bearer.registrationRef,
        credential: "oauth", source: bearer.source, epoch: bearer.epoch, sessionEpoch: epoch, model })
        && catalog.permits(policy, epoch, test) && (!turn || options.preflight(turn)),
      (response, signal) => readTurn(response, signal, delta => {
        provisional += delta;
        turn?.onDelta(delta);
      }, valid), test).then(result => {
        if (!result.ok && turn && provisional) options.onPartial(turn, provisional);
        return result;
      });
  }

  const transport: PlanTransport = {
    async models(ref, signal) {
      if (!enabled()) return denied("disabled");
      if (!planId(ref)) return denied("policy");
      return catalog.refresh(ref, epoch => authorizedRequest(options, ref, epoch, signal,
        { method: "GET", path: "/v1/models" }, enabled, async response => parseModels(ref, await response.json().catch(() => null))));
    },
    async respond(turn) {
      if (!enabled()) return denied("disabled");
      const policy = restorePolicy(turn.policy);
      if (!policy) return denied("policy");
      const epoch = await catalog.epoch(policy.registrationRef);
      if (epoch === null) return denied("identity", "check_auth");
      if (!catalog.permits(policy, epoch, false)) return denied("policy");
      let request;
      try { request = prepare(turn, policy); } catch { return denied("unsupported", "pause_run"); }
      if (!request) return denied("unsupported", "pause_run");
      return post(policy, epoch, request.body, request.valid, turn);
    },
  };
  const discovery = createDiscovery(catalog, transport, options.accountStatus, (policy, epoch) => post(policy, epoch,
    JSON.stringify({ model: policy.model, input: [{ role: "user", content: "Reply with exactly OUTPOST_OK" }], store: false, stream: true }), () => false));
  return { id: planProvider, transport, discovery, status, invalidate: (ref: string) => catalog.invalidate(ref) } as const;
}
