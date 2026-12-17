// Adding a skill: a packaged one, a .skill file (a zip of a skill's folder: SKILL.md beside its
// scripts and reference pages), or a SKILL.md on its own, pasted or chosen as a .md file. The
// camp shows what's in it (nothing is written and nothing in it runs), and only then do you
// install it: who gets it, and which of its commands, if any, may run without asking.

import { useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { toBase64 } from "../services/upload.service.ts";
import type { CampState, PackPreview } from "../types/camp.ts";

import { w, a as an } from "../utils/words.ts";
const MAX = 8 * 1024 * 1024;
const kb = (n: number) => (n < 1024 ? `${n} B` : `${Math.round(n / 102.4) / 10} KB`);

export function SkillImport({ S, refresh }: { S: CampState; refresh: () => void }) {
  const pick = useRef<HTMLInputElement>(null);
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
  const who = (id: string) => { const c = S.characters.find((x) => x.id === id); return c ? `${c.emoji} ${c.name} only` : id; };

  return (
    <div className="wiki-group skill-import">
      <h4>Add a skill</h4>
      <p>Paste a SKILL.md, or choose one: a <code>.md</code> file, or a <code>.skill</code> file (a zip of a skill's folder: its SKILL.md, with any scripts and reference pages beside it). Either way it only opens for you to look at first.</p>
      <input ref={pick} type="file" accept=".skill,.zip,application/zip,.md,text/markdown" hidden aria-label="A .skill or SKILL.md file" onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) void open(f); }} />
      {!pack && pasting === null && <div className="card-actions">
        <button type="button" className="btn small" disabled={busy} onClick={() => { setError(""); setDone(""); setPasting(""); }}>Paste a SKILL.md…</button>
        <button type="button" className="btn small" disabled={busy} onClick={() => pick.current?.click()}>{busy ? "Opening…" : "Choose a file…"}</button>
        {done && <span className="meta" role="status">{done}</span>}
      </div>}
      {!pack && pasting !== null && (
        <form className="card" aria-label="Paste a SKILL.md" onSubmit={(ev) => { ev.preventDefault(); paste(); }}>
          <label className="field">SKILL.md
            <textarea aria-label="SKILL.md" rows={12} spellCheck={false} autoFocus value={pasting} onChange={(ev) => setPasting(ev.target.value)}
              placeholder={"---\nname: code-tldr\ndescription: When to use it, in one line.\n---\n\n# What it does\n\nThe steps…"} />
            <span className="field-hint">It starts with its front matter: <code>name:</code> in kebab-case and a one-line <code>description:</code>, between two <code>---</code> lines.</span>
          </label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="card-actions">
            <button type="submit" className="btn small primary" disabled={busy || !pasting.trim()}>{busy ? "Opening…" : "Look at it"}</button>
            <button type="button" className="btn small" onClick={() => { setPasting(null); setError(""); }}>Cancel</button>
          </div>
        </form>
      )}
      {pack && (
        <form className="card" aria-label={`Install ${pack.name}`} onSubmit={(ev) => { ev.preventDefault(); void install(); }}>
          <div className="card-top"><span className="who">{pack.name}</span><span className={replaces ? "pill live" : "pill"}>{replaces ? "Replaces the one installed" : "Not installed yet"}</span></div>
          <div className="meta">{pack.description}</div>
          <details><summary>SKILL.md</summary><pre className="raw">{pack.body}</pre></details>
          <details><summary>{pack.files.length} {pack.files.length === 1 ? "file" : "files"}</summary>
            <ul className="skill-files">{pack.files.map((f) => <li key={f.path}><code>{f.path}</code><span className="meta">{kb(f.size)}</span></li>)}</ul>
            {pack.skipped.length > 0 && <div className="meta">Left out (hidden, or not a name a skill's file can have): {pack.skipped.join(", ")}</div>}
          </details>
          <label className="field">Who gets it
            <select value={owner} onChange={(ev) => setOwner(ev.target.value)}>
              <option value="shared">Everyone (shared)</option>
              {S.characters.map((c) => <option key={c.id} value={c.id}>{who(c.id)}</option>)}
            </select>
          </label>
          {pack.scripts.length > 0 && (
            <fieldset className="skill-scripts">
              <legend>Its scripts</legend>
              <div className="field-hint">Ticked, a script runs without asking whenever {an("crew")} member calls it exactly as written, for as long as the file stays as it is now. Unticked, it asks you each time, like any other command. Read a script before you tick it: it runs as you, outside the sandbox.</div>
              {pack.scripts.map((s) => (
                <div key={s.file} className="skill-script">
                  <label className="dialog-check"><input type="checkbox" checked={scripts.includes(s.file)} onChange={(ev) => setScripts((l) => (ev.target.checked ? [...l, s.file] : l.filter((x) => x !== s.file)))} />
                    <code>{s.runner} skills/{owner}/{pack.name}/{s.file}</code></label>
                  <details><summary>Read it</summary><pre className="raw">{s.text}</pre></details>
                </div>
              ))}
            </fieldset>
          )}
          <label className="field">Other commands it may run without asking
            <textarea aria-label="Other commands it may run without asking" rows={2} spellCheck={false} placeholder={"One per line, like: pnpm add"} value={commands} onChange={(ev) => setCommands(ev.target.value)} />
            <span className="field-hint">Each is the start of a command. They apply to the whole {w("crew")} while the skill is installed, and go when it's removed. A command still has to be one simple command that stays inside the {w("camp")}; anything else asks as usual.</span>
          </label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="card-actions">
            <button type="submit" className="btn small primary" disabled={busy}>{busy ? "Installing…" : replaces ? "Replace the installed skill" : "Install"}</button>
            <button type="button" className="btn small" onClick={() => { setPack(null); setError(""); }}>Cancel</button>
          </div>
        </form>
      )}
      {!pack && pasting === null && error && <div className="form-error" role="alert">{error}</div>}
    </div>
  );
}
