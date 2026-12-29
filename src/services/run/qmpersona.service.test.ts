// What the Quartermaster is told about writing a plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PERSONA } from "./qmpersona.service.ts";

test("a plan that changes code says where, and names what is outside the request's area", () => {
  // MP-910, 12/23/2026: Storybook config, package.json, the lockfile and a shared strings file were
  // never on the plan card, and each took a correction mid-run.
  const line = PERSONA.split("\n").findIndex((l) => l.includes('A plan that changes code says where'));
  assert.ok(line > 0);
  const told = PERSONA.split("\n").slice(line, line + 3).join(" ");
  assert.match(told, /folders it expects to change/);
  for (const outside of ["shared package", "config", "lockfile", "translations"]) assert.ok(told.includes(outside), outside);
  assert.match(told, /stop and report/);
});
