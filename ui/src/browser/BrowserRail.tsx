// The Browser panel's rail: the slim tab it leaves while hidden. Kept apart from BrowserPanel.tsx
// so the page's main script can show it without the panel, which loads only when it's opened.
// Its tabs stay open in the outpost's Chrome meanwhile; only the pictures stop.
import { Icon } from "../components/bits.tsx";

export function BrowserRail({ onShow }: { onShow: () => void }) {
  return (
    <button type="button" className="zone-rail" aria-label="Show browser" title="Show the browser (/browser)" onClick={onShow}>
      <Icon name="globe" /><span>Browser</span>
    </button>
  );
}
