// Which failures are worth asking again for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("retry");
const Anthropic = (await import("@anthropic-ai/sdk")).default;
const { isPassingFailure } = await import("./retry.service.ts");

test("which failures are worth asking again for", () => {
  assert.equal(isPassingFailure(new Anthropic.APIConnectionError({ message: "terminated" })), true);
  assert.equal(isPassingFailure(new Anthropic.APIUserAbortError()), false, "Stop is not a failure to retry");
  assert.equal(isPassingFailure(Anthropic.APIError.generate(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "Overloaded", new Headers())), true);
  assert.equal(isPassingFailure(Anthropic.APIError.generate(undefined, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "Overloaded", new Headers())), true, "an overload reported part-way through a stream has no status");
  assert.equal(isPassingFailure(Anthropic.APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: "bad" } }, "bad", new Headers())), false);
  assert.equal(isPassingFailure(Anthropic.APIError.generate(401, { type: "error", error: { type: "authentication_error", message: "no" } }, "no", new Headers())), false);
  assert.equal(isPassingFailure(new Error("something else")), false);
  // A connection cut part-way through a stream comes up from the network layer, wrapped.
  assert.equal(isPassingFailure(new Anthropic.AnthropicError("terminated", { cause: new TypeError("terminated") } as any)), true);
  assert.equal(isPassingFailure(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })), true);
});
