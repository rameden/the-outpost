// The terminal's rail: the slim tab it leaves while hidden. Kept apart from Terminal.tsx so the
// page's main script can show it without xterm, which loads only when the terminal is opened.
import { Icon } from "./bits.tsx";
import { useLastLine } from "../hooks/useLastLine.ts";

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
