// The project dialog: name a project, say what it's about, point it at folders on your disk, pin
// references, and set its defaults. The crew is given the description, the folders, and the
// pinned references at the start of every conversation filed under the project, so the
// description is the place for standing notes: what the project is, how you like the work done
// there, what to be careful with.

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import { nameNow } from "../utils/format.ts";
import { friendlyModel } from "../utils/modelNames.ts";
import type { CampState, History, PickResult, Project, ProjectSettings } from "../types/camp.ts";
import { useModelList } from "../hooks/useModelList.ts";
import { ModelSelect } from "./ModelSelect.tsx";
import { Icon } from "./bits.tsx";
import { Dialog } from "./Dialog.tsx";
import { FieldGroup } from "./FieldGroup.tsx";
import { Banner, Button, Disclosure, Field, Input, Select, Tag, TagList, TextArea, Toggle } from "../parts/parts.tsx";

import { w } from "../utils/words.ts";
type NewFolder = { path: string; access: "read" | "write" };
const baseName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? "";

export function ProjectDialog({ S, project, onClose, onSaved }: {
  S: CampState | null;
  project: Project | null;                       // null: a new project
  onClose: () => void;
  onSaved: (history: History, projectId: string) => void;
}) {
  const general = project?.id === "general";
  const st = project?.settings ?? {};
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [links, setLinks] = useState<string[]>(project?.links ?? []);
  const [folders, setFolders] = useState<NewFolder[]>([]);          // folders to link when you save
  const [adding, setAdding] = useState(false);
  const [path, setPath] = useState("");
  const [access, setAccess] = useState<"read" | "write">("write");
  const [pins, setPins] = useState((project?.pins ?? []).join("\n"));
  const [workIn, setWorkIn] = useState(st.workIn ?? "");
  const [web, setWeb] = useState(st.web ?? "");
  const [approval, setApproval] = useState(st.approval ?? "");
  const [review, setReview] = useState(st.review ?? "");
  const [codeMap, setCodeMap] = useState(st.codeMap ?? "");
  const [budget, setBudget] = useState(st.budgetUsd ? String(st.budgetUsd) : "");
  const [agents, setAgents] = useState<NonNullable<ProjectSettings["agents"]>>(st.agents ?? {});
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const form = useId();
  const { list: models } = useModelList(S?.runtime ?? "claude-code");
  const allLinks = S?.links ?? [];
  const free = allLinks.filter((l) => !links.includes(l.name));

  useEffect(() => {
    nameInput.current?.focus();
  }, []);

  function addFolder(p: string) {
    const clean = p.trim();
    if (!clean) return;
    setFolders((list) => (list.some((f) => f.path === clean) ? list : [...list, { path: clean, access }]));
    setName((n) => (n.trim() ? n : baseName(clean))); // a project named after its folder, unless you've typed a name
    setPath("");
    setAdding(false);
  }
  // The browser can't see a folder's real path, so the camp opens your system's folder dialog.
  async function choose() {
    setError("");
    setPicking(true);
    try {
      const r = await api<PickResult>("/api/links/pick", {});
      if ("path" in r) addFolder(r.path);
      else if ("unsupported" in r) setError(r.unsupported);
    } catch (e) { setError(errorText(e)); }
    setPicking(false);
  }

  async function save(ev: FormEvent) {
    ev.preventDefault();
    if (!name.trim()) { setError("Give the project a name."); nameInput.current?.focus(); return; }
    const pending = adding && path.trim() ? [...folders, { path: path.trim(), access }] : folders;
    setSaving(true);
    setError("");
    try {
      const settings: ProjectSettings = {
        ...(workIn ? { workIn: "worktree" as const } : {}), ...(web ? { web: web as ProjectSettings["web"] } : {}),
        ...(approval ? { approval: approval as ProjectSettings["approval"] } : {}), ...(review ? { review: review as ProjectSettings["review"] } : {}), ...(codeMap ? { codeMap: "off" as const } : {}), ...(budget.trim() ? { budgetUsd: Number(budget) } : {}),
        ...(Object.keys(agents).length ? { agents } : {}),
      };
      const r = await api<{ history: History; project?: string }>("/api/history", {
        action: project ? "project.update" : "project.add",
        ...(project ? { id: project.id } : {}),
        name, description, links, pins: pins.split("\n"), settings,
        ...(pending.length ? { folders: pending } : {}),
      });
      onSaved(r.history, project?.id ?? r.project ?? "general");
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }

  const setAgent = (id: string, patch: { model?: string; effort?: string }) => setAgents((all) => {
    const next = { ...all };
    const merged = { ...(next[id] ?? {}), ...patch };
    if (!merged.model) delete next[id]; else next[id] = merged;
    return next;
  });
  const customized = [workIn, web, approval, review, codeMap, budget.trim(), Object.keys(agents).length ? "x" : ""].filter(Boolean).length;

  return (
    <Dialog title={project ? `Edit ${project.name}` : "New project"} onClose={onClose} foot={<>
      <Button variant="quiet" onClick={onClose}>Cancel</Button>
      <Button variant="primary" type="submit" form={form} disabled={saving}>{saving ? "Saving…" : project ? "Save" : "Create project"}</Button>
    </>}>
      <form id={form} className="dialog-form" onSubmit={save}>
        <Field label="Name">
          <Input ref={nameInput} value={name} maxLength={60} placeholder="e.g. mi-web-app, Home network" onChange={(ev) => setName(ev.target.value)} />
        </Field>
        <Field label="Description" hint={<>The {w("crew")} reads this at the start of every conversation in the project.</>}>
          <TextArea value={description} rows={5} maxLength={4000}
            placeholder="What this project is, how you like the work done here, and anything to be careful with."
            onChange={(ev) => setDescription(ev.target.value)} />
        </Field>

        {!general && (
          <FieldGroup label="Folders">
            {(links.length > 0 || folders.length > 0) ? (
              <TagList label="This project's folders">
                {links.map((l) => {
                  const link = allLinks.find((x) => x.name === l);
                  return (
                    <Tag key={l} title={link?.path} removeLabel={`Remove ${l} from this project`} onRemove={() => setLinks((list) => list.filter((x) => x !== l))}>
                      <Icon name="folder" /> links/{l}/ <small>{link ? (link.access === "write" ? "can edit" : "read-only") : "not linked any more"}</small>
                    </Tag>
                  );
                })}
                {folders.map((f) => (
                  <Tag key={f.path} title={f.path} removeLabel={`Don't link ${f.path}`} onRemove={() => setFolders((list) => list.filter((x) => x.path !== f.path))}>
                    <Icon name="folder" /> {baseName(f.path)} <small>{f.access === "write" ? "can edit" : "read-only"} · linked when you save</small>
                  </Tag>
                ))}
              </TagList>
            ) : <span className="pc-hint">None. The {w("crew")} won't see any of your linked folders in this project.</span>}
            <div className="dialog-folder-row">
              {free.length > 0 && (
                <Select aria-label="Add a folder that's already linked" value="" onChange={(ev) => { if (ev.target.value) setLinks((list) => [...list, ev.target.value]); }}>
                  <option value="">Add a linked folder…</option>
                  {free.map((l) => <option key={l.name} value={l.name}>{l.name} · {l.path}</option>)}
                </Select>
              )}
              <Button small onClick={() => setAdding((v) => !v)}>{adding ? "Cancel" : "Link another folder…"}</Button>
            </div>
            {adding && (
              <div className="dialog-folder">
                <div className="dialog-folder-row">
                  <Button small disabled={picking} onClick={choose}>{picking ? "Choosing…" : "Choose folder…"}</Button>
                  <Input value={path} placeholder="/Users/you/Projects/site" aria-label="Folder path" spellCheck={false} autoComplete="off"
                    onChange={(ev) => setPath(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addFolder(path); } }} />
                  <Button small onClick={() => addFolder(path)}>Add</Button>
                </div>
                <div className="link-access">
                  <Toggle kind="radio" name="projectAccess" label="Can edit" checked={access === "write"} onChange={() => setAccess("write")} />
                  <Toggle kind="radio" name="projectAccess" label="Read-only" checked={access === "read"} onChange={() => setAccess("read")} />
                </div>
              </div>
            )}
            <span className="pc-hint">The folders on your disk this project is about. Conversations here can use these and no other linked folders, unless you attach one.</span>
          </FieldGroup>
        )}

        <Field label="Pinned references" hint={<>One per line: a file as the {w("crew")} sees it (links/…, camp/wiki/…) or a web address. Files are shown to the {w("crew")} in every conversation here; addresses are listed for them to fetch.</>}>
          <TextArea value={pins} rows={2} spellCheck={false} placeholder={"links/app/docs/architecture.md\nhttps://example.com/api-reference"} onChange={(ev) => setPins(ev.target.value)} />
        </Field>

        <Disclosure summary={`Defaults for this project${customized ? ` (${customized} set)` : ""}`}>
          <div className="dialog-form">
            {!general && (
              <Field label="Where to work">
                <Select value={workIn} onChange={(ev) => setWorkIn(ev.target.value as "" | "worktree")}>
                  <option value="">The linked checkout</option>
                  <option value="worktree">A new worktree and branch for each conversation</option>
                </Select>
              </Field>
            )}
            <Field label="Web access" hint={web === "careful" ? <>This is an instruction to the {w("crew")}, not a filter: nothing checks what they search for.</> : undefined}>
              <Select value={web} onChange={(ev) => setWeb(ev.target.value as "" | "careful" | "off")}>
                <option value="">On</option>
                <option value="careful">On, but confidential: keep this project's names and code out of searches</option>
                <option value="off">Off: no web search or fetch here</option>
              </Select>
            </Field>
            <Field label="Shell commands">
              <Select value={approval} onChange={(ev) => setApproval(ev.target.value as typeof approval)}>
                <option value="">Same as the {w("camp")} ({S?.settings.approval ?? "safe"})</option>
                <option value="ask">Ask about every command</option>
                <option value="safe">Run simple read-only commands; ask about the rest</option>
                {S?.sandbox?.available && <option value="sandbox">Run the rest in the sandbox without asking</option>}
                <option value="god">God mode: run everything without asking, unsandboxed</option>
              </Select>
            </Field>
            <Field label="Review changes before reporting" hint={<>Each review is another {w("quest")}'s worth of usage. This project's page shows what its reviews have been finding.</>}>
              <Select value={review} onChange={(ev) => setReview(ev.target.value as typeof review)}>
                <option value="">Same as the {w("camp")} ({S?.settings.reviewChanges ? "on" : "off"})</option>
                <option value="on">Always here: the {nameNow("Warden")} reads the diff first</option>
                <option value="off">Never here</option>
              </Select>
            </Field>
            <Field label="Code map" hint="About 1,500 tokens per run, drawn from the linked folders' last commit.">
              <Select value={codeMap} onChange={(ev) => setCodeMap(ev.target.value as typeof codeMap)}>
                <option value="">On: the {nameNow("Artificer")}, {nameNow("Warden")} and {nameNow("Wizard")} start with a map of the code that bears on the task</option>
                <option value="off">Off here</option>
              </Select>
            </Field>
            <Field label={<>Budget per {w("expedition")} ($)</>}>
              <Input type="number" min="0" step="0.25" value={budget} placeholder={S?.budgetUsd ? `Same as the ${w("camp")} ($${S.budgetUsd})` : `Same as the ${w("camp")} (none)`} onChange={(ev) => setBudget(ev.target.value)} />
            </Field>
            <FieldGroup label="Models">
              {S?.characters.map((c) => {
                const mine = agents[c.id];
                const efforts = models?.models.find((m) => m.id === mine?.model)?.efforts ?? [];
                return (
                  <div key={c.id} className="dialog-model">
                    <span>{c.emoji} {c.name}</span>
                    <ModelSelect label={`${c.name}'s model in this project`} value={mine?.model ?? ""} models={models?.models} auto
                      extras={[{ value: "", label: `Same as the ${w("camp")} (${friendlyModel(c.model, undefined, models?.models)})` }]} onChange={(v) => setAgent(c.id, { model: v, effort: "" })} />
                    <Select aria-label={`${c.name}'s effort in this project`} value={mine?.effort ?? ""} disabled={!mine?.model} onChange={(ev) => setAgent(c.id, { effort: ev.target.value })}>
                      <option value="">default effort</option>
                      {efforts.map((e) => <option key={e} value={e}>{e}</option>)}
                    </Select>
                  </div>
                );
              })}
            </FieldGroup>
          </div>
        </Disclosure>

        {error && <Banner tone="bad" title={error} />}
      </form>
    </Dialog>
  );
}
