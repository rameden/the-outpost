// The project dialog: name a project, say what it's about, point it at folders on your disk, pin
// references, and set its defaults. The crew is given the description, the folders, and the
// pinned references at the start of every conversation filed under the project, so the
// description is the place for standing notes: what the project is, how you like the work done
// there, what to be careful with.
//
// It's the catalog's ProjectDialog card: a wide Dialog whose head and foot stay put, FolderList and
// FolderAdd for the folders, RefList for the references, and the defaults as SettingRows.

import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { cClass, nameNow, takesQuests } from "../utils/format.ts";
import { friendlyModel } from "../utils/modelNames.ts";
import type { CampState, History, PickResult, Project, ProjectSettings, RemoteServer } from "../types/camp.ts";
import { useModelList } from "../hooks/useModelList.ts";
import { ModelSelect } from "./ModelSelect.tsx";
import { partCrew, ringOf } from "./CrewPicture.tsx";
import { Layer } from "./Dialog.tsx";
import { Avatar, Button, CheckList, Count, Dialog, Disclosure, Field, FolderAdd, FolderList, Input, ModelRow, RefList, Select, SettingRow, TextArea, Toggle, type Crew, type FolderRow } from "../parts/parts.tsx";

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
  const [pins, setPins] = useState<string[]>(project?.pins ?? []);
  const [pinDraft, setPinDraft] = useState("");                     // typed into the box and not pinned yet
  const [workIn, setWorkIn] = useState(st.workIn ?? "");
  const [web, setWeb] = useState(st.web ?? "");
  // The remote connectors this project uses while it's confidential (the rest are left out of it), each
  // with the host it was switched on for: one that's reached somewhere else now is off until it's switched on again.
  // and the ones there are to switch on: asked for when their row is first shown.
  const [connectors, setConnectors] = useState<Record<string, string>>(st.connectors ?? {});
  const [remote, setRemote] = useState<RemoteServer[] | null>(null);
  const [approval, setApproval] = useState(st.approval ?? "");
  const [review, setReview] = useState(st.review ?? "");
  const [codeMap, setCodeMap] = useState(st.codeMap ?? "");
  const [budget, setBudget] = useState(st.budgetUsd ? String(st.budgetUsd) : "");
  const [agents, setAgents] = useState<NonNullable<ProjectSettings["agents"]>>(st.agents ?? {});
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The defaults are drawn once they're opened, not hidden until then: a row's long help measures itself
  // when it's first drawn, to know whether to offer More.
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const connectorsShown = defaultsOpen && web === "careful";
  useEffect(() => {
    if (!connectorsShown || remote) return;
    let gone = false;
    api<{ servers: RemoteServer[] }>("/api/mcp/remote").then((r) => { if (!gone) setRemote(Array.isArray(r.servers) ? r.servers : []); }, () => { /* no row: the list stays as it was saved */ });
    return () => { gone = true; };
  }, [connectorsShown, remote]);
  // From another machine one can be switched off, and not on (the server says so too).
  const away = S?.here === false;
  const { list: models } = useModelList(S?.runtime ?? "claude-code");
  const allLinks = S?.links ?? [];
  const free = allLinks.filter((l) => !links.includes(l.name));

  function addFolder(p: string) {
    const clean = p.trim();
    if (!clean) return;
    setFolders((list) => (list.some((f) => f.path === clean) ? list : [...list, { path: clean, access }]));
    setName((n) => (n.trim() ? n : baseName(clean))); // a project named after its folder, unless you've typed a name
    setError("");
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

  async function save() {
    if (saving) return;
    if (!name.trim()) { setError("Give the project a name."); nameInput.current?.focus(); return; }
    // A path typed and not added, or a reference typed and not pinned, is saved too.
    const pending = adding && path.trim() ? [...folders, { path: path.trim(), access }] : folders;
    const typed = pinDraft.split("\n").map((s) => s.trim()).filter((s) => s && !pins.includes(s));
    setSaving(true);
    setError("");
    try {
      const settings: ProjectSettings = {
        ...(workIn ? { workIn: "worktree" as const } : {}), ...(web ? { web: web as ProjectSettings["web"] } : {}),
        ...(web === "careful" && Object.keys(connectors).length ? { connectors } : {}),
        ...(approval ? { approval: approval as ProjectSettings["approval"] } : {}), ...(review ? { review: review as ProjectSettings["review"] } : {}), ...(codeMap ? { codeMap: "off" as const } : {}), ...(budget.trim() ? { budgetUsd: Number(budget) } : {}),
        ...(Object.keys(agents).length ? { agents } : {}),
      };
      const r = await api<{ history: History; project?: string }>("/api/history", {
        action: project ? "project.update" : "project.add",
        ...(project ? { id: project.id } : {}),
        name, description, links, pins: [...pins, ...new Set(typed)], settings,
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

  // The folders, one row each: those already linked (a link that's gone says so), then the ones to link on save.
  const rows: FolderRow[] = [
    ...links.map((l) => {
      const link = allLinks.find((x) => x.name === l);
      return { name: l, path: link?.path, access: link?.access ?? "read" as const, missing: !link };
    }),
    ...folders.map((f) => ({ name: baseName(f.path), path: f.path, access: f.access, note: "linked when you save" })),
  ];
  const removeRow = (i: number) => (i < links.length ? setLinks((list) => list.filter((_, j) => j !== i)) : setFolders((list) => list.filter((_, j) => j !== i - links.length)));

  return (
    <Layer>
      <Dialog wide title={project ? `Edit ${project.name}` : "New project"} sub={project ? undefined : `Read by the ${w("crew")} at the start of every conversation filed here`}
        onClose={() => { if (!saving) onClose(); }} onSubmit={() => void save()} closeOnScrim={false}
        foot={<>
          {error && <p className="pc-wizard__error" role="alert">{error}</p>}
          <Button variant="quiet" disabled={saving} onClick={onClose} style={{ marginLeft: "auto" }}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={saving} onClick={(ev) => { ev.preventDefault(); void save(); }}>{saving ? "Saving…" : project ? "Save" : "Create project"}</Button>
        </>}>
        <Field label="Name" error={!!error && !name.trim()}>
          <Input ref={nameInput} data-autofocus value={name} maxLength={60} placeholder="mi-web-app, Home network…" onChange={(ev) => { setName(ev.target.value); setError(""); }} />
        </Field>
        <Field label="Description" hint="What this project is, how you like the work done here, and anything to be careful with.">
          <TextArea value={description} rows={4} maxLength={4000} onChange={(ev) => setDescription(ev.target.value)} />
        </Field>

        {!general && (
          <Field label="Folders" hint="The folders on your disk this project is about. Conversations here use these and no other linked folders, unless you attach one.">
            <FolderList label="This project's folders" folders={rows} onRemove={removeRow} empty={`None yet. The ${w("crew")} won't see any of your linked folders in this project.`} />
            {adding ? (
              <FolderAdd path={path} onPath={setPath} access={access} onAccess={setAccess} onAdd={() => addFolder(path)} onChoose={() => void choose()} choosing={picking}
                onCancel={() => { setAdding(false); setPath(""); }} words={{ crew: w("crew") }} />
            ) : (
              <div className="pc-projfolders__more">
                {free.length > 0 && (
                  <Select aria-label="Add a folder that's already linked" value="" onChange={(ev) => { if (ev.target.value) setLinks((list) => [...list, ev.target.value]); }}>
                    <option value="">Add a linked folder…</option>
                    {free.map((l) => <option key={l.name} value={l.name}>{l.name} · {l.path}</option>)}
                  </Select>
                )}
                <Button small icon="plus" onClick={() => setAdding(true)}>Link another folder</Button>
              </div>
            )}
          </Field>
        )}

        <Field label="Pinned references" hint={`A file as the ${w("crew")} sees it (links/…, camp/wiki/…) is shown to them in every conversation here. A web address is listed for them to fetch.`}>
          <RefList items={pins} onChange={setPins} onDraft={setPinDraft} />
        </Field>

        <Disclosure summary="Defaults for this project" meta={customized ? <Count>{customized} set</Count> : `Same as the ${w("camp")}`} open={defaultsOpen} onToggle={setDefaultsOpen}>
          {defaultsOpen && <div className="pc-projdefaults">
            {!general && (
              <SettingRow label="Where to work" help="A worktree comes with a branch of its own.">
                <Select aria-label="Where to work" value={workIn} onChange={(ev) => setWorkIn(ev.target.value as "" | "worktree")}>
                  <option value="">The linked checkout</option>
                  <option value="worktree">A new worktree for each conversation</option>
                </Select>
              </SettingRow>
            )}
            <SettingRow label="Web access" help={web === "careful" ? `This is an instruction to the ${w("crew")}, not a filter: nothing checks what they search for.` : web === "off" ? `The ${w("crew")} can't search or fetch, their browser opens only pages on this machine, a sandboxed command reaches no other host, and MCP servers are left out unless marked noWeb.` : "Confidential keeps this project's names and code out of searches."}>
              <Select aria-label="Web access" value={web} onChange={(ev) => setWeb(ev.target.value as "" | "careful" | "off")}>
                <option value="">On</option>
                <option value="careful">On, confidential</option>
                <option value="off">Off: nothing beyond this machine</option>
              </Select>
            </SettingRow>
            {connectorsShown && !!remote?.length && (
              <SettingRow label="Connectors" wide help={`A remote connector is left out of a confidential project: what the ${w("crew")} sends it leaves this machine. Switch one on to use it in this project.${away ? ` One is switched on only on the ${w("camp")}'s own machine; from here you can switch one off.` : ""}`}>
                <CheckList label="Connectors used in this project" onChange={() => {}} items={remote.map((r) => {
                  const isOn = (at: Record<string, string> | undefined) => !!r.host && at?.[r.name] === r.host, on = r.confidentialOk || isOn(connectors);
                  return {
                    id: r.name, label: r.name, checked: on,
                    detail: <>{r.host}{r.confidentialOk && <> · on in every confidential project (<code>"confidentialOk"</code> in camp/mcp.json)</>}</>,
                    control: <Toggle kind="switch" label={on ? "On" : "Off"} aria-label={`Use ${r.name} in this project`} checked={on}
                      disabled={r.confidentialOk || !r.host || (away && !isOn(st.connectors))}
                      onChange={(ev) => {
                        const { [r.name]: _, ...rest } = connectors;
                        setConnectors(ev.target.checked && r.host ? { ...rest, [r.name]: r.host } : rest);
                      }} />,
                  };
                })} />
              </SettingRow>
            )}
            <SettingRow label="Shell commands">
              <Select aria-label="Shell commands" value={approval} onChange={(ev) => setApproval(ev.target.value as typeof approval)}>
                <option value="">Same as the {w("camp")} ({S?.settings.approval ?? "safe"})</option>
                <option value="ask">Ask about every command</option>
                <option value="safe">Run simple read-only ones, ask about the rest</option>
                {S?.sandbox?.available && <option value="sandbox">Run the rest in the sandbox</option>}
                <option value="god">Run everything, unsandboxed</option>
              </Select>
            </SettingRow>
            <SettingRow label="Review before reporting" help={`The ${nameNow("Warden")} reads the diff first. Each review is another ${w("quest")}'s worth of usage. This project's page shows what its reviews have been finding.`}>
              <Select aria-label="Review before reporting" value={review} onChange={(ev) => setReview(ev.target.value as typeof review)}>
                <option value="">Same as the {w("camp")} ({S?.settings.reviewChanges ? "on" : "off"})</option>
                <option value="on">Always here</option>
                <option value="off">Never here</option>
              </Select>
            </SettingRow>
            <SettingRow label="Code map" help={`The ${nameNow("Artificer")}, ${nameNow("Warden")}, ${nameNow("Wizard")} and ${nameNow("Surveyor")} start with a map of the code that bears on the task. About 1,500 tokens a run, drawn from the linked folders' last commit.`}>
              <Select aria-label="Code map" value={codeMap} onChange={(ev) => setCodeMap(ev.target.value as typeof codeMap)}>
                <option value="">On</option>
                <option value="off">Off here</option>
              </Select>
            </SettingRow>
            <SettingRow label={<>Budget per {w("expedition")}</>}>
              <Input type="number" min="0" step="0.25" inputMode="decimal" aria-label="Budget in dollars" value={budget}
                placeholder={S?.budgetUsd ? `Same as the ${w("camp")} ($${S.budgetUsd})` : `Same as the ${w("camp")} (none)`} onChange={(ev) => setBudget(ev.target.value)} />
            </SettingRow>
            <SettingRow label="Models" wide>
              {S?.characters.filter(takesQuests).map((c) => {
                const mine = agents[c.id];
                const efforts = models?.models.find((m) => m.id === mine?.model)?.efforts ?? [];
                const crew: Crew = partCrew(c.id);
                return (
                  <ModelRow key={c.id} crew={crew} name={c.name} avatar={<Avatar crew={crew} size={22} className={cClass(c.name) || undefined} {...ringOf(c.id, c.emoji)} />}>
                    <ModelSelect label={`${c.name}'s model in this project`} value={mine?.model ?? ""} models={models?.models} auto
                      extras={[{ value: "", label: `Same as the ${w("camp")} (${friendlyModel(c.model, undefined, models?.models)})` }]} onChange={(v) => setAgent(c.id, { model: v, effort: "" })} />
                    <Select aria-label={`${c.name}'s effort in this project`} value={mine?.effort ?? ""} disabled={!mine?.model || !efforts.length} onChange={(ev) => setAgent(c.id, { effort: ev.target.value })}>
                      <option value="">Default effort</option>
                      {efforts.map((e) => <option key={e} value={e}>{e}</option>)}
                    </Select>
                  </ModelRow>
                );
              })}
            </SettingRow>
          </div>}
        </Disclosure>
      </Dialog>
    </Layer>
  );
}
