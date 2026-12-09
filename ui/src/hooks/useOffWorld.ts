// Whether the desktop app has said this page is another machine's. In remote mode (desktop/remote.ts)
// the outposts come through an SSH tunnel to localhost, just as this machine's own would, so the
// page can't tell from its address: the app's preload marks it instead, with data-off-world on the
// page's root, as the page opens (desktop/preload.ts). In a browser nothing marks it.

import { useSyncExternalStore } from "react";

export const OFF_WORLD_ATTR = "data-off-world";

const read = () => document.documentElement.getAttribute(OFF_WORLD_ATTR) === "1";

function watch(changed: () => void) {
  const seen = new MutationObserver(changed);
  seen.observe(document.documentElement, { attributes: true, attributeFilter: [OFF_WORLD_ATTR] });
  return () => seen.disconnect();
}

export const useOffWorld = () => useSyncExternalStore(watch, read, () => false);
