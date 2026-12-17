// Figma on the page: linking your account (Settings → Connectors). The personal access token is
// typed here and sent to the camp once, to be checked with Figma and kept on your machine; it's
// never sent back to the page. What the crew does with it is in figma.service.ts: read a design,
// see a frame rendered, list comments, and post one only after you've approved its words.

import { useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState, FigmaStatus } from "../types/camp.ts";
import { Banner, Button, Field, Input, Plate, PlateBody, SettingsNote, SettingsSub, Stamp } from "../parts/parts.tsx";
import { ask } from "./Confirm.tsx";

import { w as word } from "../utils/words.ts";

// Where this machine keeps the token, for the end of "kept in …": a file means there's no credential store to use.
function tokenHome(f: FigmaStatus | undefined): string {
  if (!f?.tokenPlace) return "this machine's credential store";
  return f.tokenStore === "file" ? `${f.tokenPlace} (this machine has no keychain the ${word("camp")} can use)` : f.tokenPlace;
}

export function FigmaConnection({ S, refresh }: { S: CampState; refresh: () => void }) {
  const f = S.figma;
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState("");

  async function connect(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true); setError("");
    try { await api<FigmaStatus>("/api/figma", { token }); setToken(""); refresh(); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  async function check() {
    setBusy(true); setError(""); setChecked("");
    try { setChecked((await api<FigmaStatus & { checked: string }>("/api/figma", { check: true })).checked); refresh(); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  async function disconnect() {
    if (!await ask({ title: "Unlink Figma?", body: `The ${word("camp")} forgets the access token. The ${word("crew")} can't open designs until you link it again.`, action: "Unlink", danger: true })) return;
    try { await api("/api/figma", { disconnect: true }); setChecked(""); refresh(); } catch (e) { setError(errorText(e)); }
  }

  return (
    <div className="wiki-group">
      <SettingsSub>Figma</SettingsSub>
      <SettingsNote>Link your Figma account so a Figma link in a message or on a ticket opens as a design: the {word("crew")} reads its frames (layout, text, colours, components), sees them rendered, and reads the comments. Posting a comment asks you first, with its exact words. The Artificer has these tools, and so does anyone you add with “Open designs in Figma” ticked.</SettingsNote>
      {f?.connected ? (
        <Plate className="rec" no="FIGMA" title={f.who?.handle ?? "Figma"} stamp={<Stamp tone="done">Linked</Stamp>}
          foot={<>
            <Button small disabled={busy} onClick={check}>{busy ? "Checking…" : "Check"}</Button>
            {f.source !== "environment" && <Button small variant="danger" onClick={disconnect}>Unlink</Button>}
          </>}>
          <PlateBody>
            {f.who?.email && <div className="meta">{f.who.email}</div>}
            {f.source !== "environment" && (f.problem
              ? <Banner tone="wait" title={f.problem} />
              : f.tokenPlace && <div className="meta">The access token is kept in {tokenHome(f)}.</div>)}
            {f.source === "environment" && <div className="meta">Set with FIGMA_TOKEN where the {word("camp")} was started. Remove it there to unlink.</div>}
            {checked && !error && <div className="meta" role="status">{checked}</div>}
            {error && <Banner tone="bad" title={error} />}
          </PlateBody>
        </Plate>
      ) : (
        <form className="rec-form" onSubmit={connect}>
          <Plate className="rec" no="FIGMA" title="Link Figma" stamp={<Stamp>Not linked</Stamp>}
            foot={<>
              <Button type="submit" small variant="primary" disabled={busy || !token.trim()}>{busy ? "Checking with Figma…" : "Link Figma"}</Button>
              {f?.source === "saved" && <Button small variant="danger" onClick={disconnect}>Unlink</Button>}
            </>}>
            <PlateBody>
              {f?.problem && <Banner tone="wait" title={f.problem} />}
              <Field label="Personal access token" hint={<>Make one in Figma under Settings → Security → Personal access tokens. Give it “Current user: read” (current_user:read, which linking checks) and “File content: read” (file_content:read); add “Comments: read” for listing comments and “Comments: write” for posting one.
                It's checked with Figma, then kept in {tokenHome(f)}. It's never sent back to this page or handed to the {word("crew")}.</>}>
                <Input aria-label="Figma access token" type="password" value={token} autoComplete="off" spellCheck={false} onChange={(ev) => setToken(ev.target.value)} />
              </Field>
              {error && <Banner tone="bad" title={error} />}
            </PlateBody>
          </Plate>
        </form>
      )}
    </div>
  );
}
