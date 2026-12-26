// Signing in: the link's one-time code is traded for the camp's key, which is kept in this
// browser and never left in the address.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

type Call = { path: string; method: string; body: any; key: string | null };
let calls: Call[] = [];
let answer: (c: Call) => Response;
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

// A fresh copy of the module each time: it reads the kept key as it loads.
const load = async () => { vi.resetModules(); return import("./api.service.ts"); };

beforeEach(() => {
  calls = [];
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  answer = (c) => (c.path === "/api/login" ? json({ token: "the-key" }) : json({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const c: Call = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, key: (init?.headers as Record<string, string> | undefined)?.["x-camp-token"] ?? null };
    calls.push(c);
    return answer(c);
  }));
});
afterEach(() => vi.unstubAllGlobals());

test("the code in the link is traded for the key, once, and neither stays in the address", async () => {
  history.replaceState(null, "", "/?view=wiki#k=abc123");
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect(calls[0]).toMatchObject({ path: "/api/login", method: "POST", body: { code: "abc123" }, key: null });
  expect(calls[1]).toMatchObject({ path: "/api/ping", key: "the-key" });
  expect(api.TOKEN).toBe("the-key");
  expect(localStorage.getItem("camp-key")).toBe("the-key");
  expect(location.hash).toBe("");
  expect(location.pathname + location.search).toBe("/?view=wiki");
  expect(api.eventsUrl()).toBe("/events?t=the-key");
  expect(api.eventsUrl(7, "b1")).toBe("/events?since=7&boot=b1&t=the-key");
  // From then on every request carries it.
  await api.api("/api/state");
  expect(calls.at(-1)).toMatchObject({ path: "/api/state", key: "the-key" });
});

test("a sign-in link to a page's own address signs in and stays on that page, with the code gone", async () => {
  history.replaceState(null, "", "/c/c-42#k=abc123");
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect(calls[0]).toMatchObject({ path: "/api/login", body: { code: "abc123" } });
  expect(location.hash).toBe("");
  expect(location.pathname + location.search).toBe("/c/c-42");
});

test("next time the plain address is enough: the key kept in this browser signs it in", async () => {
  localStorage.setItem("camp-key", "kept-key");
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect(calls.map((c) => c.path)).toEqual(["/api/ping"]);
  expect(api.TOKEN).toBe("kept-key");
});

test("no code and no kept key: not signed in, and the camp isn't asked for anything", async () => {
  const api = await load();
  expect(await api.signIn()).toBe(false);
  expect(calls).toEqual([]);
});

test("a spent link falls back on the key already here; with none, it's not signed in", async () => {
  answer = (c) => (c.path === "/api/login" ? json({ error: "That sign-in link has been used" }, 401) : json({ ok: true }));
  history.replaceState(null, "", "/#k=spent");
  let api = await load();
  expect(await api.signIn()).toBe(false);
  expect(location.hash).toBe("");

  localStorage.setItem("camp-key", "kept-key");
  history.replaceState(null, "", "/#k=spent");
  api = await load();
  expect(await api.signIn()).toBe(true);
  expect(api.TOKEN).toBe("kept-key");
});

test("a key the camp no longer accepts is forgotten, at sign-in or part-way through", async () => {
  localStorage.setItem("camp-key", "old-key");
  answer = () => json({ error: "Missing or wrong camp token" }, 401);
  let api = await load();
  expect(await api.signIn()).toBe(false);
  expect(localStorage.getItem("camp-key")).toBeNull();

  // Later, mid-session: the camp was restarted with a new key.
  localStorage.setItem("camp-key", "old-key");
  answer = () => json({ ok: true });
  api = await load();
  expect(await api.signIn()).toBe(true);
  const heard = vi.fn();
  window.addEventListener("camp:signed-out", heard);
  answer = () => json({ error: "Missing or wrong camp token" }, 401);
  await expect(api.api("/api/state")).rejects.toThrow(/wrong camp token/);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(api.TOKEN).toBe("");
  expect(localStorage.getItem("camp-key")).toBeNull();
  window.removeEventListener("camp:signed-out", heard);
});

test("the camp being down doesn't sign you out: the page opens and waits for it", async () => {
  localStorage.setItem("camp-key", "kept-key");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect(localStorage.getItem("camp-key")).toBe("kept-key");
});

test("a link from before sign-in codes (?t=key) is taken once and removed from the address", async () => {
  history.replaceState(null, "", "/?t=legacy-key");
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect(api.TOKEN).toBe("legacy-key");
  expect(localStorage.getItem("camp-key")).toBe("legacy-key");
  expect(location.search).toBe("");
});

const wrong = () => json({ error: "Missing or wrong camp token" }, 401);
const goodKey = (key: string) => (c: Call) => (c.key === key ? json({ ok: true }) : wrong());

test("an out-of-date ?t= link leaves the key kept here alone, and the page can say so", async () => {
  localStorage.setItem("camp-key", "kept-key");
  history.replaceState(null, "", "/c/c-42?view=wiki&t=stale-key");
  answer = goodKey("kept-key");
  const api = await load();
  const heard = vi.fn();
  window.addEventListener("camp:signed-out", heard);
  expect(await api.signIn()).toBe(true);
  window.removeEventListener("camp:signed-out", heard);
  expect(calls.map((c) => c.key)).toEqual(["stale-key", "kept-key"]);
  expect([api.TOKEN, localStorage.getItem("camp-key")]).toEqual(["kept-key", "kept-key"]);
  expect(location.pathname + location.search).toBe("/c/c-42?view=wiki");
  expect(heard).not.toHaveBeenCalled();
  expect(api.linkRefused()).toBe(true);
  api.linkRefusedSaid();
  expect(api.linkRefused()).toBe(false);
});

test("a ?t= link the camp accepts takes the place of a key that's gone stale", async () => {
  localStorage.setItem("camp-key", "stale-key");
  history.replaceState(null, "", "/?t=new-key");
  answer = goodKey("new-key");
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect([api.TOKEN, localStorage.getItem("camp-key"), api.linkRefused()]).toEqual(["new-key", "new-key", false]);
});

test("a refused ?t= link with no key kept, or a kept one that's no good either: not signed in, nothing kept", async () => {
  for (const had of [null, "old-key"]) {
    localStorage.clear();
    if (had) localStorage.setItem("camp-key", had);
    history.replaceState(null, "", "/?t=stale-key");
    answer = wrong;
    const api = await load();
    expect(await api.signIn()).toBe(false);
    expect([api.TOKEN, localStorage.getItem("camp-key"), api.linkRefused()]).toEqual(["", null, true]);
  }
});

test("a ?t= link while the camp can't be asked, or answers with a fault, never replaces a kept key", async () => {
  for (const down of [() => { throw new TypeError("Failed to fetch"); }, () => json({ error: "broken" }, 500)]) {
    answer = down;
    localStorage.setItem("camp-key", "kept-key");
    history.replaceState(null, "", "/?t=link-key");
    let api = await load();
    expect(await api.signIn()).toBe(true);
    expect([api.TOKEN, localStorage.getItem("camp-key"), api.linkRefused()]).toEqual(["kept-key", "kept-key", false]);
    expect([api.linkWaiting(), location.search]).toEqual([true, ""]);
    // With none kept, the link's is what there is to wait with.
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, "", "/?t=link-key");
    api = await load();
    expect(await api.signIn()).toBe(true);
    expect(api.TOKEN).toBe("link-key");
  }
});

test("a link's key the camp couldn't be asked about is tried until it answers, and only then taken or turned down", async () => {
  for (const good of ["link-key", "kept-key"]) {
    vi.useFakeTimers();
    try {
      sessionStorage.clear();
      localStorage.setItem("camp-key", "kept-key");
      history.replaceState(null, "", "/?t=link-key");
      answer = () => { throw new TypeError("Failed to fetch"); };
      const api = await load();
      const heard = vi.fn();
      window.addEventListener(api.LINK_ANSWERED, heard);
      expect(await api.signIn()).toBe(true);
      await vi.advanceTimersByTimeAsync(api.LINK_RETRY_MS * 3);
      expect([api.TOKEN, api.linkWaiting(), heard.mock.calls.length]).toEqual(["kept-key", true, 0]);
      answer = goodKey(good);
      await vi.advanceTimersByTimeAsync(api.LINK_RETRY_MS);
      window.removeEventListener(api.LINK_ANSWERED, heard);
      expect([api.TOKEN, localStorage.getItem("camp-key"), api.linkWaiting()]).toEqual([good, good, false]);
      expect([api.linkRefused(), heard.mock.calls.length]).toEqual(good === "link-key" ? [false, 0] : [true, 1]);
      const asked = calls.length;
      await vi.advanceTimersByTimeAsync(api.LINK_RETRY_MS * 3);
      expect(calls.length).toBe(asked); // settled: not asked again
    } finally { vi.useRealTimers(); }
  }
});

test("a link's key still waiting is there after a reload, and when the kept one is turned down", async () => {
  localStorage.setItem("camp-key", "stale-key");
  history.replaceState(null, "", "/?t=link-key");
  answer = () => json({ error: "broken" }, 500);
  let api = await load();
  expect(await api.signIn()).toBe(true);
  api = await load(); // reloaded: the address is plain by now
  expect(await api.signIn()).toBe(true);
  expect([api.TOKEN, api.linkWaiting()]).toEqual(["stale-key", true]);
  answer = goodKey("link-key");
  await expect(api.api("/api/state")).rejects.toThrow(/wrong camp token/);
  expect([api.TOKEN, api.linkWaiting()]).toEqual(["", true]);
  expect(await api.signIn()).toBe(true); // what main.tsx does on camp:signed-out while one waits
  expect([api.TOKEN, localStorage.getItem("camp-key"), api.linkWaiting()]).toEqual(["link-key", "link-key", false]);
});

test("a camp that never answers can't hold the page back: no answer in time is one that couldn't be asked", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("fetch", vi.fn((_path: string, init?: RequestInit) => new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })));
    localStorage.setItem("camp-key", "kept-key");
    for (const address of ["/?t=link-key", "/"]) {
      history.replaceState(null, "", address);
      const api = await load();
      let signedIn: boolean | undefined;
      void api.signIn().then((v) => { signedIn = v; });
      await vi.advanceTimersByTimeAsync(5_001);
      expect([signedIn, api.TOKEN, localStorage.getItem("camp-key"), api.linkRefused()]).toEqual([true, "kept-key", "kept-key", false]);
      sessionStorage.clear();
    }
  } finally { vi.useRealTimers(); }
});

test("a link's key taken with none kept, and turned down once the camp answers, is said to be the link's", async () => {
  history.replaceState(null, "", "/?t=link-key");
  answer = () => { throw new TypeError("Failed to fetch"); };
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect([api.TOKEN, api.linkRefused()]).toEqual(["link-key", false]);
  answer = wrong;
  await expect(api.api("/api/state")).rejects.toThrow(/wrong camp token/);
  expect([api.TOKEN, localStorage.getItem("camp-key"), api.linkRefused()]).toEqual(["", null, true]);
});

test("a call sent with a key that's been replaced since doesn't sign the new one out", async () => {
  localStorage.setItem("camp-key", "stale-key");
  const api = await load();
  let late!: (r: Response) => void;
  vi.stubGlobal("fetch", vi.fn((path: string) => (path === "/api/state" ? new Promise((done) => { late = done; }) : Promise.resolve(json({ ok: true })))));
  const call = expect(api.api("/api/state")).rejects.toThrow(/wrong camp token/);
  history.replaceState(null, "", "/?t=link-key");
  expect(await api.signIn()).toBe(true);
  late(wrong());
  await call;
  expect([api.TOKEN, localStorage.getItem("camp-key")]).toEqual(["link-key", "link-key"]);
});

test("a link with a spent code and a key in it: the key is still tried", async () => {
  answer = (c) => (c.path === "/api/login" ? json({ error: "used" }, 401) : goodKey("link-key")(c));
  history.replaceState(null, "", "/?t=link-key#k=spent");
  const api = await load();
  expect(await api.signIn()).toBe(true);
  expect(api.TOKEN).toBe("link-key");
  expect(location.search + location.hash).toBe("");
});

test("a tab turned away with an old key leaves the new one another tab has kept since", async () => {
  localStorage.setItem("camp-key", "old-key");
  const api = await load();
  expect(await api.signIn()).toBe(true);
  localStorage.setItem("camp-key", "new-key");
  answer = goodKey("new-key");
  await expect(api.api("/api/state")).rejects.toThrow(/wrong camp token/);
  expect(api.TOKEN).toBe("");
  expect(localStorage.getItem("camp-key")).toBe("new-key");
});

test("a call that gets no answer is given up on and says so; the key rides along", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("fetch", vi.fn((_path: string, init?: RequestInit) => new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })));
    const api = await load();
    const hung = api.api("/api/send", { text: "hi" }, { key: "attempt-12345" });
    const failed = expect(hung).rejects.toThrow("didn't answer in time");
    await vi.advanceTimersByTimeAsync(api.API_TIMEOUT_MS + 1);
    await failed;
    const headers = (vi.mocked(fetch).mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers["x-idempotency-key"]).toBe("attempt-12345");
    // A call known to be slow is given far longer.
    expect(api.timeoutFor("/api/retro")).toBeGreaterThan(api.API_TIMEOUT_MS);
    expect(api.timeoutFor("/api/state")).toBe(api.API_TIMEOUT_MS);
    // Auto-rate reviews every unrated run with the model before it answers; the list itself is quick.
    expect(api.timeoutFor("/api/unrated/auto")).toBe(api.SLOW_API_TIMEOUT_MS);
    expect(api.timeoutFor("/api/unrated")).toBe(api.API_TIMEOUT_MS);
  } finally { vi.useRealTimers(); }
});

test("an answer that is a refusal carries its status, so a caller can tell it from a call that never got through", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ error: "That expedition isn't running any more." }, 409)));
  const api = await load();
  const e = await api.api("/api/steer", { id: "r", text: "x" }).catch((x) => x);
  expect(api.statusOf(e)).toBe(409);
  expect(api.errorText(e)).toContain("isn't running");
  expect(api.statusOf(new TypeError("Failed to fetch"))).toBeUndefined();
});

test("an answer that doesn't come through whole is an error, not an empty success a cached read would keep", async () => {
  const api = await load();
  vi.stubGlobal("fetch", vi.fn(async () => new Response('{"name":"Ryley","to', { status: 200 })));
  const e = await api.api("/api/home").catch((x) => x);
  expect(api.statusOf(e)).toBe(200);
  expect(api.errorText(e)).toContain("cut off");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 200 })));
  expect(api.errorText(await api.api("/api/home").catch((x) => x))).toContain("cut off");
  // Nothing to say is fine when that's what the status means.
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
  expect(await api.api("/api/client-error", { message: "x" })).toEqual({});
});
