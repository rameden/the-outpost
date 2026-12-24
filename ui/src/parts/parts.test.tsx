// The Parts Catalog's parts render under the app's React and keep the keys they promise.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { Button, CREW_BADGE_MARKS, CrewBadge, CrewBadgeShelf, CrewBar, Dialog, Field, Input, Menu, MenuItem, Stamp, Tabs, Toggle, crewBadgeStep } from "./parts.tsx";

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

test("a crew badge says its name, and shows a pip for each step it has", () => {
  render(<><CrewBadge label="Veteran II" mark={CREW_BADGE_MARKS.veteran} step={2} steps={3} /><CrewBadge label="First Steps" mark={CREW_BADGE_MARKS.first} /><CrewBadge label="On a Roll" mark={CREW_BADGE_MARKS.roll} step={0} steps={3} size={16} /></>);
  const veteran = screen.getByRole("img", { name: "Veteran II" });
  expect([...veteran.querySelectorAll(".pc-crewbadge__pips i")].map((i) => i.hasAttribute("data-on"))).toEqual([true, true, false]);
  expect(veteran.querySelector("svg path")).toBeTruthy();
  expect(screen.getByRole("img", { name: "First Steps" }).querySelector(".pc-crewbadge__pips")).toBeNull();
  const roll = screen.getByRole("img", { name: "On a Roll" });
  expect(roll.className).toBe("pc-crewbadge pc-crewbadge--16 pc-crewbadge--unearned");
  expect(roll.querySelector(".pc-crewbadge__pips")).toBeNull();
});

test("a badge's step is written in numerals, and only once it's earned on a badge with more than one", () => {
  expect([crewBadgeStep(1, 3), crewBadgeStep(3, 3), crewBadgeStep(0, 3), crewBadgeStep(1, 1)]).toEqual(["I", "III", "", ""]);
});

test("there's a drawing for each of the ten badges", () => {
  expect(Object.keys(CREW_BADGE_MARKS).sort()).toEqual(["bythebook", "company", "favourite", "first", "longmarch", "nightwatch", "roll", "secondwind", "travelled", "veteran"]);
});

test("a shelf lists each badge with its step, its note and how it's earned", () => {
  render(<CrewBadgeShelf label="The Scout's badges" items={[
    { id: "veteran", name: "Veteran", mark: CREW_BADGE_MARKS.veteran, step: 2, steps: 3, note: "132 of 500", how: "Finish 25, 100, 500", fresh: true },
    { id: "roll", name: "On a Roll", mark: CREW_BADGE_MARKS.roll, step: 0, steps: 3, note: "3 of 5" },
  ]} />);
  const items = screen.getByRole("list", { name: "The Scout's badges" }).querySelectorAll("li");
  expect(items).toHaveLength(2);
  expect(items[0].querySelector(".pc-crewbadges__name")?.textContent).toBe("VeteranII");
  expect(items[0].querySelector(".pc-crewbadges__note")?.textContent).toBe("132 of 500");
  expect(items[0].getAttribute("title")).toBe("Finish 25, 100, 500");
  expect(items[0].querySelector(".pc-crewbadges__fresh")?.getAttribute("aria-label")).toBe("New");
  expect(screen.getByRole("img", { name: "Veteran II" })).toBeTruthy();
  expect(items[1].className).toContain("pc-crewbadges__item--unearned");
  expect(items[1].querySelector(".pc-crewbadges__step, .pc-crewbadges__fresh")).toBeNull();
});

test("the crew bar counts a member's badges on their card, and marks one with a badge not seen yet", () => {
  const member = { crew: "scout" as const, status: "idle" as const, level: 3, model: "Sonnet", effort: "Medium" };
  const { container } = render(<CrewBar opened members={[
    { ...member, id: "scout", name: "Scout", badges: { count: 4, mark: CREW_BADGE_MARKS.roll, label: "4 badges, newest On a Roll" }, fresh: true, tools: <button>Edit</button> },
    { ...member, id: "scribe", name: "Scribe", badges: { count: 0 } },
  ]} />);
  const [scout, scribe] = [...container.querySelectorAll(".pc-crewbar__member")];
  const badges = scout.querySelector(".pc-crewbar__badges");
  expect(badges?.textContent).toBe("4");
  expect(badges?.getAttribute("title")).toBe("4 badges, newest On a Roll");
  expect(badges?.querySelector("svg path")).toBeTruthy();
  expect(scout.hasAttribute("data-fresh")).toBe(true);
  // Edit comes last on the name's line, after the badges.
  expect(scout.querySelector(".pc-crewbar__name")?.lastElementChild?.textContent).toBe("Edit");
  expect(scribe.querySelector(".pc-crewbar__badges")).toBeNull();
  expect(scribe.hasAttribute("data-fresh")).toBe(false);
});
