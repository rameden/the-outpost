// A run's pictures (drawn with generate_image, taken as screenshots, made by a command), as a
// grid of tiles in its Result box (log/ResultBox.tsx), where the other files it wrote are rows.
// A tile opens the picture in the viewer, as a file card does.

import { useState } from "react";
import { say } from "../services/bus.service.ts";
import type { FileNode } from "./reducer.ts";
import { pictureUrl } from "./FileCard.tsx";

function Tile({ file, onGone }: { file: FileNode; onGone: () => void }) {
  const name = file.path.split("/").pop() || file.path;
  return (
    <button type="button" className="pic-tile" onClick={() => say({ do: "open-file", path: file.path })}
      title={`Open ${file.path}`} aria-label={`Open ${name}, ${file.change === "created" ? "made" : "updated"} by ${file.who}`}>
      {/* (bytes in the address: a picture drawn again under the same name is fetched again) */}
      <img src={`${pictureUrl(file.path)}&v=${file.bytes}`} alt={name} loading="lazy" onError={onGone} />
      <span className="pic-name">{name}</span>
    </button>
  );
}

// files: pictures the page can fetch (pictureUrl isn't null). One that fails to load is dropped.
export function PictureGrid({ files }: { files: FileNode[] }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const pictures = files.filter((f) => !gone.has(f.path));
  if (!pictures.length) return null;
  return (
    <section className={pictures.length === 1 ? "pic-grid one" : "pic-grid"} aria-label={pictures.length === 1 ? "Picture" : `${pictures.length} pictures`}>
      {pictures.map((f) => <Tile key={f.path} file={f} onGone={() => setGone((g) => new Set(g).add(f.path))} />)}
    </section>
  );
}
