import { legacyOnly } from "../services/chatgpt/scope.service.js";
// The Anthropic API client the camp's own calls share.

import Anthropic from "@anthropic-ai/sdk";
import { anthropicKey } from "./providers.provider.js";

// Created on first use: on the Claude Code runtime there may be no API key at all.
let apiClient: Anthropic | null = null;
export const anthropicClient = () => {
  legacyOnly();
  const apiKey = anthropicKey();
  if (!apiClient || apiClient.apiKey !== apiKey) apiClient = new Anthropic({ apiKey });
  return apiClient;
};
