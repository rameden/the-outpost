// The crew: a member's page, session and output, changing who is on it, and the packs it goes by.

import { readFileSync } from "node:fs";
import { normalize, resolve } from "node:path";
import { realUnder } from "../utils/paths.js";
import { emit } from "../services/run/events.service.js";
import { listModels } from "../providers/models.provider.js";
import { setAgentSettings, EFFORTS, TURNS_MIN, TURNS_MAX, type Effort } from "../services/outposts/settings.service.js";
import { CAMP_ROOT } from "../tools/tools.tool.js";
import { draftMember, drawIcon } from "../services/crew/draft.service.js";
import { CREW, addMember, updateMember, removeMember, activePack, setPack, addPack, updatePack, removePack, takesQuests, type CrewId } from "../services/crew/crew.service.js";
import { setVelocity } from "../services/run/velocity.service.js";
import { noSuch, say, w as word } from "../services/crew/words.service.js";
import { readSession, workspace } from "../services/memory/memory.service.js";
import { imageType } from "../services/run/attachments.service.js";
import { isAutoChoice } from "../services/routing/routing.service.js";
import { agentDetail } from "../services/outposts/campstate.service.js";
import { badgesShown, sawBadges } from "../services/crew/crewbadges.service.js";
import { setCrewBadgesShown } from "../services/outposts/settings.service.js";
import { BADGES_SHOWN, type BadgesShown } from "../shared/crewbadges.js";
import { queuedWork, runningWork } from "../services/run/queue.service.js";
import { refuse, send } from "../utils/http.js";
import { isTrue, sent, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

export const crewRoutes: Route[] = [
  // One crew member's page: identity, model, stats, runs, chat history, memory, outputs, tools, skills.
  get("/api/agent", async ({ res, url }) => {
    const id = String(url.searchParams.get("id")) as CrewId;
    if (!CREW[id]) throw refuse(404, noSuch());
    return send(res, 200, await agentDetail(id));
  }),

  // One run's full transcript.
  get("/api/agent/session", ({ res, url }) => {
    const id = String(url.searchParams.get("id")) as CrewId;
    const s = CREW[id] ? readSession(id, String(url.searchParams.get("file"))) : null;
    if (!s) throw refuse(404, "No such session");
    return send(res, 200, s);
  }),

  // A file from an agent's outputs folder: images as images, text as JSON.
  get("/api/agent/output", ({ res, url }) => {
    const id = String(url.searchParams.get("id")) as CrewId;
    if (!CREW[id]) throw refuse(404, noSuch());
    // (Where it really is: a symlink in the outputs folder isn't followed out of it.)
    const abs = realUnder(resolve(CAMP_ROOT, normalize(url.searchParams.get("path") ?? "")), resolve(CAMP_ROOT, workspace(id).outputs));
    if (!abs) throw refuse(404, "No such file");
    const media = imageType(abs);
    if (media) {
      res.writeHead(200, { "content-type": media, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      return res.end(readFileSync(abs));
    }
    const buf = readFileSync(abs);
    if (buf.length > 300_000 || buf.includes(0)) return send(res, 200, { binary: true, size: buf.length });
    return send(res, 200, { text: buf.toString("utf8") });
  }, { keyInAddress: true }),

  // Pick an agent's model and effort. { id, model, effort } sets them; { id, reset: true } goes back to defaults.
  post("/api/agents", { id: sent, reset: sent, helpers: sent, model: sent, effort: sent, maxTurns: sent }, async ({ res, body }) => {
    const id = String(body.id) as keyof typeof CREW;
    if (!CREW[id]) throw refuse(404, noSuch());
    // Velocity's crew member has one setting here, their model, and it is Velocity's own
    // (camp/velocity.json): a pick from their card is kept there. They send no helpers, and a turn
    // of theirs has no effort or turn limit to set.
    if (!takesQuests(id)) {
      if (typeof body.helpers === "boolean" && body.model === undefined) throw refuse(400, say(`${CREW[id].name} works Velocity, and sends nobody.`));
      if (!body.reset && isAutoChoice(body.model as string | undefined)) throw refuse(400, `${CREW[id].name} thinks on one model, chosen for speed. Pick a model.`);
      await setVelocity({ model: body.reset ? null : body.model }).catch((e) => { throw e?.fixable ? refuse(400, e.message) : e; });
      return send(res, 200, { ok: true });
    }
    if (body.reset) {
      setAgentSettings(id, { model: null, effort: null, maxTurns: null });
      return send(res, 200, { ok: true });
    }
    // Whether this crew member may send helpers of its own: set on its own, apart from the model.
    if (typeof body.helpers === "boolean" && body.model === undefined) {
      if (id === "quartermaster") throw refuse(400, say("The Quartermaster already sends the {crew}."));
      setAgentSettings(id, { helpers: body.helpers });
      return send(res, 200, { ok: true });
    }
    // Turn limit: a whole number in range, or null/"" for the crew default.
    let maxTurns: number | null | undefined;
    if (body.maxTurns === null || body.maxTurns === "") maxTurns = null;
    else if (body.maxTurns !== undefined) {
      maxTurns = Number(body.maxTurns);
      if (!Number.isInteger(maxTurns) || maxTurns < TURNS_MIN || maxTurns > TURNS_MAX) {
        throw refuse(400, `Max turns must be a whole number from ${TURNS_MIN} to ${TURNS_MAX}`);
      }
    }
    // Auto ("auto:balanced"…) picks the model and effort for each task itself: no effort is kept with it.
    const choice = body.model as string | undefined; // as sent: a name that isn't Auto's has to be one of the models below
    if (isAutoChoice(choice)) {
      setAgentSettings(id, { model: choice, effort: null, maxTurns });
      return send(res, 200, { ok: true });
    }
    const { models } = await listModels();
    const model = models.find((m) => m.id === body.model);
    if (!model) throw refuse(400, `Unknown model "${body.model}"`);
    const effort = body.effort ? String(body.effort) as Effort : null;
    if (effort && (!EFFORTS.includes(effort) || !model.efforts.includes(effort))) {
      throw refuse(400, `${model.name} doesn't support effort "${effort}"`);
    }
    setAgentSettings(id, { model: model.id, effort, maxTurns });
    return send(res, 200, { ok: true });
  }),

  // The crew: add, change, or remove a crew member of your own ({ action: "add" | "update" | "remove", ... }).
  post("/api/crew", { action: sent, id: text, member: sent }, ({ res, body }) => {
    const id = body.id;
    if (body.action === "remove") {
      if ([...runningWork().values(), ...queuedWork()].some((w) => w.label === `@${id}`)) throw refuse(409, "They're in the middle of something. Wait for it to finish, or stop it first.");
      if (!removeMember(id)) throw refuse(404, `${noSuch()} (the original ones can't be removed).`);
    } else if (body.action === "update") updateMember(id, body.member ?? {});
    else if (body.action === "add") addMember(body.member ?? {});
    else throw refuse(400, "Unknown action");
    emit({ type: "changed", what: "crew" });
    return send(res, 200, { ok: true });
  }, { fails: 400 }),

  // A crew member drafted from a line about them ({ about }): who they'd be and the icon for their ring,
  // written by the small model for the dialog to show. { about, icon: true } draws the icon alone.
  // Nobody is added: that's /api/crew, once you've read the draft.
  post("/api/crew/draft", { about: text, icon: isTrue }, async ({ res, body }) => {
    if (body.about.trim().length < 3) throw refuse(400, "Say in a few words what they're for.");
    try { return send(res, 200, body.icon ? await drawIcon(body.about) : { draft: await draftMember(body.about) }); }
    catch (e: any) { throw refuse(502, `${body.icon ? "The icon couldn't be drawn" : "They couldn't be drafted"}: ${e.message}`); }
  }),

  // Where crew badges show ({ shown: "on" | "quiet" | "off" }): Settings → Appearance. Kept for the outpost.
  post("/api/crew-badges", { shown: text }, ({ res, body }) => {
    if (!BADGES_SHOWN.includes(body.shown as BadgesShown)) throw refuse(400, `Say where badges show: ${BADGES_SHOWN.join(", ")}.`);
    setCrewBadgesShown(body.shown as BadgesShown);
    return send(res, 200, { ok: true, shown: badgesShown().shown });
  }),

  // You've had a crew member's badges in front of you ({ id }): none of theirs is new any more.
  post("/api/crew-badges/seen", { id: text }, ({ res, body }) => {
    if (!CREW[body.id as CrewId]) throw refuse(404, noSuch());
    return send(res, 200, { ok: true, changed: sawBadges(body.id) });
  }),

  // The theme pack ({ id }): what the seven are called, on the page and in their own prompts.
  post("/api/pack", { id: text }, ({ res, body }) => {
    setPack(body.id);
    return send(res, 200, { ok: true, pack: activePack().id });
  }),

  // Packs of your own: make, change, or delete one ({ action: "add" | "update" | "remove", id, pack }).
  // They're kept in camp/packs.json. Deleting the one that's on puts the Guild back on.
  post("/api/packs", { action: sent, id: text, pack: sent }, ({ res, body }) => {
    const id = body.id;
    let made = id;
    if (body.action === "remove") {
      if (!removePack(id)) throw refuse(404, `No such pack of yours (the ones the ${word("camp")} comes with can't be deleted).`);
    } else if (body.action === "update") updatePack(id, body.pack ?? {});
    else if (body.action === "add") made = addPack(body.pack ?? {}).id;
    else throw refuse(400, "Unknown action");
    emit({ type: "changed", what: "crew" });
    return send(res, 200, { ok: true, id: made, pack: activePack().id });
  }, { fails: 400 }),
];
