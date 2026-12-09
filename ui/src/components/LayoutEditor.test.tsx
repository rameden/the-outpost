// The page drawn from a layout, and the editor that arranges it: zones show their parts, ones
// that are switched off take no room, lines resize, and the editor adds, removes and reassigns.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { defaultLayout, zoneOf, zonesOf, type Item, type Layout } from "../utils/layout.ts";
import { dropSpot, LayoutEditor } from "./LayoutEditor.tsx";
import { LayoutFrame, type ZoneState } from "./Zones.tsx";

afterEach(cleanup);

const show = (n: Item): string => {
  const size = "px" in n.size ? `:${n.size.px}` : "grow" in n.size ? (n.size.grow === 1 ? "" : `*${n.size.grow}`) : ":auto";
  return n.kind === "zone" ? `${n.part ?? "empty"}${size}` : `${n.dir}(${n.items.map(show).join(" ")})${size}`;
};

function page(layout: Layout, states: Record<string, ZoneState> = {}, onChange = vi.fn()) {
  const r = render(
    <LayoutFrame layout={layout} onChange={onChange} className="zones" stateOf={(z) => states[z.part ?? ""] ?? "shown"}>
      {(z, state) => <div>{z.part ?? "nothing"}{state === "collapsed" ? " (tab)" : ""}</div>}
    </LayoutFrame>,
  );
  return { ...r, onChange };
}
const zone = (c: HTMLElement, part: string) => c.querySelector<HTMLElement>(`[data-part="${part}"]`)!;

test("the page is drawn from the layout: each zone in its place, with its size", () => {
  const { container } = page(defaultLayout());
  expect([...container.querySelectorAll(".zone")].map((z) => z.textContent)).toEqual(["roster", "history", "chat", "files", "notes", "browser", "terminal"]);
  expect(container.querySelector(".zones")?.className).toContain("col");
  expect(zone(container, "history").style.flex).toBe("0 1 272px");
  expect(zone(container, "chat").style.flex).toBe("1 1 0px");
  expect(zone(container, "roster").style.flex).toBe("0 0 auto");
  expect(zone(container, "history").dataset.in).toBe("row");
  expect(zone(container, "history").dataset.edge).toBe("start");
  expect(zone(container, "files").dataset.edge).toBe("end"); // right of the conversation, though Notes is beyond it
  expect(zone(container, "notes").dataset.edge).toBe("end");
  expect(zone(container, "chat").dataset.edge).toBe("mid");
  expect(container.querySelectorAll(".zone-line.drag").length).toBe(5); // not the one under the roster's bar
});

test("the roster's bar is as tall as what's in it, whatever height it was given; as a list beside other zones it keeps its width", () => {
  const tall = defaultLayout();
  tall.items[0].size = { px: 57 }; // dragged short while the bar was slim: opened up, the cards must still fit
  const bar = page(tall);
  expect(zone(bar.container, "roster").style.flex).toBe("0 0 auto");
  expect(zone(bar.container, "roster").nextElementSibling?.className).toBe("zone-line");
  cleanup();
  const side: Layout = { kind: "split", id: "s1", dir: "row", size: { grow: 1 }, items: [{ kind: "zone", id: "z1", part: "roster", size: { px: 250 } }, { kind: "zone", id: "z3", part: "chat", size: { grow: 1 } }] };
  const list = page(side);
  expect(zone(list.container, "roster").style.flex).toBe("0 1 250px");
  expect(zone(list.container, "roster").nextElementSibling?.className).toBe("zone-line drag");
});

test("a part that's switched off takes no room; one closed to a tab can't be dragged, but the panel beyond it can", () => {
  const { container } = page(defaultLayout(), { terminal: "hidden", files: "collapsed" });
  expect(zone(container, "terminal")).toBeNull();
  expect(zone(container, "files").textContent).toBe("files (tab)");
  expect(zone(container, "files").style.flex).toBe("0 0 auto");
  expect(container.querySelectorAll(".zone-line.drag").length).toBe(3); // history | chat, files' tab | notes, notes | browser
  expect((zone(container, "files").previousElementSibling as HTMLElement).classList.contains("drag")).toBe(false);
  expect((zone(container, "notes").previousElementSibling as HTMLElement).getAttribute("aria-label")).toBe("Resize this zone");
  expect(container.querySelectorAll(".zone-line").length).toBe(5);
});

test("a panel sharing the space beside a tab can still be dragged, and gets a width of its own", () => {
  const l = defaultLayout();
  const row = l.items[1] as Extract<Item, { kind: "split" }>;
  row.items = row.items.map((z) => (z.kind === "zone" && (z.part === "browser" || z.part === "notes") ? { ...z, size: { grow: 0.8 } } : z));
  row.items.push(row.items.splice(row.items.findIndex((z) => z.kind === "zone" && z.part === "notes"), 1)[0]); // … | browser | notes
  const { container, onChange } = page(l, { terminal: "hidden", browser: "collapsed" });
  const line = zone(container, "notes").previousElementSibling as HTMLElement;
  expect(line.classList.contains("drag")).toBe(true);
  fireEvent.keyDown(line, { key: "ArrowLeft" });
  const notes = zoneOf(onChange.mock.calls[0][0], "notes")!;
  expect("px" in notes.size).toBe(true);
  expect(zoneOf(onChange.mock.calls[0][0], "chat")!.size).toEqual({ grow: 1 });
});

test("when nothing on show shares the leftover space, the last zone takes it", () => {
  const l = defaultLayout();
  l.items[1] = { kind: "zone", id: "z9", part: null, size: { px: 400 } };
  const { container } = page(l, { terminal: "hidden" });
  expect(zone(container, "empty").style.flex).toBe("1 1 0px");
});

test("the line between two zones resizes them, by dragging or with the arrow keys", () => {
  const { container, onChange } = page(defaultLayout());
  const line = zone(container, "history").nextElementSibling as HTMLElement;
  expect(line.getAttribute("aria-orientation")).toBe("vertical");
  const box = (w: number) => () => ({ width: w, height: 600, top: 0, left: 0, right: w, bottom: 600, x: 0, y: 0, toJSON() {} });
  zone(container, "history").getBoundingClientRect = box(272);
  zone(container, "chat").getBoundingClientRect = box(800);
  fireEvent.keyDown(line, { key: "ArrowRight" });
  expect(show(onChange.mock.lastCall![0])).toContain("row(history:288 chat files:300 notes:320 browser:560)");
  fireEvent.keyDown(line, { key: "ArrowUp" }); // not this line's direction
  expect(onChange).toHaveBeenCalledTimes(1);

  // A drag is drawn on the zones as it goes, and changes the layout once, on letting go.
  fireEvent.pointerDown(line, { clientX: 272 });
  expect(document.documentElement.classList.contains("resizing")).toBe(true);
  fireEvent(window, new MouseEvent("pointermove", { clientX: 372 }));
  expect(onChange).toHaveBeenCalledTimes(1);
  fireEvent(window, new MouseEvent("pointerup"));
  expect(show(onChange.mock.lastCall![0])).toContain("row(history:372 chat files:300 notes:320 browser:560)");
  expect(zone(container, "history").style.flex).toBe("0 1 272px"); // back to what the layout says, until it's drawn again
  expect(document.documentElement.classList.contains("resizing")).toBe(false);
  fireEvent(window, new MouseEvent("pointermove", { clientX: 500 }));
  expect(onChange).toHaveBeenCalledTimes(2);

  // No smaller than what's in the zone can work in; a drag that's cancelled changes nothing.
  fireEvent.pointerDown(line, { clientX: 272 });
  fireEvent(window, new MouseEvent("pointermove", { clientX: 0 }));
  fireEvent(window, new MouseEvent("pointerup"));
  expect(show(onChange.mock.lastCall![0])).toContain("row(history:160 chat");
  fireEvent.pointerDown(line, { clientX: 272 });
  fireEvent(window, new MouseEvent("pointermove", { clientX: 400 }));
  fireEvent(window, new MouseEvent("pointercancel"));
  expect(onChange).toHaveBeenCalledTimes(3);

  // A double click sets both sides back to the sizes their parts start at.
  const wide = defaultLayout();
  wide.items[1].kind === "split" && (wide.items[1].items[0].size = { px: 500 });
  cleanup();
  const again = page(wide);
  fireEvent.doubleClick(zone(again.container, "history").nextElementSibling!);
  expect(show(again.onChange.mock.lastCall![0])).toContain("row(history:272 chat files:300 notes:320 browser:560)");
});

test("a zone on show is never squeezed below what's in it can work in, and a size its part can't have is put right", () => {
  const odd = defaultLayout();
  if (odd.items[1].kind !== "split") throw new Error("the default has a row in the middle");
  odd.items[1].items[1].size = { auto: true }; // Chat can't fit its content: it shares the space instead
  odd.items[1].items[0].size = { px: 40 };
  const { container } = page(odd, { files: "collapsed" });
  expect(zone(container, "chat").style.flex).toBe("1 1 0px");
  expect([zone(container, "chat").style.minWidth, zone(container, "history").style.minWidth]).toEqual(["280px", "160px"]);
  expect(zone(container, "history").style.flex).toBe("0 1 160px");
  expect(zone(container, "files").style.minWidth).toBe(""); // a tab is as slim as a tab
  expect(zone(container, "terminal").style.minHeight).toBe("100px");
});

// The editor over a layout it can change, as the page uses it.
function editor(start = defaultLayout(), select?: string) {
  const seen: Layout[] = [];
  const onClose = vi.fn();
  function Host() {
    const [layout, setLayout] = useState(start);
    seen.push(layout);
    return <LayoutEditor layout={layout} onChange={setLayout} onClose={onClose} select={select} />;
  }
  render(<Host />);
  return { now: () => seen[seen.length - 1], onClose };
}
const mapZone = (name: string) => screen.getByRole("button", { name: `${name} zone` });
const showsSelect = () => screen.getByLabelText("This zone shows") as HTMLSelectElement;

test("the editor maps the zones, and starts on chat", () => {
  editor();
  const map = document.querySelector<HTMLElement>(".layout-map")!;
  expect(within(map).getAllByRole("button").map((b) => b.textContent)).toEqual(["Crew roster", "Workspace", "Chat", "Files", "Notes", "Browser", "Terminal"]);
  expect(mapZone("Chat").getAttribute("aria-pressed")).toBe("true");
  expect(showsSelect().value).toBe("chat");
  expect((screen.getByRole("button", { name: "Remove zone" }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(showsSelect()).getByRole("option", { name: "Nothing (empty)" }) as HTMLOptionElement).disabled).toBe(true);
});

test("pick a zone and change what it shows; a part that's elsewhere trades places", () => {
  const { now } = editor();
  fireEvent.click(mapZone("Files"));
  expect(showsSelect().value).toBe("files");
  fireEvent.change(showsSelect(), { target: { value: "history" } });
  expect(show(now())).toContain("row(files:300 chat history:272 notes:320 browser:560)"); // each takes its size with it
  fireEvent.change(showsSelect(), { target: { value: "" } });
  expect(show(now())).toContain("row(files:300 chat empty:272 notes:320 browser:560)");
  expect(screen.getByText("Workspace", { selector: ".map-chip" })).toBeTruthy(); // listed as not on the page
});

test("drag a zone onto another and they trade places; onto its edge, and it moves in beside it", () => {
  const { now } = editor();
  fireEvent.dragStart(mapZone("Notes"));
  fireEvent.dragOver(mapZone("Chat"));
  expect(mapZone("Chat").className).toContain("drop-into");
  fireEvent.drop(mapZone("Chat"));
  expect(show(now())).toContain("row(history:272 notes:320 files:300 chat browser:560)"); // Chat still takes the leftover space
  expect(mapZone("Notes").getAttribute("aria-pressed")).toBe("true");
  expect(mapZone("Notes").className).not.toContain("drop-");

  // The left edge of the terminal: Notes gets a zone of its own there, and the one it left closes up.
  const box = () => ({ width: 400, height: 100, top: 0, left: 0, right: 400, bottom: 100, x: 0, y: 0, toJSON() {} });
  mapZone("Terminal").getBoundingClientRect = box;
  // (jsdom's drag events don't carry where the pointer is, so it's put on by hand)
  const at = (type: string, clientX: number, clientY: number) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientX, clientY });
  fireEvent.dragStart(mapZone("Notes"));
  fireEvent(mapZone("Terminal"), at("dragover", 20, 50));
  expect(mapZone("Terminal").className).toContain("drop-left");
  fireEvent(mapZone("Terminal"), at("drop", 20, 50));
  expect(show(now())).toBe("col(roster:auto row(history:272 files:300 chat browser:560) row(notes:320 terminal):280)");

  // A part that isn't on the page is dragged on from the list under the map.
  fireEvent.click(mapZone("Files"));
  fireEvent.change(showsSelect(), { target: { value: "" } });
  fireEvent.dragStart(screen.getByText("Files", { selector: ".map-chip" }));
  fireEvent.drop(mapZone("Empty"));
  expect(show(now())).toContain("row(history:272 files:300 chat browser:560)");
});

test("where a drop lands: near an edge is beside, anywhere else is into", () => {
  const box = { left: 100, top: 100, width: 400, height: 200 };
  expect(dropSpot(box, 300, 200)).toBe("into");
  expect([dropSpot(box, 110, 200), dropSpot(box, 490, 200), dropSpot(box, 300, 105), dropSpot(box, 300, 295)]).toEqual(["left", "right", "above", "below"]);
  expect(dropSpot({ ...box, width: 0 }, 0, 0)).toBe("into");
});

test("add a zone beside one, say what goes in it, and remove it again", () => {
  const { now } = editor();
  fireEvent.click(mapZone("Workspace"));
  fireEvent.click(screen.getByRole("button", { name: "Add a zone below" }));
  expect(show(now())).toContain("row(col(history empty):272 chat files:300 notes:320 browser:560)");
  expect(mapZone("Empty").getAttribute("aria-pressed")).toBe("true"); // the new one is picked
  fireEvent.change(showsSelect(), { target: { value: "terminal" } });
  expect(show(now())).toBe("col(roster:auto row(col(history terminal:280):272 chat files:300 notes:320 browser:560) empty:280)"); // the terminal keeps its height; the gap it left stays
  fireEvent.click(screen.getByRole("button", { name: "Remove zone" }));
  expect(show(now())).toBe("col(roster:auto row(history:272 chat files:300 notes:320 browser:560) empty:280)");
  expect(zonesOf(now()).length).toBe(7);
});

test("the roster's bar has no size to choose", () => {
  editor();
  fireEvent.click(mapZone("Crew roster"));
  const size = screen.getByLabelText("Its size") as HTMLSelectElement;
  expect([size.disabled, size.value]).toEqual([true, "auto"]);
  fireEvent.click(mapZone("Terminal"));
  expect((screen.getByLabelText("Its size") as HTMLSelectElement).disabled).toBe(false);
});

test("a zone's size can be switched between fixed and shared", () => {
  const { now } = editor();
  fireEvent.click(mapZone("Workspace"));
  const size = screen.getByLabelText("Its size") as HTMLSelectElement;
  expect(size.value).toBe("px");
  fireEvent.change(size, { target: { value: "grow" } });
  expect(show(now())).toContain("row(history chat files:300 notes:320 browser:560)");
  fireEvent.change(size, { target: { value: "px" } });
  expect(show(now())).toContain("row(history:280 chat"); // nothing on the page to measure here
});

test("reset goes back to the default, and Done or Escape closes it", () => {
  const start = defaultLayout();
  const { now, onClose } = editor(zoneOf(start, "files") ? { ...start, items: [start.items[1]] } : start, "z4");
  expect(mapZone("Files").getAttribute("aria-pressed")).toBe("true"); // opened on the zone asked for
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(show(now())).toBe(show(defaultLayout()));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(2);
});
