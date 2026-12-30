// The shelf along the bottom of Today: a tab each for this week, the brief and everything else, each with
// one line on what's in it. Pressing one opens it over the page, pressing it again puts it away, and only
// one is open at a time. Column is a column of cards or lines in it, its count in a square at the far right.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Count } from "../parts/parts.tsx";
import { Icon, type IconName } from "./bits.tsx";
import { cx } from "../utils/format.ts";

export type ShelfTab = { id: string; icon: IconName; name: string; line: ReactNode; tools?: ReactNode; headed?: boolean; body: ReactNode }; // headed: its body has a heading of its own

export function Shelf({ tabs, open, onOpen }: { tabs: ShelfTab[]; open: string | null; onOpen: (id: string | null) => void }) {
  const id = useId();
  const bar = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const tab = tabs.find((t) => t.id === open);
  // The panel starts at its top whichever was open before it, and on a phone, where the page scrolls past the shelf, in view.
  useEffect(() => {
    if (!panel.current) return;
    panel.current.scrollTop = 0;
    panel.current.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  const close = () => {
    const from = bar.current?.querySelector<HTMLElement>('[aria-expanded="true"]');
    onOpen(null);
    from?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !tab || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  return (
    <div className="home-shelf" onKeyDown={onKeyDown}>
      <div className="shelf-bar" ref={bar}>
        {tabs.map((t) => (
          <Button key={t.id} variant="quiet" className="shelf-tab" aria-expanded={t.id === open} aria-controls={t.id === open ? id : undefined} onClick={() => onOpen(t.id === open ? null : t.id)}>
            <Icon name={t.icon} />
            <span className="shelf-name">{t.name}</span>
            <span className="shelf-line">{t.line}</span>
            <Icon name={t.id === open ? "chevron" : "chevronUp"} />
          </Button>
        ))}
      </div>
      {tab && (
        <section className="shelf-panel" id={id} aria-label={tab.name} ref={panel}>
          <div className="shelf-inner">
            <header className={cx("shelf-head", tab.headed && "own")}>
              {!tab.headed && <h2>{tab.name}</h2>}
              <div className="shelf-tools">
                {tab.tools}
                <Button variant="quiet" icon="chevron" aria-label={`Close ${tab.name}`} title="Close" onClick={close} />
              </div>
            </header>
            {tab.body}
          </div>
        </section>
      )}
    </div>
  );
}

// A long column shows this many until you ask for the rest; one more than it can hold isn't worth a button.
const SHOWN = 3;

export function Column({ title, label, count, items, children }: {
  title: ReactNode; label?: string; count?: ReactNode; items?: ReactNode[]; children?: ReactNode;
}) {
  const [all, setAll] = useState(false);
  const long = !!items && items.length > SHOWN + 1;
  const total = count ?? items?.length;
  return (
    <section className="shelf-col" aria-label={label}>
      <header className="shelf-col-head"><h3>{title}</h3>{total !== undefined && total !== 0 && <Count>{total}</Count>}</header>
      {items && <ul className="shelf-items">{long && !all ? items.slice(0, SHOWN) : items}</ul>}
      {long && (
        <Button small variant="quiet" className="shelf-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `${items.length - SHOWN} more`}
        </Button>
      )}
      {children}
    </section>
  );
}
