// What the crew member a message goes to can be sent from their MCP servers: resources for the
// attach menu, and prompts, which join the one registry of /commands (src/shared/commands.ts) so
// the / menu and the palette list them. Asked of the server (GET /api/mcp/context) when the
// crew member changes, and again when the attach menu or the / menu opens. For the project the
// message is for: a confidential one leaves the remote servers out.

import { useSyncExternalStore } from "react";
import { joinCommands, promptCommand } from "../../../src/shared/commands.ts";
import { api } from "../services/api.service.ts";
import type { ContextPrompt, ContextResource } from "../types/camp.ts";

export type ConnectorContext = { agent: string | null; project?: string; resources: ContextResource[]; prompts: ContextPrompt[] };
const NONE: ConnectorContext = { agent: null, resources: [], prompts: [] };
let state: ConnectorContext = NONE;
let asking = 0;
const heard = new Set<() => void>();
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };
export const useConnectorContext = () => useSyncExternalStore(subscribe, () => state);
export const connectorContextNow = () => state;

function set(next: ConnectorContext) {
  state = next;
  joinCommands("connectors", next.prompts.map(promptCommand));
  for (const fn of heard) fn();
}

// Ask again for this crew member's, in this project. A later ask wins over one still on its way; a
// failed ask leaves nothing listed (no connector of theirs is reachable, as far as the page can tell).
export async function loadConnectorContext(agent: string, project?: string): Promise<ConnectorContext> {
  const mine = ++asking;
  if (state.agent !== agent || state.project !== project) set({ ...NONE, agent, project });
  try {
    const r = await api<{ resources: ContextResource[]; prompts: ContextPrompt[] }>(`/api/mcp/context?agent=${encodeURIComponent(agent)}${project ? `&project=${encodeURIComponent(project)}` : ""}`);
    if (mine === asking) set({ agent, project, resources: r.resources ?? [], prompts: r.prompts ?? [] });
  } catch {
    if (mine === asking) set({ ...NONE, agent, project });
  }
  return state;
}

// For tests: back to nothing.
export const resetConnectorContext = () => { asking++; set(NONE); };
