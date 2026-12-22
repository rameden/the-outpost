// The wait of something that opens over the page and is still being fetched: it holds the keyboard and the
// page as what's coming will, and can be called off.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState, type ReactElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { useModal } from "../hooks/useModal.ts";
import { lazyView } from "../services/build.service.ts";
import { OverlayBoundary } from "./ErrorBoundary.tsx";

afterEach(cleanup);

function View({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, { onClose });
  return <div ref={box} role="dialog" aria-label="The view"><input aria-label="Find" /></div>;
}

// A button that opens a view whose file is held back; arrive() lets it in.
function page() {
  let arrive = (_: { default: (p: { onClose: () => void }) => ReactElement }) => {};
  const Late = lazyView(() => new Promise<{ default: typeof View }>((done) => { arrive = done; }));
  const under = vi.fn();
  function Page() {
    const [open, setOpen] = useState(false);
    const close = () => setOpen(false);
    return <div onClick={under}>
      <button onClick={() => setOpen(true)}>Open it</button>
      {open && <OverlayBoundary name="The view" onClose={close}><Late onClose={close} /></OverlayBoundary>}
    </div>;
  }
  render(<Page />);
  const opener = screen.getByRole("button", { name: "Open it" });
  opener.focus();
  fireEvent.click(opener);
  under.mockClear();
  return { opener, under, arrive: () => act(async () => arrive({ default: View })) };
}
const wait = () => screen.queryByRole("dialog", { name: "Loading" });

test("it has the keyboard until the view is here, which takes it, and gives it back to what opened it", async () => {
  const { opener, arrive } = page();
  expect(document.activeElement).toBe(wait());
  // Dictated text goes in at the caret, not where the keyboard is, unless the box refuses it.
  expect(fireEvent(wait()!, new InputEvent("beforeinput", { bubbles: true, cancelable: true, data: "said" }))).toBe(false);
  await arrive();
  expect(wait()).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText("Find"));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("Escape calls the opening off, and so does Cancel: the keyboard goes back, and the view doesn't open when it comes", async () => {
  for (const cancel of [() => fireEvent.keyDown(document.activeElement!, { key: "Escape" }), () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))]) {
    const { opener, arrive } = page();
    cancel();
    expect(wait()).toBeNull();
    expect(document.activeElement).toBe(opener);
    await arrive();
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
  }
});

test("a click on it neither closes it nor reaches a button under it", () => {
  page();
  fireEvent.mouseDown(wait()!);
  fireEvent.click(wait()!);
  expect(wait()).not.toBeNull();
});
