// Signing in: the page's key is kept across starts, and a sign-in code is good once and lapses.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("signin");

const { campToken, newSignInCode, takeSignInCode } = await import("./signin.service.ts");

test("the key is made once, kept on file, and used again on the next start", () => {
  delete process.env.CAMP_NEW_TOKEN;
  const first = campToken();
  assert.match(first, /^[0-9a-f]{48}$/);
  assert.equal(readFileSync("camp/.token", "utf8").trim(), first);
  assert.equal(campToken(), first);
});

test("CAMP_NEW_TOKEN=1 makes a new key, and a file that isn't a key is replaced", () => {
  delete process.env.CAMP_NEW_TOKEN;
  const first = campToken();
  process.env.CAMP_NEW_TOKEN = "1";
  const second = campToken();
  delete process.env.CAMP_NEW_TOKEN;
  assert.notEqual(second, first);
  assert.equal(campToken(), second);
  writeFileSync("camp/.token", "not a key\n");
  const third = campToken();
  assert.match(third, /^[0-9a-f]{48}$/);
  assert.ok(existsSync("camp/.token"));
  assert.equal(readFileSync("camp/.token", "utf8").trim(), third);
});

test("a sign-in code is good once", () => {
  const code = newSignInCode();
  assert.equal(takeSignInCode(code), true);
  assert.equal(takeSignInCode(code), false);
  assert.equal(takeSignInCode("never-made"), false);
});

test("a code made to last ten minutes lapses after ten minutes, and isn't good afterwards either", () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-01T10:00:00Z") });
  try {
    const inTime = newSignInCode(10);
    const late = newSignInCode(10);
    mock.timers.tick(9 * 60_000);
    assert.equal(takeSignInCode(inTime), true);
    mock.timers.tick(2 * 60_000);
    assert.equal(takeSignInCode(late), false);
    mock.timers.setTime(Date.parse("2026-03-01T10:00:00Z"));
    assert.equal(takeSignInCode(late), false); // trying it took it away
  } finally { mock.timers.reset(); }
});

test("only the newest twenty unused codes are kept", () => {
  const codes = Array.from({ length: 21 }, () => newSignInCode());
  assert.equal(takeSignInCode(codes[0]), false);
  assert.equal(takeSignInCode(codes[1]), true);
  assert.equal(takeSignInCode(codes[20]), true);
});
