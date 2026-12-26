// What a conversation's deletion takes with it: uploads that can't be told to be only its own are said to stay.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { Footprint } from "../types/camp.ts";
import { FootprintList } from "./Footprint.tsx";

afterEach(cleanup);
const none: Footprint = { worktrees: [], files: [], uploads: [], records: 0 } as unknown as Footprint;

test("why some uploads stay is said beside what goes, and in place of 'nothing else'", () => {
  const why = "Outpost can't tell whether some uploads are unused, so it keeps them: a file is damaged.";
  expect(render(<FootprintList f={none} />).container.textContent).toBe("It left nothing else behind.");
  expect(render(<FootprintList f={{ ...none, unsure: why }} />).container.textContent).toBe(why);
  const both = render(<FootprintList f={{ ...none, records: 2, unsure: why }} />).container.textContent!;
  expect(both).toContain("2 records of its runs");
  expect(both).toContain(why);
});

test("files it made that have changed since are said to stay, beside what goes or alone", () => {
  expect(render(<FootprintList f={{ ...none, changed: 1 }} />).container.textContent).toBe("1 file it made has changed since and stays.");
  const both = render(<FootprintList f={{ ...none, records: 2, changed: 3 }} />).container.textContent!;
  expect(both).toContain("2 records of its runs");
  expect(both).toContain("3 files it made have changed since and stay.");
});
