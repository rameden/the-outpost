// Settings → Approvals: how much the crew's shell commands may do without asking, and the lists that say so.
import { useEffect, useState } from "react";
import { api } from "../services/api.service.ts";
import { nameNow, plural } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { tryIt } from "../components/StatusLine.tsx";
import { Banner, Button, Choices, Disclosure, Input, SettingRow, Tag, TagList, TextArea, Toggle } from "../parts/parts.tsx";
import { CampHooks } from "../panels/Connectors.tsx";
import { everyFolderNoted } from "../stores/prefs.store.ts";

// away: this browser isn't on the camp's own machine, where a rule can only be made stricter.
// "shorter": the list may lose lines, not gain them (what's allowed); "longer": the other way
// round (what's refused or asked about). A save that would loosen is held back here, with why;
// the camp refuses it too (loosensShell in settings.ts).
function ListEditor({ label, value, placeholder, onSave, away }: { label: string; value: string[]; placeholder: string; onSave: (lines: string[]) => void; away?: "shorter" | "longer" }) {
  const saved = value.join("\n");
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const tidy = (l: string) => l.trim().replace(/\s+/g, " ");
  const now = text.split("\n").map(tidy).filter(Boolean);
  const loosens = away === "shorter" ? now.some((l) => !value.includes(l)) : away === "longer" ? value.some((l) => !now.includes(l)) : false;
  return (
    <div className="list-edit">
      <TextArea aria-label={label} spellCheck={false} placeholder={placeholder} value={text} onChange={(ev) => setText(ev.target.value)} />
      <div><Button small variant="primary" aria-label={`Save ${label.toLowerCase()}`} disabled={text === saved || loosens} onClick={() => onSave(text.split("\n"))}>Save</Button></div>
      {loosens && <div className="pc-hint" role="note">{away === "shorter" ? "Lines are added" : "Lines are changed or taken out"} only on the {w("camp")}'s own machine. From here you can {away === "shorter" ? "take lines out" : "add lines"}.</div>}
    </div>
  );
}

// What "Always allow" kept: folded to a count (a long-lived outpost collects a hundred of them), with
// a search, the folder each holds in and a Remove beside it, and one button that clears the lot.
// folder: null for one with no folder (kept before folders were saved), which holds in every folder.
// kind "allow": a pattern kept with "Always allow commands like this", which covers the commands like it.
type Kept = { line: string; kind: "exact" | "allow"; folder: string | null; where: string };
const EVERYWHERE = "Every folder";
function AllowedList({ exact, folders, refresh }: { exact: string[]; folders: CampState["settings"]["allowedIn"]; refresh: () => void }) {
  const [find, setFind] = useState("");
  const own = `This ${w("camp")}'s folder`;
  const kept: Kept[] = [
    ...exact.map((line): Kept => ({ line, kind: "exact", folder: null, where: EVERYWHERE })),
    ...folders.flatMap((f) => [
      ...f.exact.map((line): Kept => ({ line, kind: "exact", folder: f.folder, where: f.where ?? own })),
      ...f.allow.map((line): Kept => ({ line, kind: "allow", folder: f.folder, where: f.where ?? own })),
    ]),
  ];
  if (!kept.length) return <div className="meta">None yet.</div>;
  const q = find.trim().toLowerCase();
  const shownNow = q ? kept.filter((k) => k.line.toLowerCase().includes(q) || k.where.toLowerCase().includes(q)) : kept;
  const remove = (k: Kept) => tryIt(() => (k.folder === null
    ? api("/api/shell", { exact: exact.filter((x) => x !== k.line) })
    : api("/api/shell/forget", { folder: k.folder, kind: k.kind, line: k.line })), refresh);
  const removeAll = async () => {
    if (!(await ask({ title: `Remove all ${kept.length} always-allowed ${plural(kept.length, "command")}?`, body: "You'll be asked about each of them again the next time it comes up.", action: "Remove all", danger: true }))) return;
    void tryIt(async () => {
      if (exact.length) await api("/api/shell", { exact: [] });
      if (folders.length) await api("/api/shell/forget", { all: true });
    }, refresh);
  };
  return (
    <div className="exact-fold">
    <Disclosure summary={`${kept.length} ${plural(kept.length, "command")}`}>
      <div className="exact-tools">
        <Input type="search" placeholder="Search these commands and folders…" aria-label="Search always-allowed commands" value={find} onChange={(ev) => setFind(ev.target.value)} />
        <Button small variant="danger" onClick={removeAll}>Remove all</Button>
      </div>
      {q && <div className="meta" role="status">{shownNow.length ? `${shownNow.length} of ${kept.length} match` : "None match."}</div>}
      <ul className="exact-list">
        {shownNow.map((k) => (
          <li key={`${k.folder ?? ""}\n${k.kind}\n${k.line}`}><code>{k.line}</code>
            {k.kind === "allow" && <Tag>and commands like it</Tag>}
            <Tag title={k.folder ?? "Kept before the folder was saved with each one: it holds in every folder"}>{k.where}</Tag>
            <Button small variant="danger" aria-label={`Remove ${k.line} (${k.where})`} onClick={() => remove(k)}>Remove</Button>
          </li>
        ))}
      </ul>
    </Disclosure>
    </div>
  );
}

// What you allowed with no folder: the lines of your allow-list (where a pattern kept from a card
// went before approvals were kept by folder) and the commands marked Every folder. Nothing was
// moved when folders came in, so this says once that they still reach everywhere, until you've
// said to keep them. Removing is done below, a line at a time.
function EveryFolderNote({ count }: { count: number }) {
  const noted = everyFolderNoted.use();
  if (!count || noted) return null;
  return (
    <Banner tone="wait" title={`${count} ${plural(count, "line")} you allowed ${count === 1 ? "applies" : "apply"} in every folder`}
      actions={<Button small onClick={() => everyFolderNoted.set(true)}>Keep them</Button>}>
      The lines of your allow-list, and the commands marked {EVERYWHERE} under Always allowed, have no folder: each runs without asking in every linked folder and in this {w("camp")}'s own. What an approval keeps now is kept for the folder it was given in; these were left as they were. Remove the ones you don't want below, or keep them.
    </Banner>
  );
}

export function Approvals({ S, refresh }: { S: CampState; refresh: () => void }) {
  const st = S.settings;
  const noSandbox = S.sandbox.available ? undefined : "Needs macOS (sandbox-exec), or Linux with bubblewrap (bwrap) installed.";
  // From another machine (over the network) these only get stricter:
  // what would loosen them is shown as it is, and says where it's changed. The camp refuses it too.
  const away = S.here === false;
  const LEVELS = ["ask", "safe", "sandbox", "god"];
  const higher = (id: string) => (away && LEVELS.indexOf(id) > LEVELS.indexOf(st.approval) ? `Raised only on the ${w("camp")}'s own machine.` : undefined);
  const onlyThere = <span className="pc-hint" role="note">Turned on only on the {w("camp")}'s own machine.</span>;
  return (
    <>
      {S.settingsTrouble && <Banner tone="bad" title="The settings file can't be used.">{S.settingsTrouble}</Banner>}
      {away && <p className="pc-setnote" role="note">You're on another machine. From here these can be made stricter, not looser: a higher approval level, a looser rule, the reviewer and letting the {w("crew")} edit the {w("camp")}'s own code are changed only on the {w("camp")}'s own machine, in a browser there.</p>}
      <SettingRow label="Approval level" help={`What the ${w("crew")}'s shell commands may do without asking you. Plans, new scheduled jobs and connector writes always ask. A card waits a day for your answer: then it lapses, and its run stops there and waits for you to resume it.`} wide>
        <Choices name="Approval level" value={st.approval} onChange={(level) => tryIt(() => api("/api/approvals", { level }), refresh)} options={[
          { id: "ask", label: "Ask every time", help: "Every command waits for your OK, even ls and git status. Your allow-lists below are ignored." },
          { id: "safe", label: "Allow safe commands (default)", help: "Simple read-only commands (ls, git status, git diff…) and your allow-lists run; everything else asks.", disabled: higher("safe") },
          { id: "sandbox", label: "Sandbox the rest", help: `Everything else runs without asking, with no network and writes only inside the project and the ${w("crew")}’s own outputs. Installs and pushes still ask. On macOS the sandbox can’t keep a server it starts to localhost, so one that listens on every address can be reached from your network.`, disabled: noSandbox ?? higher("sandbox") },
          { id: "god", label: "God mode", help: `Every command runs without asking, outside the sandbox: installs, pushes, the network, and changes to any file you can change. Nothing stands between the ${w("crew")} and your computer except your “Never run” and “Always ask” rules below. Scheduled jobs still run in the sandbox.`, disabled: higher("god") },
        ]} />
      </SettingRow>
      <SettingRow label="Hosts the sandbox can reach" help={S.sandbox.kind === "bwrap"
        ? "On Linux the sandbox has no network at all for now, so this list isn't used: commands that need the network ask to run outside it."
        : <>Sandboxed commands can reach these hosts, and only these, through a proxy the {w("camp")} runs, so installs and fetches stop asking. One per line; <code>*.github.com</code> covers its subdomains. Tools that ignore proxy settings still get no network.</>} wide>
        <ListEditor label="Hosts the sandbox can reach" value={st.allowHosts} placeholder={"registry.npmjs.org\npypi.org\nfiles.pythonhosted.org"} onSave={(allowHosts) => tryIt(() => api("/api/shell", { allowHosts }), refresh)} away={away ? "shorter" : undefined} />
      </SettingRow>
      <SettingRow label="Never run" help={<>Commands that never run, whatever else allows them: not with your OK, not in the sandbox. One per line; <code>*</code> matches anything. A rule is matched against each command a line runs, read as the shell will run it, so <code>git push*</code> also stops <code>cd web &amp;&amp; git -C web push</code>, <code>sudo git push</code> and <code>sh -c "git push"</code>. A command that can't be read in full (part of it comes from a variable or another command, or a shell is handed its commands from somewhere else) asks you instead, if a rule could be about it. So does one that names a rule's command inside another program's arguments or code, like <code>ssh host git push</code> or <code>python3 -c '…git push…'</code>: whether it runs there can't be told. And so does one the {w("crew")} runs that names a script with a rule's command in it: a script file (<code>sh ship.sh</code>, <code>node release.js</code>) or the package.json script an <code>npm run</code> names is read first. A rule can't see what that script goes on to run by a name of its own (another script, a git alias, a make target), a command that code puts together from pieces, or one that reaches another program whole from a variable or from a file piped into it: to keep those from running, name the script or the program in a rule of its own.</>} wide>
        <ListEditor label="Commands that never run" value={st.deny} placeholder={"git push*\nrm -rf *"} onSave={(deny) => tryIt(() => api("/api/shell", { deny }), refresh)} away={away ? "longer" : undefined} />
      </SettingRow>
      <SettingRow label="Always ask" help="Commands that always wait for your OK, even where the sandbox or your allow-list would run them. Same patterns as above, matched the same way." wide>
        <ListEditor label="Commands that always ask" value={st.askAlways} placeholder={"npm install*\ngit commit*"} onSave={(ask) => tryIt(() => api("/api/shell", { ask }), refresh)} away={away ? "longer" : undefined} />
      </SettingRow>
      <SettingRow label="Approval reviewer" help="Before a command waits for you, the smallest model looks at it. It can run a routine one (tests, builds, formatters, read-only commands) and says so in the feed, or leave it for you with its reason. It never declines for you, and it can't clear anything with sudo, deleting, pushing, installs or the network, or anything in a scheduled job. Each look is a small call.">
        <Toggle kind="switch" label={st.reviewer ? "On" : "Off"} aria-label="Approval reviewer" checked={st.reviewer} disabled={away && !st.reviewer} onChange={(ev) => tryIt(() => api("/api/shell-reviewer", { on: ev.target.checked }), refresh)} />
        {away && !st.reviewer && onlyThere}
      </SettingRow>
      <SettingRow label="Approvals in plain words" help="When a shell command or a connector call waits for you, the smallest model adds a short summary to its card: what it does, what it changes, what it contacts outside this machine, and anything worth a second look. It's a reading aid: it never approves anything, it can be wrong, and what runs is the command on the card. Each summary is one small call (free if your small jobs run on a free model, under Models); the same command isn't summarized twice.">
        <Toggle kind="switch" label={st.plainApprovals ? "On" : "Off"} aria-label="Approvals in plain words" checked={st.plainApprovals} onChange={(ev) => tryIt(() => api("/api/plain-approvals", { on: ev.target.checked }), refresh)} />
      </SettingRow>
      <EveryFolderNote count={st.allow.length + st.exact.length} />
      <SettingRow label="Your allow-list" help={<>Command prefixes that run without asking, one per line. <code>npm run build</code> also allows <code>npm run build --watch</code>, and <code>*</code> matches anything (<code>npm run test:*</code>). A line here covers a command only as it's written: <code>npm test</code> doesn't allow <code>sudo npm test</code>. A command can be wrapped and still match: a <code>cd</code> into a linked folder first, <code>export PATH=…</code> of the usual tool folders, a <code>TZ=UTC</code>-style prefix, and <code>2&gt;&amp;1 | tail -30; echo "EXIT: $?"</code> after it. Every other part of the command has to match a line here or a built-in safe command, or you're asked. Never run and Always ask win over this list. Test runners run project code the {nameNow("Artificer")} can edit, so add them only if that's fine with you. A line here holds in every folder; in a scheduled job or a trigger, with nobody here, what it allows runs inside the sandbox, and on a machine with no sandbox it isn't run.</>} wide>
        <ListEditor label="Allowed command prefixes" value={st.allow} placeholder={"npm run build\npytest"} onSave={(allow) => tryIt(() => api("/api/shell", { allow }), refresh)} away={away ? "shorter" : undefined} />
      </SettingRow>
      <SettingRow label="Always allowed" help="What you chose “Always allow” for on an approval, each with the folder it was allowed in: it runs without asking there, and asks everywhere else. An exact command matches only itself, letter for letter; one kept with “Always allow commands like this” covers the commands like it. One marked Every folder was kept before the folder was saved with it: it still runs anywhere while you're here. In a scheduled job or a trigger, with nobody here, anything on this list runs inside the sandbox, and on a machine with no sandbox it isn't run. Remove one to be asked again." wide>
        <AllowedList exact={st.exact} folders={st.allowedIn ?? []} refresh={refresh} />
      </SettingRow>
      <SettingRow label="Built-in safe commands" help="Always allowed at the default level." wide>
        <TagList label="Built-in safe commands">{st.defaultAllow.map((c) => <Tag key={c}>{c}</Tag>)}</TagList>
      </SettingRow>
      <SettingRow label={`Let the ${w("crew")} edit the ${w("camp")}'s own code`} help={`Everything in the folder the ${w("camp")}'s own code runs from is read-only to the ${w("crew")}'s file tools and sandboxed commands unless this is on: its source, scripts, the page, packages and git settings (a notes/ folder there aside). On, they can change any of it. Leave it off unless you're asking them to improve the ${w("camp")} itself.`}>
        <Toggle kind="switch" label={st.selfEdit ? "On" : "Off"} aria-label={`Let the ${w("crew")} edit the ${w("camp")}'s own code`} checked={st.selfEdit} disabled={away && !st.selfEdit}
          onChange={async (ev) => { const on = ev.target.checked; if (!on || await ask({ title: `Let the ${w("crew")} change the ${w("camp")}'s own source code?`, action: "Let them", danger: true })) void tryIt(() => api("/api/self-edit", { on }), refresh); }} />
        {away && !st.selfEdit && onlyThere}
      </SettingRow>
      <SettingRow label="Hooks for every conversation" help={<>Commands the {w("camp")} runs by itself, as you, in its own folder: when a conversation starts (a message, a scheduled job, a trigger), or when you send a message, before it's queued. They get JSON on stdin, as Claude Code's hooks do (the message is <code>prompt</code>). What they print, or give as <code>additionalContext</code>, goes to the run as context; on a message, exit 2 (or <code>{'{"decision": "block", "reason": …}'}</code>) stops it, and the feed says why. Hooks for a folder's tool calls are in that folder's settings.</>} wide>
        <CampHooks hooks={st.campHooks} refresh={refresh} away={away} />
      </SettingRow>
    </>
  );
}
