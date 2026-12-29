// Slack on the page (Settings → Connectors): the two tokens, who may talk to the outpost, and
// whether it's connected. The tokens are typed here and sent to the camp once; they're kept on
// this machine and never sent back to the page, so the boxes are empty again once they're saved.

import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { Banner, Button, Disclosure, Field, Input, Plate, PlateBody, Select, SettingsNote, SettingsSub, Stamp } from "../parts/parts.tsx";
import { ask } from "./Confirm.tsx";
import { w as word } from "../utils/words.ts";
import { outpostName } from "../config/outpost.ts";
import { slackAppLink, slackManifestText } from "../../../src/shared/slackmanifest.ts";

type Slack = NonNullable<CampState["slack"]>;

const OFF: Slack = { on: false, appToken: false, botToken: false, users: [], channel: "", project: "", state: "off", error: null, team: null, bot: null };

function StateStamp({ s }: { s: Slack }) {
  if (!s.on) return <Stamp>Off</Stamp>;
  if (s.state === "connected") return <Stamp tone="done">Connected</Stamp>;
  if (s.state === "error") return <Stamp tone="fail">Not connected</Stamp>;
  return <Stamp tone="run">Connecting…</Stamp>;
}

export function SlackConnection({ S, refresh }: { S: CampState; refresh: () => void }) {
  const s = S.slack ?? OFF;
  const projects = S.history?.projects ?? [];
  const [appToken, setAppToken] = useState("");
  const [botToken, setBotToken] = useState("");
  const [users, setUsers] = useState(s.users.join(", "));
  const [channel, setChannel] = useState(s.channel);
  const [project, setProject] = useState(s.project);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState("");
  const savedUsers = s.users.join(", ");
  useEffect(() => { setUsers(savedUsers); setChannel(s.channel); setProject(s.project); }, [savedUsers, s.channel, s.project]);

  const changed = !!appToken.trim() || !!botToken.trim() || users !== savedUsers || channel.trim() !== s.channel || project !== s.project;
  const hasTokens = (s.appToken || !!appToken.trim()) && (s.botToken || !!botToken.trim());
  const hasUsers = users.split(/[\s,]+/).some(Boolean);

  async function save(on?: boolean) {
    setBusy(true); setError(""); setKept(false);
    try {
      await api("/api/slack", {
        ...(appToken.trim() ? { appToken: appToken.trim() } : {}),
        ...(botToken.trim() ? { botToken: botToken.trim() } : {}),
        users, channel: channel.trim(), project,
        ...(on === undefined ? {} : { on }),
      });
      setAppToken(""); setBotToken(""); setKept(true);
      refresh();
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  // The app is named after this outpost, so two outposts' apps can be told apart in Slack.
  const outpost = outpostName();
  async function copyManifest() {
    try { await navigator.clipboard.writeText(slackManifestText(outpost)); setCopied("Copied."); }
    catch { setCopied("The clipboard was refused, so nothing was copied. Bring this window to the front and try again."); }
  }
  const submit = (ev: FormEvent) => { ev.preventDefault(); void save(); };
  async function unlink() {
    if (!await ask({ title: "Unlink Slack?", body: `The ${word("camp")} forgets both tokens and the list of people, and stops listening. Conversations that came from Slack stay in the page.`, action: "Unlink", danger: true })) return;
    try { await api("/api/slack", { disconnect: true }); refresh(); } catch (e) { setError(errorText(e)); }
  }

  return (
    <div className="wiki-group">
      <SettingsSub>Slack</SettingsSub>
      <SettingsNote>Talk to the {word("camp")} from Slack: a direct message to your Slack app, or a mention in one channel, starts a conversation here, and the answer is posted back in the thread. Only the people you list are heard; anyone else is ignored, without a reply. Off until you turn it on.</SettingsNote>
      <form className="rec-form" onSubmit={submit} aria-label="Slack">
        <Plate className="rec" no="SLACK" title={s.team ? `${s.team}${s.bot ? ` · @${s.bot}` : ""}` : "Your Slack app"} stamp={<StateStamp s={s} />}
          foot={<>
            {s.on
              ? <><Button type="submit" small disabled={busy || !changed}>Save changes</Button>
                  <Button small disabled={busy} onClick={() => save(false)}>Turn off</Button></>
              : <><Button small variant="primary" disabled={busy || !hasTokens || !hasUsers} onClick={() => save(true)}>Turn on</Button>
                  <Button type="submit" small disabled={busy || !changed}>Save without turning on</Button></>}
            {(s.appToken || s.botToken) && <Button small variant="danger" disabled={busy} onClick={unlink}>Unlink</Button>}
            {kept && !changed && <span className="meta" role="status">Kept.</span>}
          </>}>
          <PlateBody>
            {s.on && s.state === "error" && s.error && <div className="meta" role="status">{s.error}</div>}
            {s.problem && <Banner tone="wait" title={s.problem} />}
            {s.on && s.state === "connected" && <div className="meta" role="status">Listening for {s.users.length === 1 ? "1 person" : `${s.users.length} people`}, in direct messages{s.channel ? ` and in ${s.channel}` : ""}.</div>}
            <Field label="App-level token">
              <Input aria-label="App-level token" type="password" value={appToken} autoComplete="off" spellCheck={false} placeholder={s.appToken ? "Kept. Paste a new one to change it" : "xapp-…"} onChange={(ev) => { setAppToken(ev.target.value); setKept(false); }} />
            </Field>
            <Field label="Bot token" hint={`Both are kept on this machine, in its keychain where it has one. No ${word("crew")} member can read them, and they're never shown here again.`}>
              <Input aria-label="Bot token" type="password" value={botToken} autoComplete="off" spellCheck={false} placeholder={s.botToken ? "Kept. Paste a new one to change it" : "xoxb-…"} onChange={(ev) => { setBotToken(ev.target.value); setKept(false); }} />
            </Field>
            <Field label="Who may talk to it" hint="Slack member IDs, separated by commas. In Slack, open someone's profile, then ⋮ → Copy member ID.">
              <Input aria-label="Slack member IDs" value={users} autoComplete="off" spellCheck={false} placeholder="U012AB3CD, U045EF6GH" onChange={(ev) => { setUsers(ev.target.value); setKept(false); }} />
            </Field>
            <Field label="One channel (optional)" hint="Leave it empty for direct messages only. In a channel, a message has to mention the app to start a conversation; after that, its thread is the conversation. The ID is at the bottom of the channel's details.">
              <Input aria-label="Slack channel ID" value={channel} autoComplete="off" spellCheck={false} placeholder="C012AB3CD" onChange={(ev) => { setChannel(ev.target.value); setKept(false); }} />
            </Field>
            <Field label="File new conversations under">
              <Select aria-label="Project for Slack conversations" value={project} onChange={(ev) => { setProject(ev.target.value); setKept(false); }}>
                <option value="">General</option>
                {projects.filter((p) => p.id !== "general").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            {!s.on && (
              <div className="meta" role="note"><strong>What leaves this machine:</strong> once it's on, what you write in Slack and the answers posted back are kept by Slack, on Slack's servers, and can be read by anyone who can see that conversation in your workspace.
                Conversations filed under a confidential project are the exception: their answers are never posted, the thread is told to read them here. Approvals can't be given from Slack; a run that stops for one says so in the thread and waits for you here.</div>
            )}
            {error && <Banner tone="bad" title={error} />}
            <Disclosure summary="Setting up the Slack app">
              <ol className="slack-steps">
                <li><a href={slackAppLink(outpost)} target="_blank" rel="noopener noreferrer">Create the Slack app</a>: Slack opens with the app filled in (Socket Mode, what it may read and post, the Messages tab). Pick your workspace and choose Create.
                  If the link opens an empty form, choose Create New App → From a manifest and paste it: <Button small onClick={copyManifest}>Copy the manifest</Button> {copied && <span className="meta" role="status">{copied}</span>}</li>
                <li>Basic Information → App-Level Tokens → Generate Token and Scopes: give it the connections:write scope. That's the xapp- token above. (Socket Mode means the {word("camp")} connects out to Slack, so nothing has to reach this machine from outside.)</li>
                <li>Install App → Install to Workspace. Copy the Bot User OAuth Token: that's the xoxb- token above.</li>
                <li>For a channel, invite the app there (/invite @your-app). Then list who may talk to it, and turn it on.</li>
              </ol>
              <div>Each {word("camp")} needs a Slack app of its own: Slack hands a message to only one of an app's connections.</div>
              <div>In Slack, start a command with ! instead of / (Slack keeps / for its own): !help lists them.</div>
            </Disclosure>
          </PlateBody>
        </Plate>
      </form>
    </div>
  );
}
