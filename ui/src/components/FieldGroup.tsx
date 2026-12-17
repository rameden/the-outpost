// A named group in a form that isn't one box: a row of swatches, a list of ticks, a set of rows.
// It's drawn as the catalog's Field is (the same label and hint), with the group's name for a
// screen reader, since a Field's label can only name one Input, Select or TextArea.

import type { ReactNode } from "react";
import { cx } from "../utils/format.ts";

export function FieldGroup({ label, name, hint, className, children }: {
  label: ReactNode;
  name?: string;      // what a screen reader calls the group, when the label isn't plain words
  hint?: ReactNode;   // one line under the label, before what's in the group
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cx("pc-field", "field-group", className)} role="group" aria-label={name ?? (typeof label === "string" ? label : undefined)}>
      <span className="pc-field__top"><span className="pc-label">{label}</span></span>
      {hint && <span className="pc-hint">{hint}</span>}
      {children}
    </div>
  );
}
