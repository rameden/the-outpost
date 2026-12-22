// The server's routes as a table: each route says its method, its path and what it asks of a
// request before its handler runs, and the listener here applies those rules in one fixed order.
// The route files (<group>.routes.ts) hold the handlers; table.ts puts them in one list.

import type http from "node:http";
import { createHash } from "node:crypto";
import { logError } from "../stores/errlog.store.js";
import { fromHere, hostOk, notFromHere } from "../services/outposts/here.service.js";
import { PROOF_HEADER, checkProof, isKey } from "../services/outposts/key.service.js";
import { readJson, refuse, Refusal, send } from "../utils/http.js";
import { fields, type Body, type Reader, type Shape } from "../utils/body.js";
import { createAnsweredOnce, keyOf } from "../utils/once.js";

export type Method = "GET" | "POST" | "ANY";
// exact: the address is the path. prefix: it starts with it. segment: its first part is the
// path's (the page's own addresses, /c and /c/<id>…), and it holds no "..".
export type Match = "exact" | "prefix" | "segment";

export interface Ctx<B = undefined> {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  // What a POST sent, read into the fields its route names (utils/body.ts) before the handler
  // runs. Nothing for a route that names none: a GET, a public route, a raw one.
  body: B;
  // Asked with a proof of the key rather than the key (byProof): what its answer is sealed under.
  sealKey?: Buffer;
}
export type Handler<B = undefined> = (ctx: Ctx<B>) => unknown;
// What to answer when a handler throws something that isn't a refusal: a status, or a rule that picks one.
export type Fails = number | ((err: unknown) => number);

export interface Flags {
  match?: Match; // exact when not said
  public?: boolean; // answered before the key is asked for
  keyInAddress?: boolean; // a GET a browser fetches by itself, which may carry the key as ?t=
  localOnly?: boolean; // refused (403) unless the request came from the outpost's own machine
  bodyLimit?: number; // a POST that takes more than the usual body (an upload): how much
  raw?: boolean; // a POST whose handler reads the request itself: no body is read for it
  // What the handler throws is the request's doing, not a fault of the camp's: it's answered with
  // this status and the error's message, and not put on file. Without it, it's a 500 on file.
  // (Only what the handler throws: the reading of the body before it is the same on every route.)
  fails?: Fails;
  // Let in by a one-time link someone was sent, not by the key: the one way in for a request from
  // a person who has no key. The rule is given the request before anything of it is read, and
  // either refuses it or answers what it let in (the link, used up), which the handler gets as
  // its body. Null says the way in is shut for now (no link is waiting): the request is then
  // answered exactly as one with no key is anywhere else, so there's nothing there to find. Only an exact POST that reads its own body, within a limit it names, may have one,
  // and it can be nothing else at once: not public, not for this machine only.
  byLink?: (req: http.IncomingMessage) => unknown;
  // A tool on this machine may ask it with a proof that it holds the key (x-camp-proof,
  // utils/keyedask.ts) instead of the key, so the key never goes to whatever has the port: the
  // handler then seals its answer (ctx.sealKey). Only an exact POST behind the key that reads no
  // body, as the proof is made over none, and nothing else besides.
  byProof?: boolean;
  // The route tells a repeat of a request by its key itself (x-idempotency-key), as /api/send and
  // /api/steer do between them: the listener's own answer-once is left out for it.
  ownKey?: boolean;
}
export interface Route extends Flags {
  method: Method;
  path: string;
  // A route with no handler is a guard: it answers nothing itself, and its localOnly holds for
  // every method and address it covers that no other route names.
  handler?: Handler<any>;
  // How a POST's body is read for the handler. A body that isn't a JSON object is refused (400)
  // first, and so is a field no text can be made of.
  body?: Reader<unknown>;
}

// What the key's gate answers a request that has no key, or a wrong one.
const NO_KEY = { error: "Missing or wrong camp token" };

export const get = (path: string, handler: Handler, flags: Flags = {}): Route => ({ method: "GET", path, handler, ...flags });
// A POST that reads nothing of its body; one that names its body's fields; one given a reader for all of it.
export function post(path: string, handler: Handler<any>, flags?: Flags): Route;
export function post<S extends Shape>(path: string, body: S, handler: Handler<Body<S>>, flags?: Flags): Route;
export function post<B>(path: string, body: Reader<B>, handler: Handler<B>, flags?: Flags): Route;
export function post(path: string, a: Handler | Shape | Reader<unknown>, b?: Handler<any> | Flags, c: Flags = {}): Route {
  if (typeof b !== "function") return { method: "POST", path, handler: a as Handler, ...b };
  return { method: "POST", path, handler: b, body: typeof a === "function" ? (a as Reader<unknown>) : fields(a), ...c };
}
// What a wider route answers for the addresses under it that no route names.
export const notFound: Handler = () => { throw refuse(404, "Not found"); };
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
    if (r.body && (r.method !== "POST" || r.raw || r.public)) throw new Error(`routes: ${r.method} ${r.path} names its body's fields, which only a POST behind the key that has its body read may`);
    if (r.byLink && (r.method !== "POST" || !r.raw || r.bodyLimit === undefined || !r.handler || r.public || r.localOnly || r.keyInAddress || (r.match ?? "exact") !== "exact")) throw new Error(`routes: ${r.method} ${r.path} is let in by a link, which only an exact POST that reads its own body within a limit may be, and nothing else besides`);
    if (r.byProof && (r.method !== "POST" || !r.raw || !r.handler || r.public || r.localOnly || r.keyInAddress || r.byLink || r.bodyLimit !== undefined || (r.match ?? "exact") !== "exact")) throw new Error(`routes: ${r.method} ${r.path} takes a proof of the key, which only an exact POST behind the key that reads no body may, and nothing else besides`);
    if (r.method === "ANY" && (r.handler || !r.localOnly)) throw new Error(`routes: ${r.path} is for any method, which only a this-machine guard may be`);
    if ((r.match ?? "exact") !== "exact") { rest.push(r); continue; }
    const key = `${r.method} ${r.path}`;
    if (exact.has(key)) throw new Error(`routes: ${key} is answered twice`);
    exact.set(key, r);
  }
  for (const r of exact.values()) {
    if (exact.get(`ANY ${r.path}`) && !r.localOnly) throw new Error(`routes: ${r.method} ${r.path} is under a this-machine guard but doesn't say so`);
    for (const wide of rest.filter((x) => (x.method === r.method || x.method === "ANY" || r.method === "ANY") && covers(x, r.path))) {
      // (An exact route always answers before a wider one, so it may have a handler of its own.
      // What it may not do is ask something else of the request before the handler runs.)
      const same = wide.handler ? !!r.handler && !!wide.public === !!r.public && !!wide.localOnly === !!r.localOnly : !!r.localOnly;
      if (!same) throw new Error(`routes: ${r.method} ${r.path} and ${wide.method} ${wide.path}… would answer the same address differently`);
    }
  }
  return (method, pathname) =>
    exact.get(`${method} ${pathname}`) ?? exact.get(`ANY ${pathname}`) ?? rest.find((r) => (r.method === method || r.method === "ANY") && covers(r, pathname));
}

// The request listener. The order is the one the server has always kept: the Host header, what
// needs no key, what a one-time link lets in, the key, this machine only, the GETs, then the POSTs with their body read.
export function listener(routes: Route[]): http.RequestListener {
  const find = router(routes);
  const answeredOnce = createAnsweredOnce();
  return async (req, res) => {
    let route: Route | undefined;
    // The route's rule for what its handler throws: nothing until the handler is called, so what
    // goes wrong before it (a body cut off half-way) is a fault on any route.
    let rule: Fails | undefined;
    try {
      if (!hostOk(req)) return send(res, 403, { error: "Bad host" });
      // An address no URL can be made of ("//", say) is the request's own mistake: told so, and
      // not put on file as a fault of the camp's.
      let url: URL;
      try { url = new URL(req.url ?? "/", `http://${req.headers.host}`); }
      catch { return send(res, 400, { error: "Bad request" }); }
      route = find(req.method, url.pathname);
      // The key in the address (?t=) is for what a browser fetches by itself and can't put a header on:
      // the event streams and three kinds of image. Nothing else takes it there, so a key in a
      // link never changes anything.
      let authed = isKey(req.headers["x-camp-token"]) || (!!route?.keyInAddress && isKey(url.searchParams.get("t")));
      const ctx: Ctx<unknown> = { req, res, url, body: undefined };
      if (!authed && route?.byProof && req.headers[PROOF_HEADER] !== undefined) {
        const sealKey = checkProof(req.headers[PROOF_HEADER], { method: req.method ?? "", path: req.url ?? "", host: String(req.headers.host ?? "") });
        if (sealKey) { authed = true; ctx.sealKey = sealKey; }
      }
      const run = async (handler: Handler<any>) => { rule = route?.fails; await handler(ctx); };

      if (route?.public && route.handler) return await run(route.handler);
      if (route?.byLink && route.handler) {
        const letIn = route.byLink(req);
        if (letIn === null) return send(res, 401, NO_KEY);
        ctx.body = letIn;
        return await run(route.handler);
      }
      if (!authed) return send(res, 401, NO_KEY);
      if (route?.localOnly && !fromHere(req)) return send(res, 403, { error: notFromHere() });
      if (req.method === "GET" && route?.handler) return await run(route.handler);
      if (req.method !== "POST") return send(res, 404, { error: "Not found" });
      if (route?.handler && route.raw) return await run(route.handler);
      // (Read whether or not the address is one of ours, so a body that's too big or isn't JSON
      // is told so before it's told there's no such route.)
      const body = await readJson(req, route?.bodyLimit);
      if (route?.body) ctx.body = route.body(body);
      if (route?.handler) {
        // A change the page sent with a key (one id for one attempt, kept until it's answered) is
        // done once: sent again because the answer was lost, it's answered with the first answer.
        // The key counts for this address and this body only.
        const key = route.ownKey ? undefined : keyOf(req.headers["x-idempotency-key"]);
        if (!key) return await run(route.handler);
        const handler = route.handler;
        rule = route.fails; // (a repeat that waits on the first is answered what the first threw, by the same rule)
        const what = createHash("sha256").update(JSON.stringify(body) ?? "").digest("base64url");
        return await answeredOnce(`${url.pathname}${url.search}\u0000${key}\u0000${what}`, res, () => run(handler));
      }
      return send(res, 404, { error: "Not found" });
    } catch (err: any) {
      // A refusal says what to answer. Anything else a handler threw is answered by its route's
      // rule, if it has one; otherwise it's a fault of the camp's, not of the request: put on
      // file, named by its route (the path only: a query can carry the key). A status some other
      // error happens to carry is never passed on: it's what somebody else answered the camp (a
      // provider's 401, say), and the page would take a 401 from here as its own key refused.
      const ruled = err instanceof Refusal || rule !== undefined;
      const status = err instanceof Refusal ? err.status
        : typeof rule === "number" ? rule
        : rule ? rule(err)
        : 500;
      if (status >= 500 && !ruled) logError(`route:${String(req.url ?? "").split(/[?#]/)[0].slice(0, 60)}`, err, { method: req.method });
      if (res.headersSent) return void res.end(); // it failed part-way through an answer: nothing more to say
      return send(res, status, { error: err?.message ?? String(err) });
    }
  };
}
