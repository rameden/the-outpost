// The one modal dialog: a dimmed backdrop and a panel that owns what every dialog needs.
// Escape closes it (only the top one, when two are open), Tab and Shift-Tab stay inside it,
// focus goes in when it opens and back to whatever opened it when it closes, and clicking the
// backdrop closes it. The look stays with the caller's class names (".dialog" and friends).
//
// An overlay that draws its own box (Settings, Orbit, the maps, a question) gets the same
// behaviour from useModal, on its own element.

import { createElement, useRef, type HTMLAttributes, type ReactNode } from "react";
import { useModal } from "../hooks/useModal.ts";
import { cx } from "../utils/format.ts";

type Props = Omit<HTMLAttributes<HTMLElement>, "onSubmit"> & {
  onClose: () => void;
  as?: "div" | "form" | "aside";
  onSubmit?: (ev: React.FormEvent) => void;
  label?: string;                  // the dialog's name, when there's no heading to point at
  labelledBy?: string;             // the id of its heading
  backdropClass?: string;
  onBackdrop?: () => void;         // a click on the backdrop; closes by default
  children: ReactNode;
};

export function Dialog({ onClose, as = "div", label, labelledBy, backdropClass, onBackdrop, className, children, ...rest }: Props) {
  const box = useRef<HTMLElement>(null);
  useModal(box, { onClose });
  return (
    <>
      <div className={cx("drawer-backdrop", backdropClass)} onClick={onBackdrop ?? onClose} />
      {createElement(as, {
        ...rest, ref: box, className, role: "dialog", "aria-modal": true, tabIndex: -1,
        "aria-label": label, "aria-labelledby": labelledBy,
      }, children)}
    </>
  );
}
