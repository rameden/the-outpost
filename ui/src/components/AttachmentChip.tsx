// One attachment, as a chip: in the composer while it waits to be sent, and on its expedition. Drawn
// with the Parts Catalog's AttachmentChip: an image as its thumbnail (big on a run's list), a link that
// opens, a file with its path on hover, a folder with how many files it has.

import { thumbUrl } from "../services/api.service.ts";
import { isImagePath } from "../utils/format.ts";
import type { Attached } from "../types/camp.ts";
import { AttachmentChip as Chip } from "../parts/parts.tsx";

export function AttachmentChip({ a, big, status, onRemove }: { a: Attached; big?: boolean; status?: "uploading" | "ready" | "error"; onRemove?: () => void }) {
  if (a.kind === "url") return <Chip kind="url" name={a.name || a.url || ""} href={a.url} title={a.url} status={status} onRemove={onRemove} />;
  if (a.path && isImagePath(a.path) && a.path.startsWith("camp/uploads/")) {
    return <Chip kind="image" name={a.name} thumb={thumbUrl(a.path)} big={big} title={a.path} status={status} onRemove={onRemove} />;
  }
  const linked = (a.path ?? "").startsWith("links/");
  const meta = a.kind === "folder" ? [a.count ? `${a.count} files` : "", linked ? "linked" : ""].filter(Boolean).join(" · ") : "";
  const kind = a.kind === "folder" ? "folder" : a.kind === "resource" ? "resource" : a.image ? "image" : "file";
  return <Chip kind={kind} name={a.name} meta={meta || undefined} title={a.path || a.name} status={status} onRemove={onRemove} />;
}
