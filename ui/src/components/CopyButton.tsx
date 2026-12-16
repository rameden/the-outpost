// A small copy control: the copy icon on the catalog's quiet Button, which turns to a tick and says
// "Copied" for a moment once the text is on the clipboard. The same look and feedback as Notes and
// Tickets use.

import { useEffect, useRef, useState } from "react";
import { Button } from "../parts/parts.tsx";

export function CopyButton({ text, label, title, className }: {
  text: string | (() => string); // what's copied (a function: read only when pressed)
  label: string; // its aria-label, e.g. "Copy the code"
  title?: string;
  className?: string; // where it sits (the corner of a code block)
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
  return <Button variant="quiet" small icon={copied ? "check" : "copy"} className={className} aria-label={copied ? "Copied" : label} title={title ?? label} onClick={copy} />;
}
