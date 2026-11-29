// What a POST sent, read into the fields a route names. A reader is one field's reading: each is a
// coercion the handlers used to write out by hand, and none of them turns a request down for
// what a field says (a handler still checks what it needs, in its own order). Nothing here
// knows about the outpost.

import { refuse } from "./http.js";

export type Reader<T> = (v: unknown) => T;
export type Shape = Record<string, Reader<unknown>>;
export type Body<S extends Shape> = { [K in keyof S]: ReturnType<S[K]> };

// As it was sent: the handler, or the service it hands it to, checks it.
export const sent: Reader<unknown> = (v) => v;
// Text: nothing sent is "", anything else is made a string.
export const text: Reader<string> = (v) => String(v ?? "");
// Text if text was sent, otherwise nothing.
export const optionalText: Reader<string | undefined> = (v) => (typeof v === "string" ? v : undefined);
// On for anything truthy.
export const flag: Reader<boolean> = (v) => !!v;
// On for true and nothing else.
export const isTrue: Reader<boolean> = (v) => v === true;
// A list, each item made a string; nothing if no list was sent.
export const strings: Reader<string[] | undefined> = (v) => (Array.isArray(v) ? v.map(String) : undefined);

const object = (raw: unknown): Record<string, unknown> => {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw refuse(400, "The request has to be a JSON object.");
  return raw as Record<string, unknown>;
};

// The reader of a whole body from its fields' readers. A field that isn't named isn't read.
// One thing makes a reader throw: a value no string can be made of (an object whose toString
// isn't a function). That's the request's doing, so it's turned down here, by the field's name.
export function fields<S extends Shape>(shape: S): Reader<Body<S>> {
  const names = Object.keys(shape);
  return (raw) => {
    const from = object(raw);
    const out: Record<string, unknown> = {};
    for (const name of names) {
      try { out[name] = shape[name](from[name]); }
      catch { throw refuse(400, `The request's "${name}" can't be read as text.`); }
    }
    return out as Body<S>;
  };
}

// The whole body as it was sent, for a route that hands all of it to a service that checks it.
export const whole: Reader<Record<string, unknown>> = object;
