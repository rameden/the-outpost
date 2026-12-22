import { legacyOnly } from "../services/chatgpt/scope.service.js";
// The Anthropic API client the camp's own calls share.

import Anthropic from "@anthropic-ai/sdk";
import { answered, anthropicKey, anthropicKeyState, keyRefused, ProviderError, saysBadKey } from "./providers.provider.js";

// Created on first use: on the Claude Code runtime there may be no API key at all.
let apiClient: Anthropic | null = null;
export const anthropicClient = () => {
  legacyOnly();
  const apiKey = anthropicKey();
  if (!apiClient || apiClient.apiKey !== apiKey) apiClient = new Anthropic({ apiKey });
  return apiClient;
};

// What only you can put right, in words that say what it is: the key is missing or refused, the
// account has nothing left to spend, or this isn't something it may use. The API's own error is a
// status and a line of JSON. Null: some other failure, left as it is.
export function refusedByAnthropic(err: any): ProviderError | null {
  if (err instanceof ProviderError) return null;
  if (/could not resolve authentication method/i.test(String(err?.message ?? ""))) return new ProviderError("Anthropic isn't connected. Add its key under Settings → Models.", { account: true });
  const status = err?.status, said = String(err?.error?.error?.message ?? "").trim();
  if (status === 403 && !saysBadKey(said)) return new ProviderError(answered("Anthropic", status, said, !said), { status }); // the key's a good one, without permission for this
  if (status === 401 || status === 403) return new ProviderError(keyRefused("Anthropic", said, { from: anthropicKeyState().from ?? "camp", variable: "ANTHROPIC_API_KEY", savedWins: true }), { status, account: true });
  if (status === 402 || (status === 400 && /credit balance/i.test(said))) return new ProviderError(`Anthropic says your account has no credit left${said ? `: ${said}` : "."} Add credit in the Claude Console, then try again.`, { status, account: true });
  if (status === 400 && /API usage limits/i.test(said)) return new ProviderError(`Anthropic says your account has reached its spending limit: ${said}`, { status, account: true });
  return null;
}
