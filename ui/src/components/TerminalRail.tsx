// The terminal's rail: the slim tab it leaves while hidden. Kept apart from Terminal.tsx so the
// page's main script can show it without xterm, which loads only when the terminal is opened.
import { Rail } from "../parts/parts.tsx";
import { useLastLine } from "../hooks/useLastLine.ts";
import type { RailSide } from "./Zones.tsx";

// The slim tab the terminal leaves behind while it's hidden; your shells keep running meanwhile.
// Lying flat along the bottom (or top) it also shows the last line your last terminal printed.
// open: the terminal is showing too (the rail checks more often then).
export function TerminalRail({ onShow, open = false, side = "flat" }: { onShow: () => void; open?: boolean; side?: RailSide }) {
  const peek = useLastLine(open);
  const line = peek?.line ? (peek.ended ? `${peek.line} (ended)` : peek.line) : "";
  return (
    <Rail side={side} icon="terminal" aria-label="Show terminal" onClick={onShow}
      title={`${line ? `Last line: ${line}\n\n` : ""}Show the terminal (Ctrl+\`). Your shells kept running.`}
      label={<>Terminal{line && side === "flat" && <code className="rail-peek">{line}</code>}</>} />
  );
}
