// The star chart page's key (key.ts): the page comes with nothing to ask with, so a sign-in
// link's code is traded for the chart's key, kept in this browser under the chart it belongs to.
import { afterEach, describe, expect, it, vi } from "vitest";

const ID = "0a1b2c3d4e5f", OTHER = "f5e4d3c2b1a0";
const chart = (id: string) => {
  document.head.querySelectorAll('meta[name="chart-id"]').forEach((m) => m.remove());
  const m = document.createElement("meta");
  m.name = "chart-id"; m.content = id;
  document.head.append(m);
};
const answers = (status: number, json: object) => {
  const fetch = vi.fn(async () => ({ ok: status === 200, status, json: async () => json }) as unknown as Response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

afterEach(() => {
  vi.unstubAllGlobals(); vi.resetModules(); localStorage.clear();
  document.head.querySelectorAll('meta[name="chart-id"]').forEach((m) => m.remove());
  history.replaceState(null, "", "/");
});

describe("the star chart's key", () => {
  it("is nothing the page came with: with no key kept, the page has none", async () => {
    chart(ID);
    const { chartToken } = await import("./key.ts");
    expect(chartToken()).toBe("");
  });

  it("trades the link's code for the key, once, and takes the code out of the address", async () => {
    chart(ID);
    history.replaceState(null, "", "/#k=c0de");
    const fetch = answers(200, { key: "the-key" });
    const { chartToken, signInChart } = await import("./key.ts");
    expect(chartToken()).toBe("");
    await signInChart();
    expect(fetch).toHaveBeenCalledWith("/api/login", expect.objectContaining({ method: "POST", body: JSON.stringify({ code: "c0de" }) }));
    expect(location.hash).toBe("");
    expect(chartToken()).toBe("the-key");
    expect(localStorage.getItem(`chart-key:${ID}`)).toBe("the-key");
  });

  it("keeps each chart's key apart, so one chart's is never sent to another at the same address", async () => {
    localStorage.setItem(`chart-key:${ID}`, "this-machine");
    localStorage.setItem(`chart-key:${OTHER}`, "that-machine");
    chart(OTHER);
    expect((await import("./key.ts")).chartToken()).toBe("that-machine");
    vi.resetModules();
    chart(ID);
    const here = await import("./key.ts");
    expect(here.chartToken()).toBe("this-machine");
    here.forgetChartKey();
    expect(localStorage.getItem(`chart-key:${ID}`)).toBeNull();
    expect(localStorage.getItem(`chart-key:${OTHER}`)).toBe("that-machine");
  });

  it("keeps the key it has when a code is refused, and forgets it when told to", async () => {
    chart("__CHART_ID__"); // (as Vite serves the page: it doesn't say which chart, so the key goes by the plain name)
    localStorage.setItem("chart-key", "kept");
    history.replaceState(null, "", "/#k=used");
    answers(401, { error: "used" });
    const { chartToken, forgetChartKey, signInChart } = await import("./key.ts");
    await signInChart();
    expect(chartToken()).toBe("kept");
    forgetChartKey();
    expect(chartToken()).toBe("");
    expect(localStorage.getItem("chart-key")).toBeNull();
  });

  it("still takes the key a browser kept before charts said which they were", async () => {
    chart(ID);
    localStorage.setItem("chart-key", "from-before");
    const { chartToken, forgetChartKey } = await import("./key.ts");
    expect(chartToken()).toBe("from-before");
    forgetChartKey(); // (the chart didn't take it)
    expect(localStorage.getItem("chart-key")).toBeNull();
  });

  it("reads the code out of a pasted link, what follows its #, or the code alone", async () => {
    const { signInCode } = await import("./key.ts");
    const code = "0123456789abcdef0123456789abcdef";
    expect(signInCode(`http://localhost:4700/#k=${code}`)).toBe(code);
    expect(signInCode(`   http://nuc.local:4700/#k=${code}\n`)).toBe(code);
    expect(signInCode(`#k=${code}`)).toBe(code);
    expect(signInCode(`k=${code}`)).toBe(code);
    expect(signInCode(code)).toBe(code);
    expect(signInCode("http://localhost:4700/")).toBeNull();
    expect(signInCode("npm start -- --link")).toBeNull();
    expect(signInCode("")).toBeNull();
  });

  it("signs in with a pasted link, and says why when it can't", async () => {
    chart(ID);
    const code = "0123456789abcdef0123456789abcdef";
    const { chartToken, signInWith } = await import("./key.ts");
    expect(await signInWith("not a link")).toMatch(/isn't a sign-in link/);
    const refused = answers(401, { error: "That sign-in link has been used or has lapsed." });
    expect(await signInWith(`http://localhost:4700/#k=${code}`)).toBe("That sign-in link has been used or has lapsed.");
    expect(refused).toHaveBeenCalledTimes(1);
    expect(chartToken()).toBe("");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    expect(await signInWith(code)).toBe("The star chart isn't answering.");
    const taken = answers(200, { key: "the-key" });
    expect(await signInWith(`http://localhost:4700/#k=${code}`)).toBeNull();
    expect(taken).toHaveBeenCalledWith("/api/login", expect.objectContaining({ body: JSON.stringify({ code }) }));
    expect(chartToken()).toBe("the-key");
    expect(localStorage.getItem(`chart-key:${ID}`)).toBe("the-key");
  });
});
