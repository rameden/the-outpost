import test from "node:test";
import assert from "node:assert/strict";
import { mapPlanError } from "./errors.service.js";

const base = { streamStarted: false, cancelled: false, shape: "http", payload: null } as const;

test("HTTP and streamed structured signals agree except for replay safety", () => {
  for (const [signal, issue, action] of [
    ["usage_limit_exceeded", "usage_limit", "pause_registration"],
    ["usage_unavailable", "unavailable", "retry_pre_stream"],
    ["user_unavailable", "unavailable", "retry_pre_stream"],
    ["user_not_eligible", "ineligible", "stop"],
    ["unsupported_capability", "unsupported", "pause_run"],
    ["route_not_supported", "unsupported", "pause_run"],
    ["policy_denied", "policy", "stop"],
  ]) {
    const code = `subscription_sharing_${signal}`;
    const error = { code, message: "private", param: "tools[0].type" };
    const expected = { issue, action, code, parameter: error.param };
    assert.deepEqual(mapPlanError({ ...base, payload: { error } }), { ...expected, shape: "http" });
    assert.deepEqual(mapPlanError({ ...base, streamStarted: true, shape: "response.failed", payload: { response: { error } } }),
      { ...expected, shape: "response.failed", action: action === "retry_pre_stream" ? "pause_run" : action });
  }
});

test("free text and arbitrary diagnostic fields cannot drive recovery or leak into errors", () => {
  assert.deepEqual(mapPlanError({ ...base, status: 429, requestId: "Bearer private", payload: {
    detail: "subscription_sharing_usage_limit_exceeded", error: { code: "sk-secret", param: "synthetic-plan-only", message: "private" },
  } }), { shape: "detail", issue: "throttled", status: 429, action: "pause_run" });
  assert.equal(mapPlanError({ ...base, payload: { code: "subscription_sharing_route_not_supported", route: "/v1/responses" } }).parameter, "/v1/responses");
  assert.equal(mapPlanError({ ...base, status: 401 }).issue, "identity");
  assert.equal(mapPlanError({ ...base, status: 403, payload: { error: { code: "insufficient_scope" } } }).issue, "permission");
  assert.equal(mapPlanError({ ...base, shape: "network", payload: new DOMException("private", "TimeoutError") }).issue, "timeout");
  assert.equal(mapPlanError({ ...base, shape: "network", cancelled: true }).issue, "cancelled");
  assert.equal(mapPlanError({ ...base, shape: "network" }).issue, "interrupted");
});
