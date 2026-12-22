// What's shown when part of the page throws while drawing itself. Without these, one bad card (a
// reply the page can't lay out, say) takes the whole page with it, and since the camp replays its
// feed on every load, reloading only hits it again.
//
// Three sizes: the whole page (main.tsx), one zone or drawer (App.tsx), one item in the feed.
// Each keeps the damage to itself: a broken panel leaves the message box working.
//
// A part of the page whose file couldn't be fetched (lazyView) lands here too, and isn't a crash: it
// says why in plain words, with Reload when Outpost has been updated under the page, and Try again
// when asking again may work.

import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { storeGet, storeRemove } from "../services/api.service.ts";
import { reportError } from "../services/report-error.service.ts";
import { page, ViewError } from "../services/build.service.ts";
import { Banner, Button, Dialog, EmptyState, Notice } from "../parts/parts.tsx";
import { Layer } from "./Dialog.tsx";
import { LazyWait } from "./LazyWait.tsx";

import { w } from "../utils/words.ts";
type Props = {
  children: ReactNode;
  // What to show instead. `retry` draws the children again (they may well throw again).
  fallback: (error: Error, retry: () => void) => ReactNode;
  // When this changes, what's inside is given another go (you moved to another conversation, say).
  resetKey?: unknown;
};

export class ErrorBoundary extends Component<Props, { error: Error | null; key: unknown }> {
  state = { error: null as Error | null, key: this.props.resetKey };
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e : new Error(String(e)) }; }
  static getDerivedStateFromProps(props: Props, state: { error: Error | null; key: unknown }) {
    return Object.is(props.resetKey, state.key) ? null : { error: null, key: props.resetKey };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
    if (error instanceof ViewError) {
      error.again(); // so whatever draws it next (Try again, opening it again, another resetKey) asks for the file again
      if (error.why !== "missing") return; // an update, or a camp that's down or not ready: nothing is broken
    }
    reportError(error, "render");
  }
  retry = () => this.setState({ error: null });
  render() { return this.state.error ? this.props.fallback(this.state.error, this.retry) : this.props.children; }
}

// What a view that couldn't be loaded offers: the way out that works for why it couldn't.
// After an update only a reload does; with the camp down a reload would lose the page too. When the camp
// answers without its page, either may.
function ViewActions({ error, retry, small }: { error: ViewError; retry: () => void; small?: boolean }) {
  const reload = error.why !== "away" && <Button small={small} variant={error.why === "updated" ? "primary" : undefined}
    data-autofocus={error.why === "updated" ? "" : undefined} onClick={() => page.reload()}>Reload</Button>;
  if (error.why === "updated") return reload;
  return <>{reload}<Button small={small} variant="primary" data-autofocus onClick={retry}>Try again</Button></>;
}

// A zone of the page (the conversation, history, files, the terminal…): says which part broke and
// why, in that zone's own space, with a way to try it again.
export function ZoneBoundary({ name, resetKey, children }: { name: string; resetKey?: unknown; children: ReactNode }) {
  return (
    <ErrorBoundary resetKey={resetKey} fallback={(error, retry) => <ZoneBroken name={name} error={error} retry={retry} />}>{children}</ErrorBoundary>
  );
}
export function ZoneBroken({ name, error, retry }: { name: string; error: Error; retry: () => void }) {
  return (
    <div className="zone-broken" role="alert">
      <EmptyState title={`${name} couldn't be shown`} action={error instanceof ViewError ? <ViewActions small error={error} retry={retry} /> : <Button small onClick={retry}>Try again</Button>}>
        {error.message || "Something went wrong while drawing it."}
      </EmptyState>
    </div>
  );
}

// Something that opens over the page (an agent's page, Settings, a dialog): a small dialog in its
// place, so there's still something to close. What it holds may be fetched as it opens (lazyView):
// until it's here the page's wait has the keyboard, and Escape or Cancel there closes it. Both go on
// the page itself, since what opens it may sit in the feed or the message box, where the page's own
// bars would draw across them.
export function OverlayBoundary({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
  return (
    <ErrorBoundary fallback={(error, retry) => createPortal(
      <Layer>
        <Dialog alert title={`${name} couldn't be shown`} onClose={onClose}
          foot={error instanceof ViewError ? <><Button onClick={onClose}>Close</Button><ViewActions error={error} retry={retry} /></>
            : <Button variant="primary" data-autofocus onClick={onClose}>Close</Button>}>
          <p>{error.message || "Something went wrong while drawing it."}</p>
        </Dialog>
      </Layer>, document.body,
    )}><Suspense fallback={<LazyWait onClose={onClose} />}>{children}</Suspense></ErrorBoundary>
  );
}

// One item in the feed: a line where it would have been, and the rest of the conversation as it was.
export function ItemBoundary({ children }: { children: ReactNode }) {
  return <ErrorBoundary fallback={(error) => <Notice title={error.message}>This item couldn't be shown.</Notice>}>{children}</ErrorBoundary>;
}

// What this browser remembers about where you were and how the page is arranged. If one of those
// is what breaks the page (a conversation with a card that can't be drawn), a plain reload opens
// straight back onto it; clearing them opens on a new conversation in the default layout.
const SAVED_PLACE = ["camp-view", "camp-layout"];

// The whole page: the last resort. Reload, or reload without the saved place.
export function PageBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary fallback={(error, retry) => error instanceof ViewError ? (
      <div className="page-broken">
        <h1>The page couldn't be loaded</h1>
        <Banner tone="bad" blocking title={error.message} actions={<ViewActions error={error} retry={retry} />} />
      </div>
    ) : (
      <div className="page-broken">
        <h1>The page hit a problem</h1>
        <Banner tone="bad" blocking title={error.message || "Something went wrong while drawing it."}
          actions={<>
            {SAVED_PLACE.some((k) => storeGet(k) !== null) && (
              <Button title="Forget which conversation was open and how the page was arranged (in this browser), then reload. Use this if a plain reload ends up here again."
                onClick={() => { SAVED_PLACE.forEach(storeRemove); page.assign("/"); }}>Reload on a new conversation, default layout</Button>
            )}
            <Button variant="primary" onClick={() => page.reload()}>Reload</Button>
          </>}>
          The {w("camp")} itself is unaffected: anything that was running still is.
        </Banner>
      </div>
    )}>{children}</ErrorBoundary>
  );
}
