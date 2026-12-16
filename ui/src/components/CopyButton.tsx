// A small copy control: the copy icon, which turns to a tick and says "Copied" for a moment
// once the text is on the clipboard. The same look and feedback as Notes and Tickets use.

import { useEffect, useRef, useState } from "react";
import { Icon } from "./bits.tsx";

export function CopyButton({ text, label, title, className = "icon-btn" }: {
  text: string | (() => string); // what's copied (a function: read only when pressed)
  label: string; // its aria-label, e.g. "Copy the code"
  title?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(typeof text === "function" ? text() : text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch { /* no clipboard here: select and copy by hand */ }
  }
  return (
    <button type="button" className={className} aria-label={copied ? "Copied" : label} title={title ?? label} onClick={copy}>
      <Icon name={copied ? "check" : "copy"} />
    </button>
  );
}
