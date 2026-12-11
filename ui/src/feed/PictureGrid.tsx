// The pictures a run's crew made inside its quests (drawn with generate_image, taken as
// screenshots, made by a command), shown together under the answer once the run is done: the
// cards themselves sit folded away in each quest, so without this the answer names files you
// can't see. A picture the lead made itself is already a card in the answer, so it isn't repeated.

import { useState } from "react";
import { say } from "../services/bus.service.ts";
import type { FeedNode, FileNode } from "./reducer.ts";
import { pictureUrl } from "./FileCard.tsx";

// The newest card for each picture made below the top of the run, in the order they were first made.
export function picturesIn(nodes: FeedNode[]): FileNode[] {
  const found = new Map<string, FileNode>();
  const walk = (list: FeedNode[], nested: boolean) => {
    for (const n of list) {
      if (n.kind === "file" && nested && pictureUrl(n.path)) found.set(n.path, n);
      if (n.kind === "exp" || n.kind === "quest") walk(n.nodes, true);
    }
  };
  walk(nodes, false);
  return [...found.values()];
}

function Tile({ file, onGone }: { file: FileNode; onGone: () => void }) {
  const name = file.path.split("/").pop() || file.path;
  return (
    <button type="button" className="pic-tile" onClick={() => say({ do: "open-file", path: file.path })}
      title={`Open ${file.path}`} aria-label={`Open ${name}, made by ${file.who}`}>
      {/* (bytes in the address: a picture drawn again under the same name is fetched again) */}
      <img src={`${pictureUrl(file.path)}&v=${file.bytes}`} alt={name} loading="lazy" onError={onGone} />
      <span className="pic-name">{name}</span>
    </button>
  );
}

export function PictureGrid({ nodes }: { nodes: FeedNode[] }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const pictures = picturesIn(nodes).filter((f) => !gone.has(f.path));
  if (!pictures.length) return null;
  return (
    <section className={pictures.length === 1 ? "pic-grid one" : "pic-grid"} aria-label={pictures.length === 1 ? "The picture this run made" : `The ${pictures.length} pictures this run made`}>
      {pictures.map((f) => <Tile key={f.path} file={f} onGone={() => setGone((g) => new Set(g).add(f.path))} />)}
    </section>
  );
}
