// The server's routes as a table: each route says its method, its path and what it asks of a
// request before its handler runs, and the listener here applies those rules in one fixed order.
// The route files (<group>.routes.ts) hold the handlers; table.ts puts them in one list.

import type http from "node:http";
import { logError } from "../stores/errlog.store.js";
import { fromHere, hostOk, notFromHere } from "../services/outposts/here.service.js";
import { isKey } from "../services/outposts/key.service.js";
import { readJson, send } from "../utils/http.js";

export type Method = "GET" | "POST" | "ANY";
// exact: the address is the path. prefix: it starts with it. segment: its first part is the
// path's (the page's own addresses, /c and /c/<id>…), and it holds no "..".
export type Match = "exact" | "prefix" | "segment";

export interface Ctx {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  // What a POST sent, read as JSON before the handler runs. Nothing for a GET, a public route or a raw one.
  body: any;
}
export type Handler = (ctx: Ctx) => unknown;

export interface Flags {
  match?: Match; // exact when not said
  public?: boolean; // answered before the key is asked for
  keyInAddress?: boolean; // a GET a browser fetches by itself, which may carry the key as ?t=
  localOnly?: boolean; // refused (403) unless the request came from the outpost's own machine
  bodyLimit?: number; // a POST that takes more than the usual body (an upload): how much
  raw?: boolean; // a POST whose handler reads the request itself: no body is read for it
}
export interface Route extends Flags {
  method: Method;
  path: string;
  // A route with no handler is a guard: it answers nothing itself, and its localOnly holds for
  // every method and address it covers that no other route names.
  handler?: Handler;
}

export const get = (path: string, handler: Handler, flags: Flags = {}): Route => ({ method: "GET", path, handler, ...flags });
export const post = (path: string, handler: Handler, flags: Flags = {}): Route => ({ method: "POST", path, handler, ...flags });
export const guard = (path: string, flags: Flags = {}): Route => ({ method: "ANY", path, localOnly: true, ...flags });

const covers = (r: Route, pathname: string) =>
  r.match === "prefix" ? pathname.startsWith(r.path) : pathname.split("/")[1] === r.path.slice(1) && !pathname.includes("..");

export type Find = (method: string | undefined, pathname: string) => Route | undefined;

// Exact paths are looked up; the few prefix and segment routes are tried in the order given. A
// table that names a route twice, or that would answer differently by the order of its lines,
// is refused as the server starts.
export function router(routes: Route[]): Find {
  const exact = new Map<string, Route>();
  const rest: Route[] = [];
  for (const r of routes) {
    if (r.keyInAddress && (r.method !== "GET" || (r.match ?? "exact") !== "exact" || r.public)) throw new Error(`routes: ${r.method} ${r.path} takes the key in the address, which only an exact GET behind the key may`);
    if ((r.bodyLimit !== undefined || r.raw) && r.method !== "POST") throw new Error(`routes: ${r.method} ${r.path} says how its body is read, which only a POST may`);
    if (r.method === "ANY" && (r.handler || !r.localOnly)) throw new Error(`routes: ${r.path} is for any method, which only a this-machine guard may be`);
    if ((r.match ?? "exact") !== "exact") { rest.push(r); continue; }
    const key = `${r.method} ${r.path}`;
    if (exact.has(key)) throw new Error(`routes: ${key} is answered twice`);
    exact.set(key, r);
  }
  for (const r of exact.values()) {
    if (exact.get(`ANY ${r.path}`) && !r.localOnly) throw new Error(`routes: ${r.method} ${r.path} is under a this-machine guard but doesn't say so`);
    for (const wide of rest.filter((x) => (x.method === r.method || x.method === "ANY" || r.method === "ANY") && covers(x, r.path))) {
      const same = wide.handler ? wide.handler === r.handler && !!wide.public === !!r.public : !!r.localOnly;
      if (!same) throw new Error(`routes: ${r.method} ${r.path} and ${wide.method} ${wide.path}… would answer the same address differently`);
    }
  }
  return (method, pathname) =>
    exact.get(`${method} ${pathname}`) ?? exact.get(`ANY ${pathname}`) ?? rest.find((r) => (r.method === method || r.method === "ANY") && covers(r, pathname));
}

// The request listener. The order is the one the server has always kept: the Host header, what
// needs no key, the key, this machine only, the GETs, then the POSTs with their body read.
export function listener(routes: Route[]): http.RequestListener {
  const find = router(routes);
  return async (req, res) => {
    try {
      if (!hostOk(req)) return send(res, 403, { error: "Bad host" });
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      const route = find(req.method, url.pathname);
      // The key in the address (?t=) is for what a browser fetches by itself and can't put a header on:
      // the two event streams and three kinds of image. Nothing else takes it there, so a key in a
      // link never changes anything.
      const authed = isKey(req.headers["x-camp-token"]) || (!!route?.keyInAddress && isKey(url.searchParams.get("t")));
      const ctx: Ctx = { req, res, url, body: undefined };

      if (route?.public && route.handler) return void await route.handler(ctx);
      if (!authed) return send(res, 401, { error: "Missing or wrong camp token" });
      if (route?.localOnly && !fromHere(req)) return send(res, 403, { error: notFromHere() });
      if (req.method === "GET" && route?.handler) return void await route.handler(ctx);
      if (req.method !== "POST") return send(res, 404, { error: "Not found" });
      if (route?.handler && route.raw) return void await route.handler(ctx);
      // (Read whether or not the address is one of ours, so a body that's too big or isn't JSON
      // is told so before it's told there's no such route.)
      ctx.body = await readJson(req, route?.bodyLimit);
      if (route?.handler) return void await route.handler(ctx);
      return send(res, 404, { error: "Not found" });
    } catch (err: any) {
      // A handler that threw without saying what to answer is a fault of the camp's, not of the
      // request: put on file, named by its route (the path only: a query can carry the key).
      const status = Number.isInteger(err?.status) ? err.status : 500;
      if (status >= 500) logError(`route:${String(req.url ?? "").split(/[?#]/)[0].slice(0, 60)}`, err, { method: req.method });
      if (res.headersSent) return void res.end(); // it failed part-way through an answer: nothing more to say
      return send(res, status, { error: err?.message ?? String(err) });
    }
  };
}
