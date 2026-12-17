// A file the crew wrote, as a card in the conversation: its name, what kind of file it is, how
// big, and where it was saved. Clicking it opens the file in the viewer, the way a path in an
// answer does (App finds which folder it's in). A picture (a screenshot the crew took, a chart) is
// shown in the card itself, so it's seen in the conversation the moment it's made.

import { useState } from "react";
import { treeImageUrl } from "../services/api.service.ts";

import { say } from "../services/bus.service.ts";
import { languageOf } from "../utils/code.ts";
import { cx } from "../utils/format.ts";
import { Icon } from "../components/bits.tsx";
import { CAMP_FILES, isImage, kindOf, sizeText } from "../components/Files.tsx";
import { isMarkdown } from "../components/FileViewer.tsx";
import { Button } from "../parts/parts.tsx";
import type { FileNode } from "./reducer.ts";

// What the card calls a file: "Markdown", "TypeScript"… or, for a name we don't know, its extension.
export function typeOf(name: string): string {
  if (isImage(name)) return "Image";
  const lang = languageOf(name);
  if (lang) return lang.name;
  const ext = name.match(/\.([A-Za-z0-9]+)$/)?.[1];
  return ext ? ext.toUpperCase() : "File";
}

// Where a picture's bytes come from: an output the camp keeps, or a file in a linked folder.
// (Anywhere else, or a picture that's gone since, and the card is the plain one.)
export function pictureUrl(path: string): string | null {
  if (!isImage(path)) return null;
  const own = path.match(/^camp\/(agents\/[^/]+\/outputs\/.+)$/);
  if (own) return treeImageUrl(CAMP_FILES, undefined, own[1]);
  const linked = path.match(/^links\/([A-Za-z0-9_-]+)\/(.+)$/);
  return linked ? treeImageUrl(linked[1], undefined, linked[2]) : null;
}

export function FileCard({ file }: { file: FileNode }) {
  const name = file.path.split("/").pop() || file.path;
  const folder = file.path.slice(0, file.path.length - name.length).replace(/\/$/, "");
  const open = () => say({ do: "open-file", path: file.path });
  const [gone, setGone] = useState(false);
  const picture = gone ? null : pictureUrl(file.path);
  const text = (
    <span className="art-text">
      <span className="art-name">{name}</span>
      <span className="art-meta">
        {file.change === "created" ? "Created" : "Updated"} · {typeOf(name)} · {sizeText(file.bytes)}
        {folder && <> · <span className="art-where">{folder}</span></>}
      </span>
    </span>
  );
  // A click anywhere on the card opens the file. The button is what the keyboard and a screen reader
  // reach: it has no click of its own, the card's is the one that's heard.
  const opens = <Button small aria-label={`Open ${name}, ${file.change === "created" ? "created" : "updated"} by ${file.who}`}>{isMarkdown(name) ? "Read" : "Open"}</Button>;
  if (picture) return (
    <div className="artifact art-shot" title={`Open ${file.path}`} onClick={open}>
      {/* (bytes in the address: a picture taken again under the same name is fetched again) */}
      <img src={`${picture}&v=${file.bytes}`} alt={name} loading="lazy" onError={() => setGone(true)} />
      <span className="art-foot">{text}{opens}</span>
    </div>
  );
  return (
    <div className={cx("artifact", `fk-${kindOf(name, false)}`)} title={`Open ${file.path}`} onClick={open}>
      <span className="art-icon" aria-hidden="true"><Icon name={isImage(name) ? "image" : "file"} /></span>
      {text}
      {opens}
    </div>
  );
}
