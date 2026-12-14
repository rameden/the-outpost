// Offline only. Override just the methods under test; an unexpected request must fail the test.
import type { PlanAuthorization, PlanHttp, PlanTransport, ProviderPolicy } from "../../src/services/chatgpt/contracts.js";
import type { PlanSettings } from "../../src/shared/chatgpt-plan.js";

export const fixturePolicy: ProviderPolicy = Object.freeze({
  provider: "chatgpt_plan",
  registrationRef: "fixture-profile-1",
  model: "gpt-6.3-astra",
  allowedProviders: Object.freeze(["chatgpt_plan"] as const),
  allowPaidFallback: false,
  onUsageLimit: "pause",
});

function unexpected(): never {
  throw new Error("Unexpected ChatGPT plan call in offline fixture");
}

export const denyHttp: PlanHttp = unexpected;

export function fakeAuthorization(registrationRef = fixturePolicy.registrationRef): PlanAuthorization {
  return {
    async withBearer(ref, signal, dispatch) {
      if (ref !== registrationRef || signal.aborted) return unexpected();
      return dispatch({ source: "chatgpt_plan", registrationRef, epoch: 1, accessToken: "synthetic-plan-only", signal });
    },
    pause: unexpected,
  };
}

export function stubTransport(overrides: Partial<PlanTransport> = {}): PlanTransport {
  return { models: unexpected, respond: unexpected, ...overrides };
}

export function stubSettings(overrides: Partial<PlanSettings> = {}): PlanSettings {
  return {
    status: async () => ({ enabled: false }),
    connect: unexpected, cancel: unexpected, select: unexpected, models: unexpected, test: unexpected, signout: unexpected,
    ...overrides,
  };
}
