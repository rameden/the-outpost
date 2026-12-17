// The Parts Catalog's parts render under the app's React and keep the keys they promise.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { Button, Dialog, Field, Input, Menu, MenuItem, Stamp, Tabs, Toggle } from "./parts.tsx";

afterEach(cleanup);

test("a button is a typed button with its icon, and square with no words", () => {
  render(<><Button variant="primary" icon="check">Approve and start</Button><Button icon="x" aria-label="Close" /></>);
  const approve = screen.getByRole("button", { name: "Approve and start" });
  expect(approve.getAttribute("type")).toBe("button");
  expect(approve.className).toBe("pc-btn pc-btn--primary");
  expect(approve.querySelector("svg.pc-icon path")?.getAttribute("d")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Close" }).className).toContain("pc-btn--icon");
});

test("a field labels its box, and a toggle its box", () => {
  render(<><Field label="Outpost name" hint="Shown in the top bar"><Input defaultValue="Meltwater" /></Field><Toggle kind="switch" label="Sounds" /></>);
  expect((screen.getByLabelText(/Outpost name/) as HTMLInputElement).value).toBe("Meltwater");
  expect(screen.getByLabelText("Sounds").getAttribute("type")).toBe("checkbox");
});

test("a stamp says its state in words", () => {
  render(<Stamp tone="done">Done</Stamp>);
  expect(screen.getByText("Done")).toBeTruthy();
});

test("tabs move with the arrow keys and Home and End", () => {
  function Page() {
    const [at, setAt] = useState("a");
    return <Tabs label="Views" value={at} onChange={setAt} tabs={[{ id: "a", label: "Plan" }, { id: "b", label: "Log" }, { id: "c", label: "Files" }]} />;
  }
  render(<Page />);
  const plan = screen.getByRole("tab", { name: "Plan" });
  fireEvent.keyDown(plan, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Log" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(plan, { key: "End" });
  expect(screen.getByRole("tab", { name: "Files" }).getAttribute("aria-selected")).toBe("true");
});

test("a dialog takes focus, closes on Escape and gives focus back", () => {
  const onClose = vi.fn();
  function Page() {
    const [open, setOpen] = useState(false);
    return <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && <Dialog title="New ticket" onClose={() => { onClose(); setOpen(false); }}><Input aria-label="Title" /></Dialog>}
    </>;
  }
  render(<Page />);
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  fireEvent.click(opener);
  expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("a menu lists its items as menu items", () => {
  render(<Menu label="Thread"><MenuItem icon="pin">Pin</MenuItem><MenuItem danger icon="trash">Delete</MenuItem></Menu>);
  expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual(["Pin", "Delete"]);
});
