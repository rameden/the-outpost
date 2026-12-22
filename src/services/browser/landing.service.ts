// Where a click or a key would land in a page, looked at straight before it's sent: which element
// has the point or the keyboard, what it's called, and which frames it's in. A frame is another
// page inside the page, often another site's: Chrome puts a click in it wherever it's from, so the
// rule on whose site may be acted on (address.service.ts) needs every frame on the way down, and
// not only the address of the page in the tab.
//
// All of it is asked through Chrome's own view of the page or in a world of our own beside the
// page's scripts, so a page can't answer for itself. A frame of another site is usually in a
// process of its own, out of the tab's session's sight: far() opens one to it for the while.
import { refuse } from "../../utils/http.js";
import type { FieldInfo } from "../../shared/reportbuild.js";

export type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
export type Far = (frameId: string) => Promise<{ send: Send; done: () => void } | null>;

// A frame inside the page: which, the load that brought what's in it, its address, and the site it
// counts as (its own address, or for a page with none, about:blank, whoever's it is).
export type LandingFrame = { id: string; loader: string; url: string; site: string };
export type Landing = {
  site: string; // what the page in the tab counts as
  frames: LandingFrame[]; // the frames it's in, outermost first (none: the page itself)
  node: number; // the element (0: none)
  label: string; // what it's called, as someone reading the page has it: 'button "Save"'
  field: FieldInfo | null; // what sort of field it is (asked for the keyboard only)
  inside: boolean; // whether that's the element asked about (of), or in it, or its <label>
};
export type LandingAt = { x?: number; y?: number };

type FrameInfo = { id: string; parentId?: string; loaderId: string; url: string; unreachableUrl?: string; securityOrigin?: string };
type Tree = { frame: FrameInfo; childFrames?: Tree[] };
type AxNode = { ignored?: boolean; role?: { value?: string }; name?: { value?: string } };

const WORLD = "outpost landing";
const DEEP = 12; // the most frames inside one another
const FRAME = /^(IFRAME|FRAME|OBJECT|EMBED|FENCEDFRAME)$/;
const web = (url: string | undefined) => (url && /^https?:\/\/[^/]/i.test(url) ? url : undefined);

// What sort of field an element is, to keep the crew out of passwords and card details, and away
// from choosing files.
const FIELD = `function () {
  let e = this; while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  if (!e || !e.tagName) return null;
  return { tag: e.tagName.toLowerCase(), type: (e.getAttribute("type") || "").toLowerCase(), auto: (e.getAttribute("autocomplete") || "").toLowerCase(),
    name: (e.getAttribute("name") || "") + " " + (e.id || ""), editable: !!(e.isContentEditable || (/^(input|textarea|select)$/i.test(e.tagName) && !e.disabled && !e.readOnly)) };
}`;
export { FIELD as FIELD_INFO };

// Whether what's there is an element, or in it. A click on a field's own <label> is one on the
// field, as long as it isn't on something in the label that takes clicks itself.
const INSIDE = `function (of) {
  let own = true;
  for (let n = this; n; n = n.assignedSlot || n.parentNode || n.host) {
    if (n === of) return true;
    if (own && n.tagName === "LABEL" && n.control === of) return true;
    if (n.matches && n.matches("a[href], button, input, select, textarea, [onclick], [role=button], [role=link], [tabindex]")) own = false;
  }
  return false;
}`;

// The site a page or a frame counts as: its own address, or, for one with none of its own
// (about:blank, srcdoc, a blob), the site whose it is, as Chrome has it, or else `from`.
export function siteOf(f: { url: string; unreachableUrl?: string; securityOrigin?: string }, from: string): string {
  return web(f.unreachableUrl) ?? web(f.url) ?? web(f.securityOrigin) ?? from;
}

export const calledIt = (role: string, name: string) => {
  const said = name.replace(/\s+/g, " ").trim().slice(0, 120);
  return `${role}${said ? ` ${JSON.stringify(said)}` : ""}`;
};
export async function labelOf(send: Send, node: number): Promise<string> {
  const ax = (await send("Accessibility.getPartialAXTree", { backendNodeId: node, fetchRelatives: false }).catch(() => null))?.nodes?.[0] as AxNode | undefined;
  const role = String(ax?.role?.value ?? "");
  // (The page itself goes by its title, which may change by itself: no name.)
  if (!ax || ax.ignored || /^(RootWebArea|none|generic)$/.test(role)) return "";
  return calledIt(role, String(ax.name?.value ?? ""));
}

// The local frames of a session, by id.
async function framesOf(send: Send): Promise<{ root: string; all: Map<string, FrameInfo> }> {
  const { frameTree } = (await send("Page.getFrameTree")) as { frameTree: Tree };
  const all = new Map<string, FrameInfo>();
  const walk = (t: Tree) => { all.set(t.frame.id, t.frame); for (const c of t.childFrames ?? []) walk(c); };
  walk(frameTree);
  return { root: frameTree.frame.id, all };
}
const describe = async (send: Send, by: { backendNodeId: number } | { objectId: string }) =>
  (await send("DOM.describeNode", by)).node as { backendNodeId: number; nodeName: string; frameId?: string; shadowRoots?: { backendNodeId: number; shadowRootType?: string }[] };

// The element with the keyboard in one document, through the shadow roots it's in, closed ones too.
async function focusedIn(send: Send, world: number): Promise<{ backendNodeId: number; nodeName: string; frameId?: string } | null> {
  let objectId = (await send("Runtime.evaluate", { expression: "document.activeElement", contextId: world }))?.result?.objectId as string | undefined;
  if (!objectId) return null;
  for (let i = 0; ; i++) {
    const el = await describe(send, { objectId });
    let inner: string | undefined;
    for (const r of el.shadowRoots ?? []) {
      if (r.shadowRootType === "user-agent") continue;
      const root = (await send("DOM.resolveNode", { backendNodeId: r.backendNodeId, executionContextId: world })).object.objectId;
      inner = (await send("Runtime.callFunctionOn", { objectId: root, functionDeclaration: "function () { return this.activeElement; }" }))?.result?.objectId;
    }
    if (!inner || i > 50) return el;
    objectId = inner;
  }
}

// Where a click at a point (CSS pixels of the visible area), or a key when there's no point, lands.
// of: an element of the page's own document (a backend node id) it's meant for: `inside` answers.
// from: the site a page with no address of its own counts as, if Chrome can't say.
export async function landing(top: Send, far: Far, at: LandingAt, o: { of?: number; from?: string } = {}): Promise<Landing> {
  const point = Number.isFinite(at.x) && Number.isFinite(at.y);
  let send = top, x = Number(at.x), y = Number(at.y), site = "";
  const frames: LandingFrame[] = [], open: (() => void)[] = [];
  try {
    for (let depth = 0; depth < DEEP; depth++) {
      const { root, all } = await framesOf(send);
      const worlds = new Map<string, number>();
      const worldOf = async (id: string) => {
        if (!worlds.has(id)) worlds.set(id, (await send("Page.createIsolatedWorld", { frameId: id, worldName: WORLD })).executionContextId as number);
        return worlds.get(id)!;
      };
      let node = 0, frame = root;
      if (point) {
        // (Chrome takes a place in the whole document here, not in the part that shows.)
        const { cssVisualViewport: v } = await send("Page.getLayoutMetrics");
        const hit = await send("DOM.getNodeForLocation", { x: Math.round(x + v.pageX), y: Math.round(y + v.pageY) }).catch(() => null);
        node = hit?.backendNodeId ?? 0;
        frame = hit?.frameId ?? root;
      } else {
        for (let i = 0; i < DEEP; i++) {
          const el = await focusedIn(send, await worldOf(frame));
          node = el?.backendNodeId ?? 0;
          if (!el || !FRAME.test(el.nodeName) || !el.frameId || !all.has(el.frameId)) break;
          frame = el.frameId;
        }
      }
      // The frames on the way to it, from this session's own.
      const path: FrameInfo[] = [];
      for (let f = all.get(frame); f; f = f.parentId ? all.get(f.parentId) : undefined) path.unshift(f);
      if (!path.length) throw cantTell();
      for (const f of path) {
        const s = siteOf(f, frames.at(-1)?.site || site || (o.from ?? f.url));
        if (!site) site = s;
        else frames.push({ id: f.id, loader: f.loaderId, url: f.unreachableUrl || f.url, site: s });
      }
      const el = node ? await describe(send, { backendNodeId: node }) : null;
      if (el && FRAME.test(el.nodeName) && el.frameId && !all.has(el.frameId)) {
        // Another site's frame, in a process of its own: on into it.
        const other = await far(el.frameId);
        if (!other) throw cantTell();
        open.push(other.done);
        if (point) {
          const q = (await send("DOM.getContentQuads", { backendNodeId: node }).catch(() => null))?.quads?.[0] as number[] | undefined;
          const { cssLayoutViewport: v } = await other.send("Page.getLayoutMetrics");
          // (Turned or slanted: where in it the point is can't be said.)
          if (!q || Math.abs(q[1] - q[3]) > 1 || Math.abs(q[0] - q[6]) > 1 || q[2] - q[0] < 1 || q[7] - q[1] < 1) throw cantTell();
          x = ((x - q[0]) * v.clientWidth) / (q[2] - q[0]);
          y = ((y - q[1]) * v.clientHeight) / (q[7] - q[1]);
        }
        send = other.send;
        continue;
      }
      if (!node) return { site, frames, node: 0, label: "", field: null, inside: false };
      const objectId = (await send("DOM.resolveNode", { backendNodeId: node, executionContextId: await worldOf(frame) }).catch(() => null))?.object?.objectId as string | undefined;
      const field = point || !objectId ? null : ((await send("Runtime.callFunctionOn", { objectId, functionDeclaration: FIELD, returnByValue: true }))?.result?.value ?? null) as FieldInfo | null;
      let inside = node === o.of && !frames.length;
      if (o.of && !inside && !frames.length && objectId) {
        const of = (await send("DOM.resolveNode", { backendNodeId: o.of, executionContextId: await worldOf(frame) }).catch(() => null))?.object?.objectId;
        if (of) inside = (await send("Runtime.callFunctionOn", { objectId, functionDeclaration: INSIDE, arguments: [{ objectId: of }], returnByValue: true }))?.result?.value === true;
      }
      return { site, frames, node, label: await labelOf(send, node), field, inside };
    }
    throw cantTell();
  } finally { for (const done of open) done(); }
}
const cantTell = () => refuse(409, "What's there is in a frame that can't be looked into, so there's no telling whose page it would act on. Nothing was done.");
