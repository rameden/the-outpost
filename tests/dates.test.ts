// Dates a person reads: day / month / year, built by hand so the machine's locale can't turn them round.
import { test } from "node:test";
import assert from "node:assert/strict";
import { date, dateTime, dayOrText, shortDate, timeOfDay, weekday, weekRange } from "../src/dates.ts";

// 5 November: the day and the month differ, so the order shows.
const fifth = new Date(2026, 10, 5, 21, 44, 37);

test("a date reads day, month, year", () => {
  assert.equal(date(fifth), "05/11/2026");
  assert.equal(date(new Date(2026, 10, 28, 9, 0)), "28/11/2026");
  assert.equal(date("2026-11-05"), "05/11/2026"); // a bare day is that day here, not midnight in London
  assert.equal(date(fifth.getTime()), "05/11/2026");
  assert.equal(date(fifth.toISOString()), "05/11/2026");
  assert.equal(dayOrText("2026-10-06"), "06/10/2026");
  assert.equal(dayOrText("last spring"), "last spring");
});

test("a date and time keeps the 12-hour clock, without seconds", () => {
  assert.equal(dateTime(fifth), "05/11/2026, 9:44 PM");
  assert.equal(dateTime(new Date(2026, 0, 2, 0, 5)), "02/01/2026, 12:05 AM");
  assert.equal(dateTime(new Date(2026, 0, 2, 12, 0)), "02/01/2026, 12:00 PM");
  assert.equal(timeOfDay(new Date(2026, 0, 2, 9, 7)), "9:07 AM");
});

test("the short date leaves the year off", () => {
  assert.equal(shortDate(fifth), "05/11");
  assert.equal(weekday(fifth), "Thursday");
  assert.equal(weekday(fifth, true), "Thu");
});

test("a week runs Monday to Sunday", () => {
  assert.equal(weekRange("2026-11-09"), "09/11 to 15/11/2026");
  assert.equal(weekRange("2026-11-09", false), "09/11 to 15/11");
  assert.equal(weekRange("2026-12-28"), "28/12 to 03/01/2027");
});
