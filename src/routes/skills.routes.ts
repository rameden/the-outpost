// Skills: reading, installing, editing, pinning and removing them, and the ones the crew proposes.

import { approveSkill, rejectSkill } from "../services/skills/forge.service.js";
import { curate, pinSkill, restoreSkill } from "../services/skills/curator.service.js";
import { inspectPack, installPack, removeSkill, skillDetail, readSkillFile, saveSkillFile, setSkillAlways } from "../services/skills/skillpacks.service.js";
import { send, MAX_UPLOAD_BODY } from "../utils/http.js";
import { get, post, type Route } from "./router.js";

export const skillsRoutes: Route[] = [
  // An installed skill, for editing: its files (?owner=&name=), or one of them as text (&path=).
  get("/api/skills/files", ({ res, url }) => {
    const q = url.searchParams, owner = String(q.get("owner") ?? ""), name = String(q.get("name") ?? "");
    try { return send(res, 200, q.get("path") ? readSkillFile(owner, name, q.get("path")!) : skillDetail(owner, name)); }
    catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  }),

  // A packaged skill ({ name, data }: the .skill file, base64): opened in memory and described.
  // Nothing is written and nothing in it runs; installing is a second step (/api/skills/install).
  post("/api/skills/inspect", ({ res, body }) => {
    if (typeof body.data !== "string") return send(res, 400, { error: "Missing file" });
    try { return send(res, 200, inspectPack(Buffer.from(body.data, "base64"), String(body.name ?? ""))); }
    catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  }, { bodyLimit: MAX_UPLOAD_BODY }),

  // Install a skill you've looked at ({ id, owner, scripts, commands, replace }), or take one off the disk ({ owner, name }).
  post("/api/skills/install", ({ res, body }) => {
    try { return send(res, 200, { ok: true, ...installPack(String(body.id ?? ""), body) }); }
    catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  }),

  // Save your edit to one file of an installed skill ({ owner, name, path, text, create? }).
  post("/api/skills/save", ({ res, body }) => {
    try { return send(res, 200, { ok: true, ...saveSkillFile(String(body.owner ?? ""), String(body.name ?? ""), String(body.path ?? ""), body.text, body.create === true) }); }
    catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  }),

  // Who follows a skill always, with its instructions in every prompt ({ owner, name, agents: [...] }).
  post("/api/skills/always", ({ res, body }) => {
    try { return send(res, 200, { ok: true, alwaysFor: setSkillAlways(String(body.owner ?? ""), String(body.name ?? ""), body.agents) }); }
    catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  }),

  // { owner, name, pinned }: a pinned skill is never marked stale or archived.
  post("/api/skills/pin", ({ res, body }) => {
    const done = pinSkill(String(body.owner ?? ""), String(body.name ?? ""), body.pinned !== false);
    return send(res, done.ok ? 200 : 404, done.ok ? { ok: true } : { error: done.error });
  }),

  // { owner, name }: bring an archived skill back to where it was.
  post("/api/skills/restore", ({ res, body }) => {
    const done = restoreSkill(String(body.owner ?? ""), String(body.name ?? ""));
    return send(res, done.ok ? 200 : 400, done.ok ? { ok: true } : { error: done.error });
  }),

  // Have the curator look over the crew's skills now, whatever the interval says.
  post("/api/skills/curate", ({ res }) => {
    try { return send(res, 200, { ok: true, pass: curate() }); }
    catch (e: any) { return send(res, 500, { error: e.message }); }
  }),

  post("/api/skills/remove", ({ res, body }) => {
    const ok = removeSkill(String(body.owner ?? ""), String(body.name ?? ""));
    return send(res, ok ? 200 : 404, ok ? { ok } : { error: "No such skill." });
  }),

  post("/api/skills", ({ res, body }) => {
    const { owner, name, action } = body;
    const ok = action === "approve" ? approveSkill(owner, name) : action === "reject" ? rejectSkill(owner, name) : false;
    return send(res, ok ? 200 : 404, { ok });
  }),
];
