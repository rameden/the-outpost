// The one modal dialog. Escape closes it (only the top one, when two are open), Tab and Shift-Tab
// stay inside it, focus goes in when it opens and back to whatever opened it when it closes, and
// clicking the backdrop closes it. All of that is the page's one stack, hooks/useModal.ts, which
// the full-screen views (Settings, Orbit, the maps) and the Parts Catalog's modals are on too.
//
// Given a title, it's the catalog's Dialog: a numbered head with Close, the body, and the actions at
// the foot. Without one it's the box the caller draws with its own class names (".dialog" and
// friends), until that caller moves to the part.

import { createElement, forwardRef, useMemo, useRef, type HTMLAttributes, type ReactNode, type RefObject } from "react";
import { Dialog as PartDialog } from "../parts/parts.tsx";
import { useModal, type ModalOptions } from "../hooks/useModal.ts";
import { cx } from "../utils/format.ts";

type BoxProps = Omit<HTMLAttributes<HTMLElement>, "onSubmit" | "title"> & {
  title?: undefined;
  onClose: () => void;
  as?: "div" | "form" | "aside";
  onSubmit?: (ev: React.FormEvent) => void;
  label?: string;                  // the dialog's name, when there's no heading to point at
  labelledBy?: string;             // the id of its heading
  backdropClass?: string;
  onBackdrop?: () => void;         // a click on the backdrop; closes by default
  children: ReactNode;
};

type PartProps = {
  title: ReactNode;
  no?: ReactNode;                  // a mono id before the title: TICKET
  foot?: ReactNode;                // the actions: Cancel quiet, then one primary
  closeOnScrim?: boolean;          // default true
  onClose: () => void;
  children: ReactNode;
};

const isPart = (p: BoxProps | PartProps): p is PartProps => p.title !== undefined;

export function Dialog(props: BoxProps | PartProps) {
  if (isPart(props)) {
    const { title, no, foot, closeOnScrim, onClose, children } = props;
    return <Layer><PartDialog title={title} no={no} foot={foot} closeOnScrim={closeOnScrim} onClose={onClose}>{children}</PartDialog></Layer>;
  }
  return <Box {...props} />;
}

function Box({ onClose, as = "div", label, labelledBy, backdropClass, onBackdrop, className, children, title: _, ...rest }: BoxProps) {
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

// Where a part's modal (Dialog, Confirm, Palette, the shortcut sheet) sits on the page: over all of it,
// centred, its scrim under it, scrolling when it's taller than the window. The part draws the rest.
export const Layer = forwardRef<HTMLDivElement, { className?: string; children: ReactNode }>(function Layer({ className, children }, ref) {
  return <div ref={ref} className={cx("modal-layer", className)}>{children}</div>;
});

// For a part that keeps the keyboard itself but not Tab (Confirm, Palette): puts its box, the element
// in `layer` that `selector` finds, on the page's stack, so Tab stays inside it and it's the top one.
export function useModalPart(layer: RefObject<HTMLElement | null>, selector: string, options: ModalOptions) {
  const box = useMemo(() => ({ get current() { return layer.current?.querySelector<HTMLElement>(selector) ?? null; } }), [layer, selector]);
  return useModal(box, options);
}
