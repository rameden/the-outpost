// The browser toolbar's size and colour scheme menu: the front tab fitted to the panel, or drawn
// at a phone's or a tablet's size (centred, scaled down to fit), and light or dark for the page's
// prefers-color-scheme. Each tab keeps its own, on the server, until it closes.

import { BROWSER_SIZES, type BrowserEmulation, type BrowserScheme, type BrowserSize } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { usePopover } from "../hooks/usePopover.ts";

const SIZES: { size: BrowserSize; label: string; note?: string }[] = [
  { size: "fit", label: "Fit to the panel" },
  { size: "phone", label: "Phone", note: `${BROWSER_SIZES.phone.width} × ${BROWSER_SIZES.phone.height}` },
  { size: "tablet", label: "Tablet", note: `${BROWSER_SIZES.tablet.width} × ${BROWSER_SIZES.tablet.height}` },
];
const SCHEMES: { scheme: BrowserScheme; label: string }[] = [
  { scheme: "auto", label: "Default" },
  { scheme: "light", label: "Light" },
  { scheme: "dark", label: "Dark" },
];
export const NO_EMULATION: BrowserEmulation = { size: "fit", scheme: "auto" };

// What the button's tooltip says the tab is set to: "Phone, dark", or nothing worth saying.
export function emulationLabel(e: BrowserEmulation): string {
  const parts = [e.size !== "fit" ? SIZES.find((s) => s.size === e.size)!.label : "", e.scheme !== "auto" ? e.scheme : ""].filter(Boolean);
  return parts.join(", ");
}

export function ViewportMenu({ emulation = NO_EMULATION, disabled, onChange }: { emulation?: BrowserEmulation; disabled?: boolean; onChange: (change: Partial<BrowserEmulation>) => void }) {
  const menu = usePopover();
  const pick = (change: Partial<BrowserEmulation>) => { menu.setOpen(false); onChange(change); };
  const now = emulationLabel(emulation);
  return (
    <span className="browser-look" ref={menu.box}>
      <button type="button" className={now ? "hist-icon on" : "hist-icon"} aria-label="Size and colour scheme" aria-haspopup="menu" aria-expanded={menu.open}
        title={now ? `Size and colour scheme: ${now}` : "Size and colour scheme"} disabled={disabled} onClick={() => menu.setOpen((o) => !o)}>
        <Icon name="phone" />
      </button>
      {menu.open && (
        <div className="popover browser-look-menu" role="menu" aria-label="Size and colour scheme">
          <div className="browser-look-head" role="presentation">Size</div>
          {SIZES.map((s) => (
            <button key={s.size} type="button" role="menuitemradio" aria-checked={emulation.size === s.size} className="mention-item" onClick={() => pick({ size: s.size })}>
              <span>{s.label}</span>{s.note && <small>{s.note}</small>}
            </button>
          ))}
          <div className="browser-look-head" role="presentation">Colour scheme</div>
          {SCHEMES.map((s) => (
            <button key={s.scheme} type="button" role="menuitemradio" aria-checked={emulation.scheme === s.scheme} className="mention-item" onClick={() => pick({ scheme: s.scheme })}>
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
