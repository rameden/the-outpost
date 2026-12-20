// Choices under a reply, as rows: a plain choice and design options, picking one, answering another
// way or asking for a tweak, and the card once the conversation has moved on.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ChoicesCard } from "./ChoicesCard.tsx";
import type { ChoicesOffer } from "../../../src/shared/choices.ts";

const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const out = "camp/agents/artificer/outputs/files-view";
const design: ChoicesOffer = {
  id: "o1", kind: "design", title: "Files view", who: "artificer",
  choices: [
    { label: "Flat list", detail: "GitHub Desktop's layout.", tradeoff: "Deep folders are hard to scan.", picture: `${out}/a.png`, page: `${out}/a.html` },
    { label: "Folder tree", detail: "A tree beside a split diff.", picture: `${out}/b.png` },
    { label: "Review", detail: "Viewed ticks and notes.", picture: `${out}/c.png` },
  ],
};
const plain: ChoicesOffer = {
  id: "o2", kind: "choice",
  choices: [
    { label: "Switch the model", detail: "Pick another in Settings, then I send the brief again.", pick: true },
    { label: "Send the Artificer", detail: "HTML mockups with the app's styles.", tradeoff: "Slower." },
    { label: "Skip it", detail: "I describe three layouts in words." },
  ],
};
const rows = () => [...document.querySelectorAll(".choices-row")] as HTMLElement[];

test("a plain choice: a row each with Go with this, the pick marked, and no pictures", () => {
  render(<ChoicesCard expId="run1" offer={plain} />);
  expect(screen.getByText("Pick one")).toBeTruthy();
  expect(screen.getByText("3 options")).toBeTruthy();
  expect(rows()).toHaveLength(3);
  expect(within(rows()[0]).getByText("Recommended")).toBeTruthy();
  expect(within(rows()[1]).queryByText("Recommended")).toBeNull();
  expect(rows()[1].textContent).toContain("Slower.");
  expect(screen.getAllByRole("button", { name: "Go with this" })).toHaveLength(3);
  expect(screen.queryByRole("button", { name: "Tweak" })).toBeNull();
  expect(document.querySelector("img")).toBeNull();
});

test("Go with this replies in the conversation naming the choice, and the card says which was picked", async () => {
  render(<ChoicesCard expId="run1" offer={plain} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Go with this" })[1]);
  await waitFor(() => expect(screen.getByText("Picked B")).toBeTruthy());
  expect(posts).toHaveLength(1);
  expect(posts[0].path).toContain("/api/send");
  expect(posts[0].body).toEqual({ text: 'Go with option B, "Send the Artificer".', replyTo: "run1" });
  expect(screen.queryByRole("button", { name: "Go with this" })).toBeNull();
  expect(within(rows()[1]).getByText("Picked")).toBeTruthy();
});

test("Something else sends an answer of your own", async () => {
  render(<ChoicesCard expId="run1" offer={plain} />);
  fireEvent.click(screen.getByRole("button", { name: "Something else" }));
  const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true); // nothing typed yet
  fireEvent.change(screen.getByLabelText("What would you rather do?"), { target: { value: "try Gemini" } });
  fireEvent.click(send);
  await waitFor(() => expect(screen.getByText("Answered another way")).toBeTruthy());
  expect(posts[0].body.text).toBe("None of those options: try Gemini");
});

test("design options: each row has its picture, Build this, Tweak and its mockup if there is one", () => {
  render(<ChoicesCard expId="run1" offer={design} />);
  expect(screen.getByText("Pick a design · Files view")).toBeTruthy();
  expect(screen.getByText(/3 options · /)).toBeTruthy();
  expect(within(rows()[0]).getByRole("button", { name: /Open option A, Flat list/ })).toBeTruthy();
  expect(within(rows()[0]).getByRole("button", { name: "Mockup" })).toBeTruthy();
  expect(within(rows()[1]).queryByRole("button", { name: "Mockup" })).toBeNull();
  expect(screen.getAllByRole("button", { name: "Build this" })).toHaveLength(3);
  expect(screen.getAllByRole("button", { name: "Tweak" })).toHaveLength(3);
});

test("Build this names the option and its files", async () => {
  render(<ChoicesCard expId="run1" offer={design} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Build this" })[1]);
  await waitFor(() => expect(screen.getByText("Picked B")).toBeTruthy());
  expect(posts[0].body.text).toMatch(/^Build option B of the Files view options, "Folder tree"\. Its mockup: camp\/agents\/artificer\/outputs\/files-view\/b\.png\./);
});

test("Tweak asks about that option, Tweak all about all of them", async () => {
  render(<ChoicesCard expId="run1" offer={design} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Tweak" })[0]);
  fireEvent.change(screen.getByLabelText("What should change in A?"), { target: { value: "with B's tree" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask for the tweak" }));
  await waitFor(() => expect(screen.getByText("Tweak asked for")).toBeTruthy());
  expect(posts[0].body.text).toMatch(/^Tweak option A of the Files view options, "Flat list" \(.*a\.html.*\): with B's tree\n/);
  cleanup();
  posts.length = 0;
  render(<ChoicesCard expId="run1" offer={design} />);
  fireEvent.click(screen.getByRole("button", { name: "Tweak all" }));
  fireEvent.change(screen.getByLabelText("What should change in all of them?"), { target: { value: "darker" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask for the tweak" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body.text).toMatch(/^Tweak all the Files view options: darker/);
});

test("once the conversation has moved on it's a record: what became of them, and nothing left to press but the files", () => {
  render(<ChoicesCard expId="run1" offer={design} then={{ picked: "C" }} />);
  expect(screen.getByText("Picked C")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Build this" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Tweak all" })).toBeNull();
  expect(screen.getByRole("button", { name: "Mockup" })).toBeTruthy();
  expect(rows()[0].classList.contains("choices-row--off")).toBe(true);
  expect(rows()[2].classList.contains("choices-row--off")).toBe(false);
  cleanup();
  render(<ChoicesCard expId="run1" offer={plain} then={{ moved: true }} />);
  expect(screen.getByText("Not picked")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Something else" })).toBeNull();
});
