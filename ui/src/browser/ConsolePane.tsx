// The devtools' Console: what the front tab's page logged, newest at the foot, and a line at the
// bottom that runs JavaScript in the page (as a real browser's console does: await works, and
// what it gives is logged). Errors and warnings stand out; the same line again and again shows
// once with a count; an uncaught error opens to its stack. Filter by level and by text, or clear.

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { BrowserConsoleLine } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { clearDevtools, evaluate } from "../services/browser.service.ts";
import { errorText } from "../services/api.service.ts";
import { cx } from "../utils/format.ts";
import { filterLines, foldRepeats, LEVELS, shortSource, type ConsoleLine, type Level } from "./devtools.ts";

const HISTORY_KEPT = 50;
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export function ConsolePane({ tab, lines, locked, onError }: { tab: string; lines: ConsoleLine[]; locked: boolean; onError: (e: unknown) => void }) {
  const [levels, setLevels] = useState<ReadonlySet<Level>>(() => new Set(LEVELS.map((l) => l.level)));
  const [text, setText] = useState("");
  const toggle = (level: Level) => setLevels((was) => { const next = new Set(was); if (next.has(level)) next.delete(level); else next.add(level); return next; });
  const counts = useMemo(() => {
    const c: Record<Level, number> = { error: 0, warn: 0, info: 0, log: 0, debug: 0 };
    for (const l of lines) if (l.kind !== "input" && l.kind !== "result") c[l.level]++;
    return c;
  }, [lines]);
  const shown = useMemo(() => foldRepeats(filterLines(lines, levels, text)), [lines, levels, text]);
  const hidden = lines.length - shown.reduce((n, f) => n + f.count, 0);

  // The list stays at its foot as lines come, unless you've scrolled up to read.
  const list = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useLayoutEffect(() => { const el = list.current; if (el && stuck.current) el.scrollTop = el.scrollHeight; }, [shown]);

  const clear = async () => { try { await clearDevtools(tab, "console"); } catch (e) { onError(e); } };

  // The line that runs JS in the page. Enter runs it (Shift+Enter for a new line); the arrows go
  // back through what you ran.
  const [code, setCode] = useState("");
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState("");
  const history = useRef<string[]>([]);
  const back = useRef(-1); // how far back in history; -1: what you're typing
  const run = async () => {
    const expression = code.trim();
    if (!expression || running) return;
    setRunning(true); setProblem("");
    history.current = [...history.current.filter((h) => h !== expression), expression].slice(-HISTORY_KEPT);
    back.current = -1;
    stuck.current = true;
    try { await evaluate(tab, expression); setCode(""); }
    catch (e) { setProblem(errorText(e)); }
    finally { setRunning(false); }
  };
  const prompt = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void run(); return; }
    const h = history.current;
    const atTop = e.currentTarget.selectionStart === 0 || !code.includes("\n");
    if (e.key === "ArrowUp" && h.length && atTop) {
      e.preventDefault();
      back.current = Math.min(h.length - 1, back.current + 1);
      setCode(h[h.length - 1 - back.current]);
    } else if (e.key === "ArrowDown" && back.current >= 0 && !code.includes("\n")) {
      e.preventDefault();
      back.current -= 1;
      setCode(back.current >= 0 ? h[h.length - 1 - back.current] : "");
    }
  };

  return (
    <div className="devtools-console">
      <div className="devtools-bar">
        <button type="button" className="hist-icon" aria-label="Clear the console" title="Clear the console" onClick={() => void clear()}><Icon name="trash" /></button>
        <input className="devtools-filter" type="search" aria-label="Filter the console" placeholder="Filter" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        <div className="devtools-chips" role="group" aria-label="Levels">
          {LEVELS.map(({ level, label }) => (
            <button key={level} type="button" className={cx("devtools-chip", level)} aria-pressed={levels.has(level)} onClick={() => toggle(level)}>
              {label}{counts[level] > 0 && <span className="devtools-chip-n">{counts[level]}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="devtools-lines" ref={list} role="log" aria-label="Console" aria-live="off"
        onScroll={(e) => { const el = e.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8; }}>
        {shown.map(({ line, count, key }) => <ConsoleRow key={key} line={line} count={count} />)}
        {!shown.length && <div className="devtools-empty">{lines.length ? "No lines match the filter." : "Nothing logged yet."}</div>}
        {hidden > 0 && shown.length > 0 && <div className="devtools-hidden">{hidden} hidden by the filter</div>}
      </div>
      <div className={cx("devtools-prompt", locked && "locked")}>
        <span className="devtools-caret" aria-hidden="true">›</span>
        <textarea rows={1} aria-label="Run JavaScript in the page" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={code} disabled={locked}
          placeholder={locked ? "Someone else is using this page: take over to run anything in it." : "Run JavaScript in the page (Enter)"}
          aria-busy={running || undefined} aria-invalid={!!problem || undefined}
          onChange={(e) => { setCode(e.target.value); back.current = -1; }} onKeyDown={prompt} />
      </div>
      {problem && <div className="form-error devtools-problem" role="alert">{problem}</div>}
    </div>
  );
}

function ConsoleRow({ line, count }: { line: BrowserConsoleLine; count: number }) {
  const [open, setOpen] = useState(false);
  const mark = line.kind === "input" ? "›" : line.kind === "result" ? "‹" : line.level === "error" ? "✕" : line.level === "warn" ? "!" : "";
  return (
    <div className={cx("devtools-line", line.level, line.kind)} data-level={line.level}>
      <span className="devtools-mark" aria-hidden="true">{mark}</span>
      {count > 1 && <span className="devtools-repeat" aria-label={`${count} times`}>{count}</span>}
      <div className="devtools-text">
        {line.stack
          ? <>
              <button type="button" className="devtools-open" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                <Icon name={open ? "chevron" : "chevronRight"} /><span>{line.text}</span>
              </button>
              {open && <pre className="devtools-stack">{line.stack}</pre>}
            </>
          : <span>{line.text}</span>}
      </div>
      <span className="devtools-where">
        {line.source && <span className="devtools-source" title={line.source}>{shortSource(line.source)}</span>}
        <time dateTime={new Date(line.at).toISOString()}>{time(line.at)}</time>
      </span>
    </div>
  );
}
