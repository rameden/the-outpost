// The star chart page's key (key.ts): this machine's page asks with the token written into it;
// through the relay, a sign-in link's code is traded for the chart's key, kept in this browser.
import { afterEach, describe, expect, it, vi } from "vitest";

const meta = (content: string) => {
  const m = document.createElement("meta");
  m.name = "hub-token"; m.content = content;
  document.head.append(m);
};

afterEach(() => {
  vi.unstubAllGlobals(); vi.resetModules(); localStorage.clear();
  document.head.querySelectorAll('meta[name="hub-token"]').forEach((m) => m.remove());
  history.replaceState(null, "", "/");
});

describe("the star chart's key", () => {
  it("is the token in the page, from this machine", async () => {
    meta("launch-token");
    localStorage.setItem("chart-key", "kept");
    const { chartToken } = await import("./key.ts");
    expect(chartToken()).toBe("launch-token");
  });

  it("through the relay, trades the link's code for the key, once, and takes the code out of the address", async () => {
    meta("");
    history.replaceState(null, "", "/#k=c0de");
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ key: "the-key" }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetch);
    const { chartToken, signInChart } = await import("./key.ts");
    expect(chartToken()).toBe("");
    await signInChart();
    expect(fetch).toHaveBeenCalledWith("/api/login", expect.objectContaining({ method: "POST", body: JSON.stringify({ code: "c0de" }) }));
    expect(location.hash).toBe("");
    expect(chartToken()).toBe("the-key");
    expect(localStorage.getItem("chart-key")).toBe("the-key");
  });

  it("keeps the key it has when a code is refused, and forgets it when told to", async () => {
    meta("__HUB_TOKEN__"); // (as Vite serves the page: no token)
    localStorage.setItem("chart-key", "kept");
    history.replaceState(null, "", "/#k=used");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: "used" }) }) as unknown as Response));
    const { chartToken, forgetChartKey, signInChart } = await import("./key.ts");
    await signInChart();
    expect(chartToken()).toBe("kept");
    forgetChartKey();
    expect(chartToken()).toBe("");
    expect(localStorage.getItem("chart-key")).toBeNull();
  });
});
