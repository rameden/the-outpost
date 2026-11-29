// The terminal's rail: the slim tab it leaves while hidden. Kept apart from Terminal.tsx so the
// page's main script can show it without xterm, which loads only when the terminal is opened.
import { useEffect, useState } from "react";
import { api, storeGet } from "../services/api.service.ts";
import { Icon } from "./bits.tsx";
import type { TerminalInfo } from "../types/camp.ts";

// The last line your last terminal printed: checked every 2 seconds while the terminal is open,
// every 15 while it's hidden (and when you come back to the page). Null when there's no terminal to show.
export const PEEK_OPEN = 2000;
export const PEEK_CLOSED = 15000;
function useLastLine(open: boolean): { line: string; ended: boolean } | null {
  const [peek, setPeek] = useState<{ line: string; ended: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    const check = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const { terminals } = await api<{ terminals: TerminalInfo[] }>("/api/term");
        const chosen = storeGet("camp-term-tab");
        const t = terminals.find((x) => x.id === chosen) ?? terminals.at(-1);
        if (live) setPeek(t ? { line: t.last, ended: t.exited !== null } : null);
      } catch { /* the camp is restarting: keep what's shown */ }
    };
    void check();
    const timer = setInterval(check, open ? PEEK_OPEN : PEEK_CLOSED);
    const back = () => { void check(); };
    document.addEventListener("visibilitychange", back);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [open]);
  return peek;
}

// The slim tab the terminal leaves behind while it's hidden; your shells keep running meanwhile.
// Along the bottom (or top) it also shows the last line your last terminal printed.
// open: the terminal is showing too (the rail checks more often then).
export function TerminalRail({ onShow, open = false }: { onShow: () => void; open?: boolean }) {
  const peek = useLastLine(open);
  const line = peek?.line ? (peek.ended ? `${peek.line} (ended)` : peek.line) : "";
  return (
    <button type="button" className="zone-rail" aria-label="Show terminal" onClick={onShow}
      title={`${line ? `Last line: ${line}\n\n` : ""}Show the terminal (Ctrl+\`). Your shells kept running.`}>
      <Icon name="terminal" /><span>Terminal</span>
      {line && <code className="rail-peek">{line}</code>}
    </button>
  );
}
