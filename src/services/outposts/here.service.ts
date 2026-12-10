// Where this outpost's server listens, who can reach it, and whether a request came from the
// outpost's own machine. Worked out once, as the server starts (the pure rules are in access.service.ts).

import type http from "node:http";
import { hostname, networkInterfaces } from "node:os";
import { OUTPOST } from "../../config/outpost.js";
import { w as word } from "../crew/words.service.js";
import { accessFrom, addressOf, hostAllowed, isLocal, ownAddress, relayed } from "./access.service.js";

// CAMP_PORT wins; else the port this outpost was given (camp/outpost.json); else 4747.
export const PORT = Number(process.env.CAMP_PORT ?? OUTPOST.port);

// Who can reach it: this machine only, or (CAMP_LAN=1) your other machines at home too. See access.service.ts.
export const ACCESS = accessFrom(process.env, hostname(), networkInterfaces());
export const linkAt = (origin: string, code: string) => `${origin}#k=${code}`;
export const HERE = `http://localhost:${PORT}/`;
// The address to use from another machine (LAN mode): the first name this machine goes by.
export const fromElsewhere = () => (ACCESS.names.length ? addressOf(ACCESS.names[0], PORT) : null);

// Where a sign-in elsewhere (Google's, an MCP server's) sends the browser back: `path` on this
// outpost's own port, on the name the page is open at (so the browser keeps the page's key), or
// 127.0.0.1. Only ever this machine.
export function redirectFor(origin: unknown, path: string, port: number = PORT): string {
  try {
    const u = new URL(String(origin ?? ""));
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1") && Number(u.port) === port) return `${u.origin}${path}`;
  } catch { /* not an address: the default below */ }
  return `http://127.0.0.1:${port}${path}`;
}

export function hostOk(req: http.IncomingMessage) {
  return hostAllowed(req.headers.host, PORT, ACCESS);
}
// Did this request come from the camp's own machine? Asked of the connection: from 127.0.0.1, or
// (opened by its LAN name) from one of the machine's own addresses, as they are now. A proxy's
// headers (a Cloudflare Tunnel's, say) can only say no, since the tunnel itself connects from here.
export const fromHere = (req: http.IncomingMessage) => {
  const from = req.socket.remoteAddress;
  return (isLocal(from) || ownAddress(from, networkInterfaces())) && !relayed(req.headers);
};
// Said in the pack's words (words.service.ts), so they're made when they're needed, never at import.
export const notFromHere = () => `The terminal is a shell on the ${word("camp")}'s own machine, so it only opens in a browser on that machine. Everything else works from here.`;
// What lets the crew do more on this machine (a looser approval level or shell rule, editing the
// camp's own code, the Anthropic key) is changed on this machine only: a key that has left it,
// through a relay or the network, can't be used to widen what it reaches. From anywhere else those
// settings can still be read, and made stricter. what: the change refused; still: what can be done.
export const onlyHere = (what: string, still: string) => `${what} only on the ${word("camp")}'s own machine: open Settings in a browser there. ${still}`;
