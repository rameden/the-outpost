// Settings: the runtime and its models, providers and voice, the budget, approvals and the shell's rules, and the outpost's own name.

import { emit } from "../services/run/events.service.js";
import { sandboxAvailable, SANDBOX_NEEDS } from "../services/run/sandbox.service.js";
import { listModels } from "../providers/models.provider.js";
import { budgetUsd, setBudgetUsd, setRuntime, parallelLimit, setParallelLimit, PARALLEL_MAX, shellSettings, approvalLevel, setApprovalLevel, setShellLists, loosensApproval, loosensShell, setShellReviewer, setPlainApprovals, questLimit, setQuestLimit, QUESTS_MAX, selfEditAllowed, setSelfEdit, autoTitlesOn, setAutoTitles, fixAttempts, setFixAttempts, FIX_ATTEMPTS_MAX, reviewChangesOn, setReviewChanges, setPhoneSettings, smallModel, setSmallModel, autoExcluded, setAutoExcluded } from "../services/outposts/settings.service.js";
import { claudeLogin } from "../providers/claude-code.provider.js";
import { w as word } from "../services/crew/words.service.js";
import { drive, setDrive } from "../services/outposts/settings.service.js";
import { phoneConfig } from "../services/integrations/phone.service.js";
import { setAnthropicKey, approveProvider, connectProvider, disconnectProvider } from "../providers/providers.provider.js";
import { connectVoice, disconnectVoice, listVoices, setVoice, speak } from "../services/integrations/voice.service.js";
import { writeModelGuide } from "../services/routing/modelguide.service.js";
import { isAutoChoice, POLICY } from "../services/routing/routing.service.js";
import { routingReport } from "../services/routing/autoroute.service.js";
import { OUTPOST, describeOutpost, renameOutpost } from "../config/outpost.js";
import { drain } from "../services/run/queue.service.js";
import { send } from "../utils/http.js";
import { fromHere, onlyHere } from "../services/outposts/here.service.js";
import { get, post, type Handler, type Route } from "./router.js";

// Reading aloud (voice.service.ts). connect: keep your ElevenLabs key ({ key }) once ElevenLabs has accepted
// it. disconnect: forget it. voices: what there is to choose from. set: which voice and model read
// ({ voice, voiceName, model }). speak: one part of a read ({ text }), answered as MP3.
const voice: Handler = async ({ res, url, body }) => {
  try {
    if (url.pathname === "/api/voice/connect") return send(res, 200, { ok: true, voice: await connectVoice(body.key) });
    if (url.pathname === "/api/voice/disconnect") return send(res, 200, { ok: true, voice: disconnectVoice() });
    if (url.pathname === "/api/voice/voices") return send(res, 200, await listVoices());
    if (url.pathname === "/api/voice/set") return send(res, 200, { ok: true, voice: setVoice(body) });
    if (url.pathname === "/api/voice/speak") {
      const { audio, cached } = await speak(body.text);
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": audio.length, "cache-control": "no-store", "x-content-type-options": "nosniff", "x-voice-cached": cached ? "1" : "0" });
      return res.end(audio);
    }
  } catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  return send(res, 404, { error: "Not found" });
};

// Other models (providers.provider.ts). connect: keep a provider's key ({ id, key }), once the provider
// has accepted it. disconnect: forget it ({ id }). small: which model does the camp's own small
// jobs ({ model }: a Claude model, "<provider>:<model>", "auto", or null for the default).
const providers: Handler = async ({ res, url, body }) => {
  try {
    // guide: write the wiki's models guide now (it's also rewritten whenever what's connected changes).
    if (url.pathname === "/api/providers/guide") return send(res, 200, { ok: true, path: await writeModelGuide() });
    if (url.pathname === "/api/providers/connect") {
      const provider = await connectProvider(String(body.id ?? ""), body.key);
      void writeModelGuide().catch(() => {});
      return send(res, 200, { ok: true, provider });
    }
    if (url.pathname === "/api/providers/disconnect") {
      const id = String(body.id ?? "");
      const gone = disconnectProvider(id);
      if (gone && smallModel()?.startsWith(`${id}:`)) setSmallModel(null); // its small-jobs model went with it
      if (gone) void writeModelGuide().catch(() => {});
      return send(res, 200, { ok: gone });
    }
    // approve: say a provider may be sent confidential projects' work ({ id, on }).
    if (url.pathname === "/api/providers/approve") {
      const ok = approveProvider(String(body.id ?? ""), body.on === true);
      if (ok) void writeModelGuide().catch(() => {});
      return send(res, 200, { ok });
    }
    if (url.pathname === "/api/providers/small") {
      // "auto": Auto picks for each small job (small.provider.ts). It has one setting there: the cheapest model that's up to it.
      const model = body.model ? (isAutoChoice(String(body.model)) ? "auto" : String(body.model)) : null;
      if (model && model !== "auto" && !(await listModels()).models.some((m) => m.id === model)) return send(res, 400, { error: `Unknown model "${model}"` });
      setSmallModel(model);
      emit({ type: "changed", what: "settings" });
      return send(res, 200, { ok: true, smallModel: smallModel() });
    }
    if (url.pathname === "/api/providers/auto-exclude") {
      // on: true lets Auto pick the model again; false takes it out of Auto's choices (routing.service.ts).
      const model = String(body.model ?? "");
      if (!model) return send(res, 400, { error: "No model given" });
      setAutoExcluded(model, body.on === true);
      emit({ type: "changed", what: "settings" });
      return send(res, 200, { ok: true, autoExclude: autoExcluded() });
    }
  } catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
  return send(res, 404, { error: "Not found" });
};

export const settingsRoutes: Route[] = [
  // Models this API key can use, with the effort levels each supports.
  get("/api/models", async ({ res }) => send(res, 200, await listModels())),

  // Auto's policy version and how it compares with fixed models on matched tasks (autoroute.service.ts).
  get("/api/routing", ({ res }) => send(res, 200, { policy: POLICY.version, ...routingReport() })),

  // Per-expedition budget in dollars ({ usd: 2.5 }); 0 or empty removes it.
  // Switch what runs the crew: { runtime: "claude-code" | "api" }.
  // The Anthropic key: { key } saves one, { import: true } saves the one the camp was started with,
  // { key: null } forgets the saved one. A key is set on the camp's own machine only; from
  // anywhere it can be forgotten. It is never sent back (anthropicKeyState says only whether there is one).
  post("/api/anthropic/key", async ({ req, res, body }) => {
    if ((body.import === true || body.key !== null) && !fromHere(req)) return send(res, 403, { error: onlyHere("An Anthropic key is set", "From here you can remove the saved one.") });
    try {
      const key = body.import === true ? process.env.ANTHROPIC_API_KEY : body.key;
      return send(res, 200, { ok: true, anthropic: await setAnthropicKey(key) });
    } catch (error) {
      return send(res, 400, { error: error instanceof Error ? error.message : "Couldn't update the Anthropic key." });
    }
  }),

  post("/api/voice/", voice, { match: "prefix" }),
  post("/api/voice/connect", voice),
  post("/api/voice/disconnect", voice),
  post("/api/voice/voices", voice),
  post("/api/voice/set", voice),
  post("/api/voice/speak", voice),

  post("/api/runtime", async ({ res, body }) => {
    if (body.runtime !== "claude-code" && body.runtime !== "api") return send(res, 400, { error: "runtime must be claude-code or api" });
    if (process.env.CAMP_RUNTIME) return send(res, 409, { error: `CAMP_RUNTIME=${process.env.CAMP_RUNTIME} is set for this server; change it there.` });
    setRuntime(body.runtime);
    const login = body.runtime === "claude-code" ? await claudeLogin(true) : null;
    return send(res, 200, { ok: true, runtime: body.runtime, login });
  }),

  post("/api/budget", ({ res, body }) => {
    const v = Number(body.usd);
    if (body.usd !== null && body.usd !== "" && (!Number.isFinite(v) || v < 0)) return send(res, 400, { error: "Budget must be a positive number of dollars" });
    setBudgetUsd(body.usd === null || body.usd === "" ? null : v);
    return send(res, 200, { ok: true, budgetUsd: budgetUsd() ?? null });
  }),

  // The approval level for shell commands ({ level: "ask" | "safe" | "sandbox" | "god" }); see settings.service.ts.
  post("/api/approvals", ({ req, res, body }) => {
    const level = body.level;
    if (level !== "ask" && level !== "safe" && level !== "sandbox" && level !== "god") return send(res, 400, { error: "level must be ask, safe, sandbox or god" });
    if (level === "sandbox" && !sandboxAvailable()) return send(res, 400, { error: SANDBOX_NEEDS });
    // From another machine the level only goes down (ask < safe < sandbox < god).
    if (loosensApproval(level) && !fromHere(req)) return send(res, 403, { error: onlyHere("The approval level is raised", "From here you can lower it.") });
    setApprovalLevel(level);
    return send(res, 200, { ok: true, level: approvalLevel() });
  }),

  // Your shell allow-list and "Always allow" commands ({ allow?: string[], exact?: string[] }).
  post("/api/shell", ({ req, res, body }) => {
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
    const lists = { allow: list(body.allow), exact: list(body.exact), deny: list(body.deny), ask: list(body.ask), allowHosts: list(body.allowHosts) };
    // From another machine the rules only get stricter (see loosensShell).
    if (!fromHere(req) && loosensShell(lists)) return send(res, 403, { error: onlyHere("The shell rules are loosened (a line added to the allow-list, the always-allowed commands or the sandbox's hosts, or one changed or taken out of “Never run” or “Always ask”)", "From here you can make them stricter: take lines off the first three, add lines to the last two.") });
    setShellLists(lists);
    return send(res, 200, { ok: true });
  }),

  // The approval reviewer ({ on }): the smallest model clears routine commands before you're asked (reviewer.service.ts).
  post("/api/shell-reviewer", ({ req, res, body }) => {
    // On, it runs commands you'd otherwise be asked about: a looser rule, so turned on here only.
    if (body.on && shellSettings().reviewer !== true && !fromHere(req)) return send(res, 403, { error: onlyHere("The approval reviewer is turned on", "From here you can turn it off.") });
    setShellReviewer(!!body.on);
    return send(res, 200, { ok: true, on: !!body.on });
  }),

  // Approvals in plain words ({ on }): the smallest model says what a command does, on its card (explain.service.ts).
  post("/api/plain-approvals", ({ res, body }) => {
    setPlainApprovals(!!body.on);
    return send(res, 200, { ok: true, on: !!body.on });
  }),

  // How many dispatched quests run at once, camp-wide ({ n: 1–16 }).
  post("/api/quests-at-once", ({ res, body }) => {
    const n = Number(body.n);
    if (!Number.isInteger(n) || n < 1 || n > QUESTS_MAX) return send(res, 400, { error: `Pick a number from 1 to ${QUESTS_MAX}` });
    setQuestLimit(n);
    return send(res, 200, { ok: true, questsAtOnce: questLimit() });
  }),

  // Name new conversations with the smallest model ({ on }).
  // After a quest: how many times it's sent back to fix failing checks ({ fixAttempts }), and
  // whether changes are reviewed before the report ({ review }).
  post("/api/quest-checks", ({ res, body }) => {
    if (body.fixAttempts !== undefined) {
      const n = Number(body.fixAttempts);
      if (!Number.isFinite(n) || n < 0 || n > FIX_ATTEMPTS_MAX) return send(res, 400, { error: `Fix attempts go from 0 to ${FIX_ATTEMPTS_MAX}.` });
      setFixAttempts(n);
    }
    if (body.review !== undefined) setReviewChanges(!!body.review);
    return send(res, 200, { ok: true, fixAttempts: fixAttempts(), reviewChanges: reviewChangesOn() });
  }),

  // Rename this outpost ({ name }): the header, the page's title, notifications and the packs'
  // places all take the new name. It's kept in camp/outpost.json.
  post("/api/outpost/name", ({ res, body }) => {
    try { renameOutpost(body.name); }
    catch (e) { return send(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, name: OUTPOST.name });
  }),

  // Say what this outpost is for ({ description }; empty takes it away). The crew reads it in
  // every prompt and the star chart shows it. Kept in camp/outpost.json.
  post("/api/outpost/description", ({ res, body }) => {
    describeOutpost(body.description);
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, description: OUTPOST.description ?? "" });
  }),

  post("/api/auto-titles", ({ res, body }) => {
    setAutoTitles(!!body.on);
    return send(res, 200, { ok: true, autoTitles: autoTitlesOn() });
  }),

  // Let agents edit the camp's own source ({ on }).
  post("/api/self-edit", ({ req, res, body }) => {
    if (body.on && !selfEditAllowed() && !fromHere(req)) return send(res, 403, { error: onlyHere(`The ${word("crew")} is let into the ${word("camp")}'s own code`, "From here you can turn that off.") });
    setSelfEdit(!!body.on);
    return send(res, 200, { ok: true, selfEdit: selfEditAllowed() });
  }),

  // Phone approvals through ntfy ({ topic, server, approve: [...] }); an empty topic turns it off.
  post("/api/phone", ({ res, body }) => {
    const topic = String(body.topic ?? "").trim();
    const server = String(body.server ?? "").trim();
    if (topic && !/^[A-Za-z0-9_-]{12,64}$/.test(topic)) return send(res, 400, { error: "The topic must be 12–64 letters, digits, - or _ (make it long and random: anyone who knows it can answer)." });
    if (server && !/^https?:\/\//.test(server)) return send(res, 400, { error: "The server must start with https:// (or http://)" });
    const kinds = ["plan", "job", "question", "shell", "tool"];
    const approve = Array.isArray(body.approve) ? body.approve.map(String).filter((k: string) => kinds.includes(k)) : undefined;
    setPhoneSettings(topic ? { topic, ...(server ? { server } : {}), ...(approve ? { approve } : {}) } : {});
    return send(res, 200, { ok: true, on: !!phoneConfig() });
  }),

  post("/api/providers/", providers, { match: "prefix" }),
  post("/api/providers/guide", providers),
  post("/api/providers/connect", providers),
  post("/api/providers/disconnect", providers),
  post("/api/providers/approve", providers),
  post("/api/providers/small", providers),
  post("/api/providers/auto-exclude", providers),

  // How many expeditions run at once ({ parallel: 1–8 }).
  post("/api/parallel", ({ res, body }) => {
    const n = Number(body.parallel);
    if (!Number.isInteger(n) || n < 1 || n > PARALLEL_MAX) return send(res, 400, { error: `Pick a number from 1 to ${PARALLEL_MAX}` });
    setParallelLimit(n);
    drain(); // a higher limit starts queued work now
    return send(res, 200, { ok: true, parallel: parallelLimit() });
  }),

  // What the camp does unasked ({ brief, briefAt, retro }).
  post("/api/drive", ({ res, body }) => {
    setDrive(body); return send(res, 200, { ok: true, drive: drive() });
  }),
];
