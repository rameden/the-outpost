import { afterEach, describe, expect, it, vi } from "vitest";
import { arriving, arrivingAt } from "./arriving.ts";
import { playStarLoop } from "./starloop.ts";

describe("arriving from a launch", () => {
  afterEach(() => { history.replaceState(null, "", "/"); vi.useRealTimers(); });

  it("puts the mark on the address before the sign-in code, and leaves a bad address as it is", () => {
    expect(arrivingAt("http://127.0.0.1:4748/#k=abc")).toBe("http://127.0.0.1:4748/?arrive=1#k=abc");
    expect(arrivingAt("nonsense")).toBe("nonsense");
  });

  it("takes the mark out of the address and keeps the rest", () => {
    history.replaceState(null, "", "/?view=wiki&arrive=1#k=abc");
    expect(arriving()).toBe(true);
    expect(location.pathname + location.search + location.hash).toBe("/?view=wiki#k=abc");
    expect(arriving()).toBe(false);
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
