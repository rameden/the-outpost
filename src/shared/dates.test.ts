// Dates a person reads: month / day / year, built by hand so the machine's locale can't turn them round.
import { test } from "node:test";
import assert from "node:assert/strict";
import { date, dateTime, dayOrText, shortDate, timeOfDay, weekday, weekRange } from "./dates.ts";

// 5 November: the day and the month differ, so the order shows.
const fifth = new Date(2026, 10, 5, 21, 44, 37);

test("a date reads month, day, year", () => {
  assert.equal(date(fifth), "11/05/2026");
  assert.equal(date(new Date(2026, 10, 28, 9, 0)), "11/28/2026");
  assert.equal(date("2026-11-05"), "11/05/2026"); // a bare day is that day here, not midnight in London
  assert.equal(date(fifth.getTime()), "11/05/2026");
  assert.equal(date(fifth.toISOString()), "11/05/2026");
  assert.equal(dayOrText("2026-10-06"), "10/06/2026");
  assert.equal(dayOrText("last spring"), "last spring");
});

test("a date and time keeps the 12-hour clock, without seconds", () => {
  assert.equal(dateTime(fifth), "11/05/2026, 9:44 PM");
  assert.equal(dateTime(new Date(2026, 0, 2, 0, 5)), "01/02/2026, 12:05 AM");
  assert.equal(dateTime(new Date(2026, 0, 2, 12, 0)), "01/02/2026, 12:00 PM");
  assert.equal(timeOfDay(new Date(2026, 0, 2, 9, 7)), "9:07 AM");
});

test("the short date leaves the year off", () => {
  assert.equal(shortDate(fifth), "11/05");
  assert.equal(weekday(fifth), "Thursday");
  assert.equal(weekday(fifth, true), "Thu");
});

test("a week runs Monday to Sunday", () => {
  assert.equal(weekRange("2026-11-09"), "11/09 to 11/15/2026");
  assert.equal(weekRange("2026-11-09", false), "11/09 to 11/15");
  assert.equal(weekRange("2026-12-28"), "12/28 to 01/03/2027");
});
