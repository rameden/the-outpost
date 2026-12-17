// The browser's stage: Escape closes it unless the key is someone else's, and its width is a share
// of the page that's dragged, moved with the arrow keys, and kept.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BrowserStage, clampStage, parseStageWidth, STAGE_WIDTH_KEY } from "./BrowserStage.tsx";
import { usePopover } from "../hooks/usePopover.ts";

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function staged(o: { least?: number; total?: number } = {}) {
  const onClose = vi.fn();
  const r = render(
    <div className="stage-row">
      <div className="zones"><textarea aria-label="Request for the camp" /></div>
      <BrowserStage onClose={onClose} least={o.least ?? 310}>
        <section aria-label="Browser"><input aria-label="Address" /><div className="browser-view" tabIndex={0} data-testid="page" /><div className="browser-view locked" tabIndex={0} data-testid="watched" /></section>
      </BrowserStage>
    </div>,
  );
  const stage = screen.getByLabelText("The browser's stage"), line = screen.getByRole("separator", { name: "Resize the browser" });
  // The page is this wide (the test's document has no layout of its own).
  const total = o.total ?? 1000;
  vi.spyOn(stage.parentElement!, "getBoundingClientRect").mockReturnValue({ left: 0, right: total, width: total, top: 0, bottom: 600, height: 600, x: 0, y: 0, toJSON: () => ({}) });
  return { ...r, onClose, stage, line };
}
const esc = (on: Element | Window = window) => fireEvent.keyDown(on, { key: "Escape" });

test("Escape closes the browser, from the page at large or from inside the stage", () => {
  const { onClose } = staged();
  esc();
  expect(onClose).toHaveBeenCalledTimes(1);
  esc(screen.getByLabelText("Address")); // a field of the browser's own that had no use for the key
  expect(onClose).toHaveBeenCalledTimes(2);
  esc(screen.getByTestId("watched")); // a page a crew member is using takes no keys from you
  expect(onClose).toHaveBeenCalledTimes(3);
  fireEvent.keyDown(window, { key: "Enter" });
  expect(onClose).toHaveBeenCalledTimes(3);
});

// A panel of the toolbar's (hooks/usePopover.ts): open, it answers Escape itself.
function Panel() {
  const { open, setOpen, box } = usePopover();
  return <span ref={box}><button type="button" onClick={() => setOpen(true)}>Size</button>{open && <div data-testid="panel">Sizes</div>}</span>;
}

test("Escape with one of the toolbar's panels open shuts the panel and leaves the browser open", () => {
  const onClose = vi.fn();
  render(<BrowserStage onClose={onClose} least={310}><section aria-label="Browser"><Panel /></section></BrowserStage>);
  fireEvent.click(screen.getByRole("button", { name: "Size" }));
  expect(screen.getByTestId("panel")).toBeTruthy();
  esc(document.body); // (wherever the keyboard is: the panel listens on the page)
  expect(screen.queryByTestId("panel")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  esc(document.body); // nothing of the toolbar's is open now: this one is the browser's
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("Escape that belongs to something else doesn't close it", () => {
  const { onClose, stage } = staged();
  esc(screen.getByTestId("page")); // the page being browsed: Escape there gives the keyboard back to the address bar
  esc(screen.getByLabelText("Request for the camp")); // typing in the message box
  // Something inside that answered the key itself (the address bar shutting its suggestions).
  const answered = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  screen.getByLabelText("Address").addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  screen.getByLabelText("Address").dispatchEvent(answered);
  // A dialog or a menu open over the page closes first.
  for (const over of [{ role: "dialog" }, { role: "menu" }, { class: "pc-pop" }]) {
    const el = document.createElement("div");
    for (const [k, v] of Object.entries(over)) el.setAttribute(k, v);
    document.body.append(el);
    esc();
    esc(stage);
    el.remove();
  }
  expect(onClose).not.toHaveBeenCalled();
  esc();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("it starts at 60% of the page, and the width you leave it at is kept", () => {
  const first = staged();
  expect(first.stage.style.width).toBe("60%");
  fireEvent.keyDown(first.line, { key: "ArrowLeft" }); // the line is on its left edge: left makes it wider
  expect(first.stage.style.width).toBe("62%");
  expect(localStorage.getItem(STAGE_WIDTH_KEY)).toBe("62");
  fireEvent.keyDown(first.line, { key: "ArrowRight", shiftKey: true });
  expect(localStorage.getItem(STAGE_WIDTH_KEY)).toBe("52");
  cleanup();
  // Closed and opened again, or the page loaded again: as it was left.
  const again = staged();
  expect(again.stage.style.width).toBe("52%");
  expect(again.line.getAttribute("aria-valuenow")).toBe("52");
  fireEvent.doubleClick(again.line);
  expect(again.stage.style.width).toBe("60%");
  expect(localStorage.getItem(STAGE_WIDTH_KEY)).toBe("60");
});

test("dragging its line resizes it, and letting go keeps the width", () => {
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { f(0); return 1; });
  const { stage, line } = staged({ total: 1000 });
  fireEvent.pointerDown(line, { button: 0, clientX: 400 });
  expect(document.documentElement.classList.contains("resizing-row")).toBe(true);
  fireEvent.pointerMove(window, { clientX: 350 });
  expect(stage.style.width).toBe("65%");
  expect(localStorage.getItem(STAGE_WIDTH_KEY)).toBeNull(); // not until you let go
  fireEvent.pointerUp(window);
  expect(localStorage.getItem(STAGE_WIDTH_KEY)).toBe("65");
  expect(document.documentElement.classList.contains("resizing")).toBe(false);
  // The conversation keeps the least it can work in: the line stops there.
  fireEvent.pointerDown(line, { button: 0, clientX: 350 });
  fireEvent.pointerMove(window, { clientX: 20 });
  fireEvent.pointerUp(window);
  expect(stage.style.width).toBe("69%"); // 1000 wide, 310 for the layout
  // Nor is the stage dragged narrower than the browser can work in.
  fireEvent.pointerDown(line, { button: 0, clientX: 310 });
  fireEvent.pointerMove(window, { clientX: 990 });
  fireEvent.pointerUp(window);
  expect(stage.style.width).toBe("32%");
  expect(localStorage.getItem(STAGE_WIDTH_KEY)).toBe("32");
  vi.unstubAllGlobals();
});

test("a width that was kept is used only if it's a share the stage can have", () => {
  expect(parseStageWidth(null)).toBe(60);
  expect(parseStageWidth("48.5")).toBe(48.5);
  for (const bad of ["", "wide", "5", "100", "560", "NaN", "-40"]) expect(parseStageWidth(bad)).toBe(60);
  expect(clampStage(60, 1440, 310)).toBe(60);
  expect(clampStage(95, 1440, 310)).toBe(78.47); // the layout's least comes first
  expect(clampStage(5, 1440, 310)).toBe(22.22);  // 320 of 1440
  expect(clampStage(60, 900, 700)).toBe(22.22);  // too little for both: the layout keeps its least
  expect(clampStage(60, 0, 310)).toBe(60);       // nothing measured yet
});
