// The games over the page: only one is ever on it, so starting or resuming one pauses the other.
import { act, renderHook } from "@testing-library/react";
import { expect, test } from "vitest";
import { playing, useGames } from "./useGames.ts";

test("starting one game pauses the other if it's on, and leaves it alone if it isn't", () => {
  expect(playing({ barnstorm: "on", whiteout: "off" }, "whiteout", "on")).toEqual({ barnstorm: "paused", whiteout: "on" });
  expect(playing({ barnstorm: "paused", whiteout: "off" }, "whiteout", "on")).toEqual({ barnstorm: "paused", whiteout: "on" });
  expect(playing({ barnstorm: "off", whiteout: "on" }, "barnstorm", "on")).toEqual({ barnstorm: "on", whiteout: "paused" });
  // Pausing or landing one doesn't touch the other.
  expect(playing({ barnstorm: "paused", whiteout: "on" }, "whiteout", "paused")).toEqual({ barnstorm: "paused", whiteout: "paused" });
  expect(playing({ barnstorm: "paused", whiteout: "on" }, "whiteout", "off")).toEqual({ barnstorm: "paused", whiteout: "off" });
});

test("each game's row is play and pause, and the two take turns on the page", () => {
  const { result } = renderHook(() => useGames());
  const now = () => result.current.games;
  expect(now()).toEqual({ barnstorm: "off", whiteout: "off" });
  act(() => result.current.barnstorm.toggle());
  expect(now()).toEqual({ barnstorm: "on", whiteout: "off" });
  act(() => result.current.whiteout.toggle()); // Whiteout starts: Barnstorm is paused
  expect(now()).toEqual({ barnstorm: "paused", whiteout: "on" });
  act(() => result.current.barnstorm.resume()); // and the other way round
  expect(now()).toEqual({ barnstorm: "on", whiteout: "paused" });
  act(() => result.current.barnstorm.toggle());
  expect(now()).toEqual({ barnstorm: "paused", whiteout: "paused" });
  act(() => result.current.whiteout.toggle());
  expect(now()).toEqual({ barnstorm: "paused", whiteout: "on" });
  act(() => result.current.whiteout.end());
  expect(now()).toEqual({ barnstorm: "paused", whiteout: "off" });
  act(() => result.current.barnstorm.pause());
  expect(now()).toEqual({ barnstorm: "paused", whiteout: "off" });
});
