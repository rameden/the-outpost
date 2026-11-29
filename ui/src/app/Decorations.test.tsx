// The page's decorations: nothing is drawn with no season on, and the decoration is drawn when one is.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setSeason } from "../stores/themes.store.ts";

vi.mock("../components/Decor.tsx", () => ({ Decor: ({ season }: { season: string }) => <div data-testid="decor">{season}</div> }));
const { Decorations } = await import("./Decorations.tsx");

beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.season; });
afterEach(() => { cleanup(); localStorage.clear(); delete document.documentElement.dataset.season; });

test("with no season on, it draws nothing", () => {
  const { container } = render(<Decorations />);
  expect(container.innerHTML).toBe("");
});

test("with a season on, it draws that season's decoration, and nothing again when it's turned off", async () => {
  const { container } = render(<Decorations />);
  act(() => setSeason("winter"));
  expect((await screen.findByTestId("decor")).textContent).toBe("winter");
  act(() => setSeason(""));
  expect(container.innerHTML).toBe("");
});
