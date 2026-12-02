// The page's decorations: nothing is drawn with no season on, and the decoration is drawn when one is.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { FeedState } from "../feed/reducer.ts";
import { setSeason } from "../stores/themes.store.ts";

vi.mock("../components/Decor.tsx", () => ({ Decor: ({ season, working }: { season: string; working: string[] }) => <div data-testid="decor" title={working.join(",")}>{season}</div> }));
const { Decorations, workingNow } = await import("./Decorations.tsx");

beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.season; });
afterEach(() => { cleanup(); localStorage.clear(); delete document.documentElement.dataset.season; });

test("with no season on, it draws nothing", () => {
  const { container } = render(<Decorations store={createFeedStore()} />);
  expect(container.innerHTML).toBe("");
});

test("with a season on, it draws that season's decoration, and nothing again when it's turned off", async () => {
  const { container } = render(<Decorations store={createFeedStore()} />);
  act(() => setSeason("winter"));
  expect((await screen.findByTestId("decor")).textContent).toBe("winter");
  act(() => setSeason(""));
  expect(container.innerHTML).toBe("");
});

test("the lights hear who's at work now: the ones active, not those waiting on you or idle", async () => {
  const crew = { Scout: { status: "active", line: "" }, Scribe: { status: "waiting", line: "" }, Warden: { status: "idle", line: "" }, Artificer: { status: "active", line: "" } };
  expect(workingNow({ crew } as unknown as FeedState)).toBe("Scout\nArtificer");
  render(<Decorations store={createFeedStore()} />);
  act(() => setSeason("winter"));
  expect((await screen.findByTestId("decor")).title).toBe(""); // nobody yet
});
