// Adding a skill: a packaged one, a .skill file (a zip of a skill's folder: SKILL.md beside its
// scripts and reference pages), or a SKILL.md on its own, pasted or chosen as a .md file. The
// camp shows what's in it (nothing is written and nothing in it runs), and only then do you
// install it: who gets it, and which of its commands, if any, may run without asking.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { toBase64 } from "../services/upload.service.ts";
import type { CampState, PackPreview } from "../types/camp.ts";
import { Banner, Button, CodeBlock, Disclosure, Field, FileDrop, Plate, Select, SettingsNote, SettingsSub, Stamp, TextArea, Toggle } from "../parts/parts.tsx";

import { w, a as an } from "../utils/words.ts";
import { takesQuests } from "../utils/format.ts";
const MAX = 8 * 1024 * 1024;
const kb = (n: number) => (n < 1024 ? `${n} B` : `${Math.round(n / 102.4) / 10} KB`);

export function SkillImport({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [pack, setPack] = useState<PackPreview | null>(null);
  const [owner, setOwner] = useState("shared");
  const [scripts, setScripts] = useState<string[]>([]);
  const [commands, setCommands] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [pasting, setPasting] = useState<string | null>(null); // the SKILL.md being pasted, while the box is open

  async function inspect(body: { name: string; data?: string; markdown?: string }) {
    setBusy(true);
    try { setPack(await api<PackPreview>("/api/skills/inspect", body)); setPasting(null); setOwner("shared"); setScripts([]); setCommands(""); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  async function open(file: File) {
    setError(""); setDone(""); setPack(null);
    if (file.size > MAX) return setError("That file is over 8 MB, which is more than a skill needs.");
    if (/\.md$/i.test(file.name)) return inspect({ name: file.name, markdown: await file.text() });
    return inspect({ name: file.name, data: await toBase64(file) });
  }
  const paste = () => { setError(""); setDone(""); if (pasting?.trim()) void inspect({ name: "", markdown: pasting }); };
  const replaces = !!pack?.installed.includes(owner);
  async function install() {
    if (!pack) return;
    setBusy(true); setError("");
    try {
      const r = await api<{ owner: string; name: string; files: number; commands: string[] }>("/api/skills/install",
        { id: pack.id, owner, scripts, commands: commands.split("\n").map((c) => c.trim()).filter(Boolean), replace: replaces });
      setDone(`Installed ${r.owner}/${r.name} (${r.files} ${r.files === 1 ? "file" : "files"})${r.commands.length ? `, with ${r.commands.length} ${r.commands.length === 1 ? "command" : "commands"} that run without asking` : ""}.`);
      setPack(null);
      refresh();
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  const who = (id: string) => { const c = S.characters.find((x) => x.id === id); return c ? `${c.name} only` : id; };

  return (
    <div className="wiki-group skill-import">
      <SettingsSub>Add a skill</SettingsSub>
      <SettingsNote>Paste a SKILL.md, or choose one: a <code>.md</code> file, or a <code>.skill</code> file (a zip of a skill's folder: its SKILL.md, with any scripts and reference pages beside it). Either way it only opens for you to look at first.</SettingsNote>
      {/* The catalog's drop well, as its FileDrop card draws a skill's: a file that isn't a .skill, a zip or a .md is
          left out there, with the reason, before anything is sent. */}
      {!pack && pasting === null && <>
        <FileDrop multiple={false} accept=".skill,.zip,.md" title="Drop a .skill or SKILL.md file" hint="Or a zip of a skill's folder, up to 8 MB."
          buttonLabel={busy ? "Opening…" : "Choose a file…"} disabled={busy} onFiles={(f) => void open(f[0])} onRejected={() => { setDone(""); setError(""); }} />
        <div><Button small disabled={busy} onClick={() => { setError(""); setDone(""); setPasting(""); }}>Paste a SKILL.md…</Button></div>
      </>}
      {!pack && pasting === null && done && <p className="meta" role="status">{done}</p>}
      {!pack && pasting !== null && (
        <form aria-label="Paste a SKILL.md" onSubmit={(ev) => { ev.preventDefault(); paste(); }}>
          <Plate title="Paste a SKILL.md"
            foot={<>
              <Button type="submit" small variant="primary" disabled={busy || !pasting.trim()}>{busy ? "Opening…" : "Look at it"}</Button>
              <Button small onClick={() => { setPasting(null); setError(""); }}>Cancel</Button>
            </>}>
            <div className="skill-import-body">
              <Field label="SKILL.md" hint={<>It starts with its front matter: <code>name:</code> in kebab-case and a one-line <code>description:</code>, between two <code>---</code> lines.</>}>
                <TextArea aria-label="SKILL.md" rows={12} spellCheck={false} autoFocus value={pasting} onChange={(ev) => setPasting(ev.target.value)}
                  placeholder={"---\nname: code-tldr\ndescription: When to use it, in one line.\n---\n\n# What it does\n\nThe steps…"} />
              </Field>
              {error && <Banner tone="bad" title={error} />}
            </div>
          </Plate>
        </form>
      )}
      {pack && (
        <form aria-label={`Install ${pack.name}`} onSubmit={(ev) => { ev.preventDefault(); void install(); }}>
          <Plate title={pack.name} stamp={<Stamp tone={replaces ? "run" : "idle"}>{replaces ? "Replaces the one installed" : "Not installed yet"}</Stamp>}
            foot={<>
              <Button type="submit" small variant="primary" disabled={busy}>{busy ? "Installing…" : replaces ? "Replace the installed skill" : "Install"}</Button>
              <Button small onClick={() => { setPack(null); setError(""); }}>Cancel</Button>
            </>}>
            <div className="skill-import-body">
              <div className="meta">{pack.description}</div>
              <Disclosure summary="SKILL.md"><div className="raw-code"><CodeBlock lang="Markdown">{pack.body}</CodeBlock></div></Disclosure>
              <Disclosure summary={`${pack.files.length} ${pack.files.length === 1 ? "file" : "files"}`}>
                <ul className="skill-files">{pack.files.map((f) => <li key={f.path}><code>{f.path}</code><span className="meta">{kb(f.size)}</span></li>)}</ul>
                {pack.skipped.length > 0 && <div className="meta">Left out (hidden, or not a name a skill's file can have): {pack.skipped.join(", ")}</div>}
              </Disclosure>
              <Field label="Who gets it">
                <Select value={owner} onChange={(ev) => setOwner(ev.target.value)}>
                  <option value="shared">Everyone (shared)</option>
                  {S.characters.filter(takesQuests).map((c) => <option key={c.id} value={c.id}>{who(c.id)}</option>)}
                </Select>
              </Field>
              {pack.scripts.length > 0 && (
                <fieldset className="skill-scripts">
                  <legend>Its scripts</legend>
                  <div className="pc-hint">Ticked, a script runs without asking whenever {an("crew")} member calls it exactly as written, for as long as the file stays as it is now. Unticked, it asks you each time, like any other command. Read a script before you tick it: it runs as you, outside the sandbox.</div>
                  {pack.scripts.map((s) => (
                    <div key={s.file} className="skill-script">
                      <Toggle label={<code>{s.runner} skills/{owner}/{pack.name}/{s.file}</code>} checked={scripts.includes(s.file)} onChange={(ev) => setScripts((l) => (ev.target.checked ? [...l, s.file] : l.filter((x) => x !== s.file)))} />
                      <Disclosure summary="Read it"><div className="raw-code"><CodeBlock lang={s.runner}>{s.text}</CodeBlock></div></Disclosure>
                    </div>
                  ))}
                </fieldset>
              )}
              <Field label="Other commands it may run without asking" hint={<>Each is the start of a command. They apply to the whole {w("crew")} while the skill is installed, and go when it's removed. A command still has to be one simple command that stays inside the {w("camp")}; anything else asks as usual.</>}>
                <TextArea aria-label="Other commands it may run without asking" rows={2} spellCheck={false} placeholder={"One per line, like: pnpm add"} value={commands} onChange={(ev) => setCommands(ev.target.value)} />
              </Field>
              {error && <Banner tone="bad" title={error} />}
            </div>
          </Plate>
        </form>
      )}
      {!pack && pasting === null && error && <Banner tone="bad" title={error} />}
    </div>
  );
}
