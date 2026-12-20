// What the file viewer shows on its Preview tab for a file that's drawn rather than read: an HTML
// file as the page it makes, an SVG as the picture it is. Each shows the text as the viewer has
// it, changes you haven't saved included.
//
// An HTML page runs in a frame of its own, sandboxed (src/services/projects/pagepreview.service.ts):
// its scripts run, but nothing in it can reach the camp. Its text goes to the camp, which holds it
// under a name for the frame to load, with the files beside it (its styles, scripts, pictures)
// found where a browser opening the file would look; typing sends it again after a pause.
//
// A PDF is shown in a frame too, in the browser's own PDF viewer.

import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Banner } from "../parts/parts.tsx";

export const isHtml = (name: string) => /\.(html?|xhtml)$/i.test(name);
export const isSvg = (name: string) => /\.svg$/i.test(name);
export const drawn = (name: string) => isHtml(name) || isSvg(name);

// How long typing pauses before the page is drawn again.
const SETTLE_MS = 400;

// where: the file's place, as the camp's file routes take it (treeQuery).
export function PagePreview({ rel, text, where }: { rel: string; text: string; where: string }) {
  return isSvg(rel) ? <SvgPreview rel={rel} text={text} /> : <HtmlPreview rel={rel} text={text} where={where} />;
}

// As a picture (an <img>), the SVG's own scripts and links don't run: it's only drawn.
function SvgPreview({ rel, text }: { rel: string; text: string }) {
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  return (
    <div className="file-drawn file-drawn--svg">
      <img src={src} alt={rel.split("/").pop()} />
    </div>
  );
}

function HtmlPreview({ rel, text, where }: { rel: string; text: string; where: string }) {
  const [page, setPage] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    // The first drawing is at once; later ones wait for the typing to settle.
    const t = setTimeout(() => {
      api<{ page: string }>(`/api/preview?${where}`, { text }).then((r) => { if (!gone) { setPage(r.page); setError(""); } }, (e) => { if (!gone) setError(errorText(e)); });
    }, page ? SETTLE_MS : 0);
    return () => { gone = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- page only picks the delay
  }, [text, where]);
  if (error) return <Banner tone="bad" title={error} />;
  if (!page) return <p className="ft-note">Loading…</p>;
  return (
    <div className="file-drawn">
      <iframe className="file-frame" title={`${rel.split("/").pop()}, as a page`} sandbox="allow-scripts" referrerPolicy="no-referrer"
        src={page} />
    </div>
  );
}

export function PdfPreview({ rel, src }: { rel: string; src: string }) {
  return (
    <div className="file-drawn">
      <iframe className="file-frame file-frame--pdf" title={rel.split("/").pop()} src={src} />
    </div>
  );
}
