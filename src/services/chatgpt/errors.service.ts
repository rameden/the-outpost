import type { ErrorMapper, PlanFailure } from "./contracts.js";
import { isRecord } from "./policy.service.js";

export function denied(issue: PlanFailure["issue"], action: PlanFailure["action"] = "stop") {
  return { ok: false, error: { issue, action, shape: "local" } } as const;
}

// Never carry a provider message, detail, exception, body or header collection across this boundary.
export const mapPlanError: ErrorMapper = ({ payload, shape, status, requestId, streamStarted, cancelled }) => {
  const root = isRecord(payload) ? payload : {};
  const body = isRecord(root.response) ? root.response : root;
  const error = isRecord(body.error) ? body.error : body;
  const raw = error.code ?? error.type;
  const code = typeof raw === "string" && /^(?:subscription_sharing_)?(?:usage_limit_exceeded|usage_unavailable|user_unavailable|user_not_eligible|unsupported_capability|route_not_supported|policy_denied|invalid_identity|invalid_token|invalid_grant|insufficient_scope|missing_grant|rate_limit_exceeded|timeout|server_error|invalid_request_error)$/.test(raw) ? raw : undefined;
  const param = error.param ?? error.parameter ?? error.route;
  const parameter = typeof param === "string" && /^(?:(?:input|tools|model|include|instructions|reasoning|stream|store|metadata|background|service_tier|previous_response_id|conversation|temperature|max_output_tokens|tool_choice|text|route)(?:[.\[][a-z0-9_.\[\]]{1,48})?|\/(?:v1\/)?(?:models|responses|chat\/completions))$/.test(param) ? param : undefined;
  const id = requestId ?? error.request_id ?? root.request_id;
  const http = status ?? error.status ?? error.status_code;
  const safeStatus = typeof http === "number" && Number.isInteger(http) && http >= 100 && http <= 599 ? http : undefined;
  function result(issue: PlanFailure["issue"], action: PlanFailure["action"] = "pause_run"): PlanFailure {
    return { issue, action, shape: shape === "http" && !code && typeof root.detail === "string" ? "detail" : shape,
      ...(safeStatus && { status: safeStatus }), ...(code && { code }), ...(parameter && { parameter }),
      ...(typeof id === "string" && /^(?:req[_-][A-Za-z0-9_-]{1,96}|[a-f0-9-]{32,36})$/.test(id) && { requestId: id }) };
  }
  const signal = code?.replace(/^subscription_sharing_/, "");
  if (signal === "usage_limit_exceeded") return result("usage_limit", "pause_registration");
  if (cancelled) return result("cancelled");
  switch (signal) {
    case "usage_unavailable": case "user_unavailable":
      return result("unavailable", streamStarted ? "pause_run" : "retry_pre_stream");
    case "user_not_eligible": return result("ineligible", "stop");
    case "policy_denied": return result("policy", "stop");
    case "unsupported_capability": case "route_not_supported": return result("unsupported");
    case "missing_grant": case "insufficient_scope": return result("permission", "check_auth");
    case "invalid_identity": case "invalid_token": case "invalid_grant": return result("identity", "check_auth");
    case "rate_limit_exceeded": return result("throttled");
    case "timeout": return result("timeout");
  }
  if (safeStatus === 401) return result("identity", "check_auth");
  if (safeStatus === 403) return result("policy", "stop");
  if (safeStatus === 429) return result("throttled");
  if (safeStatus === 408 || safeStatus === 504 || root.name === "TimeoutError") return result("timeout");
  if (shape === "network" || shape === "incomplete") return result("interrupted");
  return result(shape === "stream" && !code ? "invalid_response" : "unknown");
};
