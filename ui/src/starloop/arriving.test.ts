import { afterEach, describe, expect, it, vi } from "vitest";
import { arriving, arrivingAt, onPage, onScreen } from "./arriving.ts";
import { playStarLoop } from "./starloop.ts";

describe("arriving from a launch", () => {
  afterEach(() => { history.replaceState(null, "", "/"); vi.useRealTimers(); });

  it("puts the mark on the address before the sign-in code, and leaves a bad address as it is", () => {
    expect(arrivingAt("http://127.0.0.1:4748/#k=abc")).toBe("http://127.0.0.1:4748/?arrive=1#k=abc");
    expect(arrivingAt("nonsense")).toBe("nonsense");
  });

  it("takes the mark out of the address and keeps the rest", () => {
    history.replaceState(null, "", "/?view=wiki&arrive=1#k=abc");
    expect(arriving()).toEqual({ mark: null });
    expect(location.pathname + location.search + location.hash).toBe("/?view=wiki#k=abc");
    expect(arriving()).toBeNull();
  });

  it("carries where the chart's mark was on the screen, and puts it there on the next page", () => {
    const at = arrivingAt("http://127.0.0.1:4748/#k=abc", { sx: 700.4, sy: 380.6, k: 1.25 });
    expect(at).toBe("http://127.0.0.1:4748/?arrive=700%2C381%2C1.2500#k=abc");
    history.replaceState(null, "", new URL(at).search + new URL(at).hash);
    const got = arriving();
    expect(got).toEqual({ mark: { sx: 700, sy: 381, k: 1.25 } });
    // jsdom's window sits at the screen's corner with no frame: the page's own pixels are the screen's
    expect(onPage(got!.mark!, 1024, 768)).toEqual({ x: 700, y: 381, k: 1.25 });
    expect(onPage(got!.mark!, 600, 768)).toBeNull(); // not on this page: it's drawn in the middle instead
    expect(onScreen({ x: 10, y: 20, k: 2 })).toEqual({ sx: 10, sy: 20, k: 2 });
  });

  it("reads a mark it can't make sense of as one with nowhere to be", () => {
    history.replaceState(null, "", "/?arrive=nonsense");
    expect(arriving()).toEqual({ mark: null });
  });

  it("with no canvas to burst, the loop goes on as soon as it's ready, once", () => {
    vi.useFakeTimers();
    let ready = false;
    const go = vi.fn();
    const stop = playStarLoop(document.createElement("canvas"), () => { throw new Error("nothing is drawn"); }, { ready: () => ready, go });
    vi.advanceTimersByTime(1000);
    expect(go).not.toHaveBeenCalled();
    ready = true;
    vi.advanceTimersByTime(1000);
    expect(go).toHaveBeenCalledTimes(1);
    stop();
  });
});
