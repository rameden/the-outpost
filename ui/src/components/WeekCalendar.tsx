// Your week on Home: when Google Calendar is linked (Settings → Connectors), seven days, Monday to
// Sunday, at the top of the page, from the calendars ticked in its Calendars menu (until you tick
// any, the ones ticked in Google Calendar). It only reads: an event with a Google Calendar link
// opens there, ‹ › step a week either way, and clicking a day opens it large, every event in full.
//
// What an event says was written by whoever made it, so it's shown as plain text and nothing else.

import { useEffect, useMemo, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { invalidate, setCached, useCached } from "../services/cache.service.ts";
import { cx, date, shortDate, timeOfDay, weekday } from "../utils/format.ts";
import type { CalendarWeek, WeekCalendars, WeekEvent } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { Dialog } from "./Dialog.tsx";
import { usePopover } from "../hooks/usePopover.ts";
import { Bone, Skeleton } from "./Skeleton.tsx";

const DAY = 86_400_000;
// Midnight on the Monday of the week `d` is in, by the clock here.
export function weekStart(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const time = (iso: string) => timeOfDay(iso);
const answerText = (a: string | null) => a === "needsAction" ? "Not answered yet" : a === "tentative" ? "Maybe" : a === "declined" ? "Declined" : "";

// Which of the week's days an event shows on: an all-day one on each day it covers (Google's end
// date is the day after), a timed one on each day it reaches into.
export function daysOf(e: WeekEvent, days: Date[]): string[] {
  const keys = days.map(dayKey);
  if (e.allDay) return keys.filter((k) => k >= e.start && k < (e.end > e.start ? e.end : `${e.start}~`));
  const s = new Date(e.start).getTime(), end = Math.max(new Date(e.end).getTime(), s + 1);
  return days.filter((d) => d.getTime() < end && d.getTime() + DAY > s).map(dayKey);
}

// The Calendars menu: tick the calendars the week shows. Each tick is saved at once.
function CalendarPicker() {
  const { open, setOpen, box } = usePopover();
  // The list is kept from the last time the menu was open, and asked for again as it opens.
  // Each tick's answer is the list as it now is; the weeks kept are read again.
  const { data, error: readError } = useCached<WeekCalendars>(open ? "/api/gcal/calendars" : null);
  const [saveError, setSaveError] = useState("");
  const list = data ?? null;
  const error = saveError || (list ? "" : readError);
  const save = async (ids: string[] | null) => {
    setSaveError("");
    try { setCached("/api/gcal/calendars", await api<WeekCalendars>("/api/gcal/calendars", { ids })); invalidate("/api/gcal/week"); }
    catch (e) { setSaveError(errorText(e)); }
  };
  const shown = list?.calendars.filter((c) => c.shown).map((c) => c.id) ?? [];
  return (
    <span className="home-week-cals" ref={box}>
      <button type="button" className="btn small" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>Calendars</button>
      {open && (
        <div className="popover home-week-cals-menu" role="group" aria-label="Calendars the week shows">
          {error && <div className="meta bad" role="alert">{error}</div>}
          {!list ? !error && <Skeleton label="Reading your calendars"><Bone w="80%" /><Bone w="65%" /><Bone w="72%" /></Skeleton> : <>
            {list.calendars.map((c) => (
              <label key={c.id} className="home-week-cal">
                <input type="checkbox" checked={c.shown}
                  onChange={(ev) => void save(ev.target.checked ? [...shown, c.id] : shown.filter((id) => id !== c.id))} />
                <span>{c.name}</span>{c.primary && <span className="meta">yours</span>}
              </label>
            ))}
            <div className="meta home-week-cals-foot">
              {list.picked
                ? <button type="button" className="linkish" onClick={() => void save(null)}>Show what Google Calendar shows</button>
                : "Showing the calendars ticked in Google Calendar."}
            </div>
          </>}
        </div>
      )}
    </span>
  );
}

export function WeekCalendar({ now = new Date() }: { now?: Date }) {
  const [offset, setOffset] = useState(0); // weeks from this one
  const [opened, setOpened] = useState<string | null>(null); // the day shown large, by its key
  const today = dayKey(now); // so a new Date each render doesn't fetch again; a new day does
  const start = useMemo(() => addDays(weekStart(new Date(`${today}T00:00:00`)), offset * 7), [today, offset]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(start, i)), [start]);

  // Each week is kept once read, so Home shows it at once and asks Google again behind it.
  const { data, error } = useCached<CalendarWeek>(`/api/gcal/week?from=${encodeURIComponent(start.toISOString())}`);
  const week = data ?? null;

  const byDay = useMemo(() => {
    const m = new Map<string, WeekEvent[]>(days.map((d) => [dayKey(d), []]));
    for (const e of week?.events ?? []) for (const k of daysOf(e, days)) m.get(k)?.push(e);
    for (const list of m.values()) list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
    return m;
  }, [week, days]);

  const last = days[6];
  const span = start.getFullYear() === last.getFullYear() ? `${shortDate(start)} – ${shortDate(last)}` : `${date(start)} – ${date(last)}`;

  return (
    <section aria-label="Your week">
      <div className="home-week-head">
        <div className="section-label">{offset === 0 ? "This week" : offset === 1 ? "Next week" : offset === -1 ? "Last week" : "Week"} · {span}</div>
        <div className="home-week-nav">
          <CalendarPicker />
          <button type="button" className="btn small" aria-label="The week before" onClick={() => setOffset((o) => o - 1)}>‹</button>
          {offset !== 0 && <button type="button" className="btn small" onClick={() => setOffset(0)}>This week</button>}
          <button type="button" className="btn small" aria-label="The week after" onClick={() => setOffset((o) => o + 1)}>›</button>
        </div>
      </div>
      {error && !week ? <div className="meta bad" role="alert">{error}</div> : (
        <>
        {error && <div className="meta bad" role="alert">{error} This is the week as it was last read.</div>}
        <ol className="home-week">
          {days.map((d) => {
            const k = dayKey(d), list = byDay.get(k) ?? [];
            return (
              <li key={k} className={cx("home-week-day", k === today && "today", k < today && "past")} aria-current={k === today ? "date" : undefined}>
                {/* The date is the button; it stretches over the whole card, under the event links. */}
                <button type="button" className="home-week-date" aria-label={`Open ${weekday(d)} ${date(d)}`}
                  aria-haspopup="dialog" onClick={() => setOpened(k)}>
                  <span>{weekday(d, true)}</span><b>{d.getDate()}</b>
                </button>
                {!week ? <Skeleton label={`Reading ${weekday(d)}`}><Bone w="90%" /><Bone w="70%" /></Skeleton> : list.length === 0 ? <span className="meta home-week-free">Free</span> : (
                  <ul className="home-week-events">
                    {list.map((e) => {
                      const label = <>{!e.allDay && <span className="home-week-time">{time(e.start)}</span>}<span className="home-week-title">{e.title}</span></>;
                      const title = [e.title, e.allDay ? "All day" : `${time(e.start)}–${time(e.end)}`, e.location, answerText(e.answer)].filter(Boolean).join(" · ");
                      return (
                        <li key={`${e.id}:${k}`} className={cx("home-week-event", e.allDay && "all-day", e.answer && `answer-${e.answer}`)} title={title}>
                          {e.url ? <a href={e.url} target="_blank" rel="noopener noreferrer">{label}</a> : <span>{label}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
        </>
      )}
      {week?.more && <div className="meta">There's more this week than fits here: open Google Calendar for the rest.</div>}
      {opened && <DayDialog day={days.find((d) => dayKey(d) === opened) ?? new Date(`${opened}T00:00:00`)} today={today}
        events={week ? byDay.get(opened) ?? [] : null} onClose={() => setOpened(null)} />}
    </section>
  );
}

// One day, large: each event with its whole title, its times, where, and whether you've answered.
function DayDialog({ day, today, events, onClose }: { day: Date; today: string; events: WeekEvent[] | null; onClose: () => void }) {
  const k = dayKey(day);
  const span = (e: WeekEvent) => {
    if (e.allDay) return "All day";
    const s = new Date(e.start), end = new Date(e.end);
    // A timed event that began before this day or runs past it says so, rather than a bare time.
    const from = dayKey(s) < k ? "Before" : time(e.start), to = dayKey(end) > k && end.getTime() !== addDays(day, 1).getTime() ? "after" : time(e.end);
    return `${from} – ${to}`;
  };
  return (
    <Dialog className="dialog home-day" labelledBy="home-day-title" onClose={onClose}>
      <div className="home-day-head">
        <h2 id="home-day-title" className={cx(k === today && "today")}>
          <span>{weekday(day)}</span>
          <b>{date(day)}</b>
        </h2>
        <button type="button" className="btn small" data-autofocus onClick={onClose} aria-label="Close">✕</button>
      </div>
      {!events ? <Skeleton label="Reading the day"><Bone w="85%" h="40px" /><Bone w="70%" h="40px" /></Skeleton> : events.length === 0 ? <p className="meta home-day-free">Nothing on. A free day.</p> : (
        <ul className="home-day-events">
          {events.map((e) => {
            const answer = answerText(e.answer);
            return (
              <li key={e.id} className={cx("home-day-event", e.allDay && "all-day", e.answer && `answer-${e.answer}`)}>
                <span className="home-day-time">{span(e)}</span>
                <div className="home-day-body">
                  <div className="home-day-title">{e.title}</div>
                  {(e.location || answer) && <div className="meta">{[e.location, answer].filter(Boolean).join(" · ")}</div>}
                </div>
                {e.url && <a className="home-day-out" href={e.url} target="_blank" rel="noopener noreferrer" title="Open in Google Calendar" aria-label={`Open ${e.title} in Google Calendar`}><Icon name="link" /></a>}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
