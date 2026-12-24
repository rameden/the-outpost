// Loaded ahead of a server a test starts, for what it does by the clock: the time of day begins at
// FAST_CLOCK_FROM and goes by 60 times as fast, and what's looked at every minute is looked at every
// second to match. Every other timer is left alone.
const FASTER = 60, MINUTE = 60_000;
const RealDate = Date, began = performance.now(), from = Number(process.env.FAST_CLOCK_FROM);
const now = () => Math.floor(from + (performance.now() - began) * FASTER);
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, made) => Reflect.construct(target, args.length ? args : [now()], made),
  apply: () => new RealDate(now()).toString(),
  get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
});
const realInterval = globalThis.setInterval;
globalThis.setInterval = ((fn: () => void, ms?: number, ...args: []) => realInterval(fn, ms === MINUTE ? MINUTE / FASTER : ms, ...args)) as typeof setInterval;

export {};
