// A run's pictures (drawn with generate_image, taken as screenshots, made by a command), as a
// grid of small tiles in its Result box (log/ResultBox.tsx), where the other files it wrote are
// rows: the catalog's ImageGrid. Small, so pictures never push the log and the answer off the
// screen: past the first few a "+N more" button in the grid's last cell shows the rest. A tile
// opens the picture in the viewer, as a file card does.

import { useState } from "react";
import { say } from "../services/bus.service.ts";
import { Button, ImageGrid } from "../parts/parts.tsx";
import type { FileNode } from "./reducer.ts";
import { pictureUrl } from "./FileCard.tsx";

export const FIRST_PICTURES = 5; // shown before "+N more"

// files: pictures the page can fetch (pictureUrl isn't null). One that fails to load is dropped.
export function PictureGrid({ files }: { files: FileNode[] }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const pictures = files.filter((f) => !gone.has(f.path));
  if (!pictures.length) return null;
  // (one more than the first few would only swap itself for a "+1 more" tile)
  const shown = all || pictures.length <= FIRST_PICTURES + 1 ? pictures : pictures.slice(0, FIRST_PICTURES);
  const more = pictures.length - shown.length;
  return (
    <ImageGrid label={pictures.length === 1 ? "Picture" : `${pictures.length} pictures`}
      items={shown.map((f) => {
        const name = f.path.split("/").pop() || f.path;
        // (bytes in the address: a picture drawn again under the same name is fetched again)
        return { src: `${pictureUrl(f.path)}&v=${f.bytes}`, alt: `${name}, ${f.change === "created" ? "made" : "updated"} by ${f.who}`, caption: name, title: `Open ${f.path}` };
      })}
      onOpen={(i) => say({ do: "open-file", path: shown[i].path })}
      onGone={(i) => setGone((g) => new Set(g).add(shown[i].path))}
      more={more > 0 && <Button small variant="quiet" onClick={() => setAll(true)}>+{more} more</Button>} />
  );
}
