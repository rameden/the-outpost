// Skills: reading, installing, editing, pinning and removing them, and the ones the crew proposes.

import { approveSkill, rejectSkill } from "../services/skills/forge.service.js";
import { curate, pinSkill, restoreSkill } from "../services/skills/curator.service.js";
import { inspectPack, inspectSkillText, installPack, removeSkill, skillDetail, readSkillFile, saveSkillFile, setSkillAlways } from "../services/skills/skillpacks.service.js";
import { fixableOr, refuse, send, MAX_UPLOAD_BODY } from "../utils/http.js";
import { isTrue, sent, text, whole } from "../utils/body.js";
import { fromHere, onlyHere } from "../services/outposts/here.service.js";
import { get, post, type Route } from "./router.js";

// A skill, as the page names it ({ owner, name }).
const SKILL = { owner: text, name: text };

export const skillsRoutes: Route[] = [
  // An installed skill, for editing: its files (?owner=&name=), or one of them as text (&path=).
  get("/api/skills/files", ({ res, url }) => {
    const q = url.searchParams, owner = String(q.get("owner") ?? ""), name = String(q.get("name") ?? "");
    return send(res, 200, q.get("path") ? readSkillFile(owner, name, q.get("path")!) : skillDetail(owner, name));
  }, { fails: fixableOr(500) }),

  // A packaged skill ({ name, data }: the .skill file, base64), or a SKILL.md on its own ({ name, markdown }:
  // pasted, or a .md file's text): opened in memory and described.
  // Nothing is written and nothing in it runs; installing is a second step (/api/skills/install).
  post("/api/skills/inspect", { name: text, data: sent, markdown: sent }, ({ res, body }) => {
    if (typeof body.markdown === "string") return send(res, 200, inspectSkillText(body.markdown, body.name));
    if (typeof body.data !== "string") throw refuse(400, "Missing file");
    return send(res, 200, inspectPack(Buffer.from(body.data, "base64"), body.name));
  }, { bodyLimit: MAX_UPLOAD_BODY, fails: fixableOr(500) }),

  // Install a skill you've looked at ({ id, owner, scripts, commands, replace }), or take one off the disk ({ owner, name }).
  // Scripts and commands let run without asking (outside the sandbox) are approved on this machine
  // only (here.service.ts); from elsewhere a skill is installed as instructions alone.
  post("/api/skills/install", whole, ({ req, res, body }) => {
    const some = (v: unknown) => Array.isArray(v) && v.length > 0;
    if ((some(body.scripts) || some(body.commands)) && !fromHere(req)) throw refuse(403, onlyHere("A skill's scripts or commands are let run without asking", "From here you can install it without them."));
    return send(res, 200, { ok: true, ...installPack(String(body.id ?? ""), body) });
  }, { fails: fixableOr(500) }),

  // Save your edit to one file of an installed skill ({ owner, name, path, text, create? }).
  // Saving a pinned script re-approves it as saved, and a file beside it may be what an approved
  // command runs: so in a skill with commands that run without asking, only SKILL.md is edited
  // from elsewhere.
  post("/api/skills/save", { ...SKILL, path: text, text: sent, create: isTrue }, ({ req, res, body }) => {
    if (!fromHere(req) && body.path.trim().replace(/^\.\//, "") !== "SKILL.md" && skillDetail(body.owner, body.name).commands.length) {
      throw refuse(403, onlyHere("A file a skill's approved commands may run is edited", "From here you can edit its SKILL.md."));
    }
    return send(res, 200, { ok: true, ...saveSkillFile(body.owner, body.name, body.path, body.text, body.create) });
  }, { fails: fixableOr(500) }),

  // Who follows a skill always, with its instructions in every prompt ({ owner, name, agents: [...] }).
  post("/api/skills/always", { ...SKILL, agents: sent }, ({ res, body }) => send(res, 200, { ok: true, alwaysFor: setSkillAlways(body.owner, body.name, body.agents) }), { fails: fixableOr(500) }),

  // { owner, name, pinned }: a pinned skill is never marked stale or archived.
  post("/api/skills/pin", { ...SKILL, pinned: sent }, ({ res, body }) => {
    const done = pinSkill(body.owner, body.name, body.pinned !== false);
    if (!done.ok) throw refuse(404, done.error);
    return send(res, 200, { ok: true });
  }),

  // { owner, name }: bring an archived skill back to where it was.
  post("/api/skills/restore", SKILL, ({ res, body }) => {
    const done = restoreSkill(body.owner, body.name);
    if (!done.ok) throw refuse(400, done.error);
    return send(res, 200, { ok: true });
  }),

  // Have the curator look over the crew's skills now, whatever the interval says.
  post("/api/skills/curate", ({ res }) => send(res, 200, { ok: true, pass: curate() }), { fails: 500 }),

  post("/api/skills/remove", SKILL, ({ res, body }) => {
    if (!removeSkill(body.owner, body.name)) throw refuse(404, "No such skill.");
    return send(res, 200, { ok: true });
  }),

  // A skill the crew proposed ({ owner, name, action: "approve" | "reject" }); owner and name go on as sent.
  post("/api/skills", { owner: sent, name: sent, action: sent }, ({ res, body }) => {
    const { action } = body, owner = body.owner as string, name = body.name as string;
    const ok = action === "approve" ? approveSkill(owner, name) : action === "reject" ? rejectSkill(owner, name) : false;
    return send(res, ok ? 200 : 404, { ok });
  }, { fails: fixableOr(500) }),
];
