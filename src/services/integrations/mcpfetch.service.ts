// The fetch a remote MCP server's transport is given (mcp.service.ts), so the camp's own process
// is never sent somewhere the server's entry in camp/mcp.json didn't name:
//   - A private or LAN address (this machine, 10.…, 192.168.…, a cloud machine's metadata address)
//     is refused, unless the configured address is itself one: a server on your own network is
//     yours to name, but a server out on the internet doesn't get to point the camp inwards. A name
//     is looked up first and refused if any address it has is private, and the request then goes
//     to the addresses that were checked and to no other (the name isn't asked about a second
//     time, so it can't answer differently between the check and the request).
//   - A redirect to another origin is never followed: the headers a server is given (its API key)
//     are for that server alone. One within the origin is followed, each hop checked the same way.
//
// It is node:http(s) underneath rather than the global fetch, because the global fetch can't be
// told which addresses to connect to.

import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList } from "node:net";
import { Readable } from "node:stream";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ipOf, resolver, type Lookup } from "../browser/address.service.js";

// Addresses that aren't out on the internet: this machine, private networks, link-local (where a
// cloud machine serves its credentials), carrier NAT (Tailscale's range too), and the ranges kept
// for tests, multicast and the future.
const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
PRIVATE.addAddress("168.63.129.16", "ipv4"); // (Azure's metadata address, which sits in public space)
// (The local-use NAT64 range, 64:ff9b:1::/48, is a network's own: where it puts the IPv4 address
// inside varies, so all of it counts as private.)
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b:1::", 48]] as const) PRIVATE.addSubnet(net, bits, "ipv6");
// The well-known NAT64 range, 64:ff9b::/96, carries an IPv4 address in its last 32 bits: 64:ff9b::a9fe:a9fe
// is 169.254.169.254 reached the long way round. It's judged by that address, so a network that
// reaches the IPv4 internet this way (DNS64) still reaches public servers.
const NAT64 = /^64:ff9b:0:0:0:0:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

// ip: an address as ipOf writes it.
export const isPrivateAddress = (ip: string): boolean => {
  const nat = ip.match(NAT64);
  if (nat) {
    const [hi, lo] = [parseInt(nat[1], 16), parseInt(nat[2], 16)];
    return isPrivateAddress([hi >> 8, hi & 255, lo >> 8, lo & 255].join("."));
  }
  return PRIVATE.check(ip, ip.includes(":") ? "ipv6" : "ipv4");
};

const bare = (hostname: string) => hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
// This machine, by name or address. (Plain http is allowed to these and nowhere else.)
export function isLoopbackHost(hostname: string): boolean {
  const host = bare(hostname), ip = ipOf(host);
  if (!ip) return host === "localhost" || host.endsWith(".localhost");
  return /^127\./.test(ip) || ip === "0:0:0:0:0:0:0:1";
}
// A host that is plainly on your own network as it's written: a private address, or a name only a
// local network answers for (one word, or under .local, .lan, .internal, .home.arpa).
const LOCAL_NAME = /^[^.]+$|\.(local|lan|internal|home\.arpa)$/;
export function isPrivateHost(hostname: string): boolean {
  const host = bare(hostname), ip = ipOf(host);
  return ip ? isPrivateAddress(ip) : isLoopbackHost(host) || LOCAL_NAME.test(host);
}

// A remote server's address, checked: https, or http to this machine only, and no sign-in written
// into it (that goes in "headers", where it's kept out of the camp's records).
export function remoteAddress(url: unknown): { url: URL } | { problem: string } {
  let u: URL;
  try { u = new URL(String(url)); } catch { return { problem: `its "url" isn't an address` }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { problem: `its "url" has to start with https://` };
  if (u.username || u.password) return { problem: `its "url" has a sign-in written into it. Put that in "headers" instead` };
  if (u.protocol === "http:" && !isLoopbackHost(u.hostname)) return { problem: `its "url" has to be https (plain http is only for a server on this machine)` };
  return { url: u };
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NO_BODY = new Set([204, 205, 304]);
const HOPS = 5;

// The addresses a request to this host goes to, every one of them allowed.
async function addressesFor(hostname: string, inward: boolean, lookup: Lookup): Promise<string[]> {
  const host = bare(hostname), ip = ipOf(host);
  const refused = (led?: string) => new Error(`Not sent: ${host}${led ? ` leads to ${led}, which` : ""} is a private address, and this server's own address isn't one.`);
  if (ip) {
    if (!inward && isPrivateAddress(ip)) throw refused();
    return [ip];
  }
  if (!inward && isLoopbackHost(host)) throw refused();
  let found: string[];
  try { found = await lookup(host); } catch (e: any) { throw new Error(`Not sent: ${host} couldn't be looked up (${e?.message ?? e}).`); }
  const to = found.map((a) => ipOf(a)).filter((a): a is string => !!a);
  if (!to.length) throw new Error(`Not sent: there's no address for ${host}.`);
  const led = inward ? undefined : to.find(isPrivateAddress);
  if (led) throw refused(led);
  return to;
}

function bodyOf(body: unknown, headers: Headers): string | Uint8Array | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === "string" || body instanceof Uint8Array) return body;
  if (body instanceof URLSearchParams) {
    if (!headers.has("content-type")) headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
    return body.toString();
  }
  throw new Error("Not sent: a request body of this kind isn't supported here.");
}

// One request, to the checked addresses and nowhere else. Redirects come back as they are.
function once(url: URL, init: RequestInit | undefined, addresses: string[]): Promise<Response> {
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? "GET").toUpperCase();
  const body = bodyOf(init?.body, headers);
  const all = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  // (Asked only when the host is a name; node may want one address or all of them.)
  const pinned = (_host: string, options: { all?: boolean }, done: (...a: any[]) => void) =>
    options?.all ? done(null, all) : done(null, all[0].address, all[0].family);
  return new Promise<Response>((ok, no) => {
    const answered = (res: IncomingMessage) => {
      try {
        const got = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) for (const v of value) got.append(name, v);
          else if (value !== undefined) got.set(name, value);
        }
        const status = res.statusCode ?? 502;
        const empty = method === "HEAD" || NO_BODY.has(status);
        if (empty) res.resume();
        ok(new Response(empty ? null : (Readable.toWeb(res) as unknown as BodyInit), { status, statusText: res.statusMessage, headers: got }));
      } catch (e) { res.destroy(); no(e); }
    };
    try {
      const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
        method, headers: Object.fromEntries(headers), lookup: pinned as any, ...(init?.signal ? { signal: init.signal } : {}),
      }, answered);
      req.on("error", no);
      req.end(body);
    } catch (e) { no(e); }
  });
}

// The fetch for the server at `home` (its "url" in camp/mcp.json). lookup: for tests.
export function guardedFetch(home: URL, lookup: Lookup = (host) => resolver.lookup(host)): FetchLike {
  const inward = isPrivateHost(home.hostname);
  return async (input, init) => {
    let url = new URL(String(input));
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`Not sent: ${url.protocol} isn't an address a connector is reached at.`);
    for (let hop = 0; ; hop++) {
      const res = await once(url, init, await addressesFor(url.hostname, inward, lookup));
      const to = REDIRECTS.has(res.status) ? res.headers.get("location") : null;
      if (!to) return res;
      let next: URL;
      try { next = new URL(to, url); } catch { return res; }
      if (next.origin !== url.origin) {
        void res.body?.cancel().catch(() => { /* already closed */ });
        throw new Error(`Not followed: ${url.host} sent the request on to another site (${next.host}). A connector's requests, and the headers it's given, stay with the address in camp/mcp.json.`);
      }
      // Within the origin: the caller's to follow if it asked to see redirects, else followed here
      // when the method is kept (301, 302 and 303 would turn a message into a GET).
      const method = (init?.method ?? "GET").toUpperCase();
      const keeps = res.status === 307 || res.status === 308 || method === "GET" || method === "HEAD";
      if (init?.redirect === "manual" || !keeps || hop >= HOPS) return res;
      if (init?.redirect === "error") throw new Error(`Not followed: ${url.host} answered with a redirect.`);
      void res.body?.cancel().catch(() => { /* already closed */ });
      url = next;
    }
  };
}
