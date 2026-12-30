// How a linked account stands, in a word or two: what its tile on Settings → Connectors says, and the
// pill on its card, so the two agree. An account that's linked and has something to say about where its
// key is kept still works, so it stays Linked and its card says the rest.

import type { ProviderTileItem } from "../parts/parts.tsx";

// What any tile in Settings says of how its thing stands: an account, a server, a folder, a skill.
export type Standing = Pick<ProviderTileItem, "status" | "ok" | "tone">;

// broken: the service no longer takes the sign-in. problem: the link is there and its key can't be had.
export function linked(a: { connected?: boolean; broken?: string | null; problem?: string } | undefined): Standing {
  if (a?.connected) return a.broken ? { status: "Needs linking again", tone: "bad" } : { status: "Linked", ok: true };
  return a?.problem ? { status: "Needs a look", tone: "live" } : { status: "Not linked" };
}
