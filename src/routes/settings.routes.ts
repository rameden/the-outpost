// Settings: the runtime and its models, providers and voice, the budget, approvals and the shell's rules, and the outpost's own name.

import { emit } from "../services/run/events.service.js";
import { sandboxAvailable, SANDBOX_NEEDS } from "../services/run/sandbox.service.js";
import { listModels } from "../providers/models.provider.js";
import { budgetUsd, setBudgetUsd, loosensBudget, setRuntime, parallelLimit, setParallelLimit, PARALLEL_MAX, shellSettings, approvalLevel, setApprovalLevel, setShellLists, forgetShellAllowed, loosensApproval, loosensShell, setShellReviewer, setPlainApprovals, questLimit, setQuestLimit, QUESTS_MAX, selfEditAllowed, setSelfEdit, autoTitlesOn, setAutoTitles, adhdRepliesOn, setAdhdReplies, fixAttempts, setFixAttempts, FIX_ATTEMPTS_MAX, reviewChangesOn, setReviewChanges, reviewOtherProviderOn, setReviewOtherProvider, reviewProviders, pickUpMode, setPickUpMode, isPickUpMode, phoneSettings, setPhoneSettings, smallModel, setSmallModel, autoExcluded, setAutoExcluded, setModelPrice, modelPrices } from "../services/outposts/settings.service.js";
import { claudeLogin } from "../providers/claude-code.provider.js";
import { forgetRunnerProbes, runnerConfig, runnerModel, type RunnerId } from "../providers/acp.provider.js";
import { runnerState, runnersState } from "../providers/runners.provider.js";
import { runnerSettings, setRunnerSettings } from "../services/outposts/settings.service.js";
import { w as word } from "../services/crew/words.service.js";
import { drive, setDrive, setCampHooks } from "../services/outposts/settings.service.js";
import { campHooks, cleanHooks, CAMP_HOOK_EVENTS } from "../services/run/hooks.service.js";
import { DEFAULT_SERVER, isTopic, ntfyOrigin, phoneConfig } from "../services/integrations/phone.service.js";
import { setAnthropicKey, approveProvider, connectProvider, disconnectProvider, PROVIDERS } from "../providers/providers.provider.js";
import { connectVoice, disconnectVoice, listVoices, setVoice, speak } from "../services/integrations/voice.service.js";
import { writeModelGuide } from "../services/routing/modelguide.service.js";
import { isAutoChoice, POLICY } from "../services/routing/routing.service.js";
import { routingReport, takesAgain } from "../services/routing/autoroute.service.js";
import { OUTPOST, describeOutpost, renameOutpost } from "../config/outpost.js";
import { drain } from "../services/run/queue.service.js";
import { questLimitChanged } from "../services/run/questslots.service.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { flag, isTrue, optionalText, sent, strings, text, whole } from "../utils/body.js";
import { fromHere, onlyHere } from "../services/outposts/here.service.js";
import { get, notFound, post, type Route } from "./router.js";

export const settingsRoutes: Route[] = [
  // Models this API key can use, with the effort levels each supports.
  get("/api/models", async ({ res }) => send(res, 200, await listModels())),

  // Auto's policy version and how it compares with fixed models on matched tasks (autoroute.service.ts).
  get("/api/routing", ({ res }) => send(res, 200, { policy: POLICY.version, ...routingReport() })),

  // Switch what runs the crew: { runtime: "claude-code" | "api" }.
  // The Anthropic key: { key } saves one, { import: true } saves the one the camp was started with,
  // { key: null } forgets the saved one. A key is set on the camp's own machine only; from
  // anywhere it can be forgotten. It is never sent back (anthropicKeyState says only whether there is one).
  post("/api/anthropic/key", { key: sent, import: sent }, async ({ req, res, body }) => {
    if ((body.import === true || body.key !== null) && !fromHere(req)) throw refuse(403, onlyHere("An Anthropic key is set", "From here you can remove the saved one."));
    const key = body.import === true ? process.env.ANTHROPIC_API_KEY : body.key;
    const anthropic = await setAnthropicKey(key).catch((error) => { throw refuse(400, error instanceof Error ? error.message : "Couldn't update the Anthropic key."); });
    if (body.key !== null) takesAgain("anthropic");
    return send(res, 200, { ok: true, anthropic });
  }),

  // Reading aloud (voice.service.ts). connect: keep your ElevenLabs key ({ key }) once ElevenLabs has accepted
  // it. disconnect: forget it. voices: what there is to choose from. set: which voice and model read
  // ({ voice, voiceName, model }). speak: one part of a read ({ text }), answered as MP3, or with
  // timed: true as JSON, { audio (the MP3 in base64), starts (when each character is said, or null), cached }.
  post("/api/voice/", notFound, { match: "prefix" }),
  post("/api/voice/connect", { key: sent }, async ({ req, res, body }) => {
    if (!fromHere(req)) throw refuse(403, onlyHere("The ElevenLabs key is kept", "From here you can disconnect it."));
    return send(res, 200, { ok: true, voice: await connectVoice(body.key) });
  }, { fails: fixableOr(500) }),
  post("/api/voice/disconnect", ({ res }) => send(res, 200, { ok: true, voice: disconnectVoice() }), { fails: fixableOr(500) }),
  post("/api/voice/voices", async ({ res }) => send(res, 200, await listVoices()), { fails: fixableOr(500) }),
  post("/api/voice/set", whole, ({ res, body }) => send(res, 200, { ok: true, voice: setVoice(body) }), { fails: fixableOr(500) }),
  post("/api/voice/speak", { text: sent, timed: isTrue }, async ({ res, body }) => {
    const { audio, cached, starts } = await speak(body.text, { timed: body.timed });
    // With its timings (a walkthrough's narration): the same speech and when each character is said, as JSON.
    if (body.timed) return send(res, 200, { audio: audio.toString("base64"), starts, cached });
    res.writeHead(200, { "content-type": "audio/mpeg", "content-length": audio.length, "cache-control": "no-store", "x-content-type-options": "nosniff", "x-voice-cached": cached ? "1" : "0" });
    return res.end(audio);
  }, { fails: fixableOr(500) }),

  post("/api/runtime", { runtime: sent }, async ({ res, body }) => {
    if (body.runtime !== "claude-code" && body.runtime !== "api") throw refuse(400, "runtime must be claude-code or api");
    if (process.env.CAMP_RUNTIME) throw refuse(409, `CAMP_RUNTIME=${process.env.CAMP_RUNTIME} is set for this server; change it there.`);
    setRuntime(body.runtime);
    const login = body.runtime === "claude-code" ? await claudeLogin(true) : null;
    return send(res, 200, { ok: true, runtime: body.runtime, login });
  }),

  // Per-expedition budget in dollars ({ usd: 2.5 }); 0 or empty removes it. From another machine it only goes down.
  post("/api/budget", { usd: sent }, ({ req, res, body }) => {
    const v = Number(body.usd);
    if (body.usd !== null && body.usd !== "" && (!Number.isFinite(v) || v < 0)) throw refuse(400, "Budget must be a positive number of dollars");
    const usd = body.usd === null || body.usd === "" ? null : v;
    if (loosensBudget(usd) && !fromHere(req)) throw refuse(403, onlyHere("The budget is raised or removed", "From here you can lower it."));
    setBudgetUsd(usd);
    return send(res, 200, { ok: true, budgetUsd: budgetUsd() ?? null });
  }),

  // The approval level for shell commands ({ level: "ask" | "safe" | "sandbox" | "god" }); see settings.service.ts.
  post("/api/approvals", { level: sent }, ({ req, res, body }) => {
    const level = body.level;
    if (level !== "ask" && level !== "safe" && level !== "sandbox" && level !== "god") throw refuse(400, "level must be ask, safe, sandbox or god");
    if (level === "sandbox" && !sandboxAvailable()) throw refuse(400, SANDBOX_NEEDS);
    // From another machine the level only goes down (ask < safe < sandbox < god).
    if (loosensApproval(level) && !fromHere(req)) throw refuse(403, onlyHere("The approval level is raised", "From here you can lower it."));
    setApprovalLevel(level);
    return send(res, 200, { ok: true, level: approvalLevel() });
  }),

  // Your shell allow-list and "Always allow" commands ({ allow?: string[], exact?: string[] }).
  post("/api/shell", { allow: strings, exact: strings, deny: strings, ask: strings, allowHosts: strings }, ({ req, res, body: lists }) => {
    // From another machine the rules only get stricter (see loosensShell).
    if (!fromHere(req) && loosensShell(lists)) throw refuse(403, onlyHere("The shell rules are loosened (a line added to the allow-list, the always-allowed commands or the sandbox's hosts, or one changed or taken out of “Never run” or “Always ask”)", "From here you can make them stricter: take lines off the first three, add lines to the last two."));
    setShellLists(lists);
    return send(res, 200, { ok: true });
  }),

  // Take back what "Always allow" kept for a folder ({ folder, kind: "allow" | "exact", line }), or
  // all of it in every folder ({ all: true }). It only makes the crew ask more, so it's taken from any machine.
  post("/api/shell/forget", { folder: optionalText, kind: optionalText, line: optionalText, all: isTrue }, ({ res, body }) => {
    if (body.all) forgetShellAllowed();
    else {
      if (!body.folder || !body.line || (body.kind !== "allow" && body.kind !== "exact")) throw refuse(400, "Say which: folder, kind (allow or exact) and line, or all: true.");
      forgetShellAllowed({ folder: body.folder, kind: body.kind, line: body.line });
    }
    return send(res, 200, { ok: true });
  }),

  // The approval reviewer ({ on }): the smallest model clears routine commands before you're asked (reviewer.service.ts).
  post("/api/shell-reviewer", { on: flag }, ({ req, res, body }) => {
    // On, it runs commands you'd otherwise be asked about: a looser rule, so turned on here only.
    if (body.on && shellSettings().reviewer !== true && !fromHere(req)) throw refuse(403, onlyHere("The approval reviewer is turned on", "From here you can turn it off."));
    setShellReviewer(body.on);
    return send(res, 200, { ok: true, on: body.on });
  }),

  // Approvals in plain words ({ on }): the smallest model says what a command does, on its card (explain.service.ts).
  post("/api/plain-approvals", { on: flag }, ({ res, body }) => {
    setPlainApprovals(body.on);
    return send(res, 200, { ok: true, on: body.on });
  }),

  // How many dispatched quests run at once, camp-wide ({ n: 1–16 }).
  post("/api/quests-at-once", { n: sent }, ({ res, body }) => {
    const n = Number(body.n);
    if (!Number.isInteger(n) || n < 1 || n > QUESTS_MAX) throw refuse(400, `Pick a number from 1 to ${QUESTS_MAX}`);
    setQuestLimit(n);
    questLimitChanged(); // raised: the quests waiting for a slot that there is now room for start
    return send(res, 200, { ok: true, questsAtOnce: questLimit() });
  }),

  // Name new conversations with the smallest model ({ on }).
  // After a quest: how many times it's sent back to fix failing checks ({ fixAttempts }), and
  // whether changes are reviewed before the report ({ review }), whether that review goes to a
  // model from a different maker than the author's ({ otherProvider }). Who may take it is who you've
  // approved under Settings → Models (reviewProviders). Turning the review by another provider on
  // sends the crew's changes to another company and bills you there: that's done on the camp's own
  // machine. Turning it off works from anywhere.
  post("/api/quest-checks", { fixAttempts: sent, review: sent, otherProvider: sent }, ({ req, res, body }) => {
    // Only a real true or false: the check below and the write after it read the same value, so
    // nothing else (1, "true", {}) can slip past the one and be taken as on by the other.
    if (body.otherProvider !== undefined && typeof body.otherProvider !== "boolean") throw refuse(400, "otherProvider is true or false.");
    if (body.otherProvider === true && !reviewOtherProviderOn() && !fromHere(req)) throw refuse(403, onlyHere("The review by another provider is turned on", "From here you can turn it off."));
    if (body.fixAttempts !== undefined) {
      const n = Number(body.fixAttempts);
      if (!Number.isFinite(n) || n < 0 || n > FIX_ATTEMPTS_MAX) throw refuse(400, `Fix attempts go from 0 to ${FIX_ATTEMPTS_MAX}.`);
      setFixAttempts(n);
    }
    if (body.review !== undefined) setReviewChanges(!!body.review);
    if (body.otherProvider !== undefined) setReviewOtherProvider(body.otherProvider === true);
    return send(res, 200, { ok: true, fixAttempts: fixAttempts(), reviewChanges: reviewChangesOn(), reviewOtherProvider: reviewOtherProviderOn(), reviewProviders: reviewProviders() });
  }),

  // Rename this outpost ({ name }): the header, the page's title, notifications and the packs'
  // places all take the new name. It's kept in camp/outpost.json.
  post("/api/outpost/name", { name: sent }, ({ res, body }) => {
    renameOutpost(body.name);
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, name: OUTPOST.name });
  }, { fails: 400 }),

  // Say what this outpost is for ({ description }; empty takes it away). The crew reads it in
  // every prompt and the star chart shows it. Kept in camp/outpost.json.
  post("/api/outpost/description", { description: sent }, ({ res, body }) => {
    describeOutpost(body.description);
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, description: OUTPOST.description ?? "" });
  }),

  post("/api/auto-titles", { on: flag }, ({ res, body }) => {
    setAutoTitles(body.on);
    return send(res, 200, { ok: true, autoTitles: autoTitlesOn() });
  }),

  post("/api/adhd-replies", { on: flag }, ({ res, body }) => {
    setAdhdReplies(body.on);
    return send(res, 200, { ok: true, adhdReplies: adhdRepliesOn() });
  }),

  // Let agents edit the camp's own source ({ on }).
  post("/api/self-edit", { on: flag }, ({ req, res, body }) => {
    if (body.on && !selfEditAllowed() && !fromHere(req)) throw refuse(403, onlyHere(`The ${word("crew")} is let into the ${word("camp")}'s own code`, "From here you can turn that off."));
    setSelfEdit(body.on);
    return send(res, 200, { ok: true, selfEdit: selfEditAllowed() });
  }),

  // The camp's own hooks, for every conversation (SessionStart, UserPromptSubmit: hooks.service.ts).
  // They run as you without asking, so adding or changing one is done on this machine only, as a
  // folder's hooks are; from anywhere else they can be taken away.
  post("/api/camp-hooks", { hooks: sent }, ({ req, res, body }) => {
    const hooks = cleanHooks(body.hooks, CAMP_HOOK_EVENTS);
    const had = campHooks().map((h) => JSON.stringify(h));
    if (!fromHere(req) && !hooks.every((h) => had.includes(JSON.stringify(h)))) throw refuse(403, onlyHere(`The ${word("camp")}'s hooks are added or changed`, "From here you can take them away."));
    setCampHooks(hooks);
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, hooks: campHooks() });
  }),

  // Phone approvals through ntfy. The topic is the only thing that answers an ask from a phone,
  // and the server is where every ask's text goes, so both are read and set on this machine only:
  // the state every page gets says whether a topic is set, not what it is (campstate.service.ts).
  // GET: the topic, server and kinds, for Settings → Phone on this machine.
  get("/api/phone", ({ req, res }) => {
    if (!fromHere(req)) throw refuse(403, onlyHere("The phone topic is shown", "From here you can see whether phone approvals are on, and turn them off."));
    const p = phoneSettings();
    return send(res, 200, { topic: p.topic ?? "", server: p.server ?? "", approve: p.approve ?? null, on: !!phoneConfig() });
  }),
  // POST { topic, server, approve: [...] }; an empty topic turns it off, which is the one change
  // made from another machine: anything else would let it send asks, or answer them, elsewhere.
  post("/api/phone", { topic: text, server: text, approve: strings }, ({ req, res, body }) => {
    const topic = body.topic.trim();
    const server = body.server.trim();
    if (topic && !fromHere(req)) throw refuse(403, onlyHere("Phone approvals are set up or changed", "From here you can turn them off."));
    if (topic && !isTopic(topic)) throw refuse(400, "The topic must be 12–64 letters, digits, - or _ (make it long and random: anyone who knows it can answer).");
    const origin = topic && server ? ntfyOrigin(server) : DEFAULT_SERVER;
    if (!origin) throw refuse(400, "The server must be an address like https://ntfy.example.com (or http://, with a port if it needs one), and nothing after it.");
    const kinds = ["plan", "job", "question", "shell", "tool"];
    const approve = body.approve?.filter((k) => kinds.includes(k));
    setPhoneSettings(topic ? { topic, ...(server ? { server: origin } : {}), ...(approve ? { approve } : {}) } : {});
    emit({ type: "changed", what: "settings" }); // the bridge reads the reply topic these name, from now (phone.service.ts)
    return send(res, 200, { ok: true, on: !!phoneConfig() });
  }),

  // Other models (providers.provider.ts). connect: keep a provider's key ({ id, key }), once the provider
  // has accepted it. disconnect: forget it ({ id }). small: which model does the camp's own small
  // jobs ({ model }: a Claude model, "<provider>:<model>", "auto", or null for the default).
  post("/api/providers/", notFound, { match: "prefix" }),
  // guide: write the wiki's models guide now (it's also rewritten whenever what's connected changes).
  post("/api/providers/guide", async ({ res }) => send(res, 200, { ok: true, path: await writeModelGuide() }), { fails: fixableOr(500) }),
  // A key decides where the crew's work is sent (and who bills for it): kept on this machine only.
  post("/api/providers/connect", { id: text, key: sent }, async ({ req, res, body }) => {
    if (!fromHere(req)) throw refuse(403, onlyHere("A provider's key is kept", "From here you can disconnect one."));
    const provider = await connectProvider(body.id, body.key);
    takesAgain(body.id); // (a refusal of the key before this one says nothing about it)
    void writeModelGuide().catch(() => {});
    return send(res, 200, { ok: true, provider });
  }, { fails: fixableOr(500) }),
  post("/api/providers/disconnect", { id: text }, ({ res, body }) => {
    const gone = disconnectProvider(body.id);
    if (gone && smallModel()?.startsWith(`${body.id}:`)) setSmallModel(null); // its small-jobs model went with it
    if (gone) void writeModelGuide().catch(() => {});
    return send(res, 200, { ok: gone });
  }, { fails: fixableOr(500) }),
  // approve: say a provider may be sent confidential projects' work ({ id, on }).
  // Approving sends confidential work to another company: on this machine only; taking it back works from anywhere.
  post("/api/providers/approve", { id: text, on: isTrue }, ({ req, res, body }) => {
    if (body.on && !fromHere(req)) throw refuse(403, onlyHere("A provider is approved for confidential projects", "From here you can take an approval back."));
    const ok = approveProvider(body.id, body.on);
    if (ok) void writeModelGuide().catch(() => {});
    return send(res, 200, { ok });
  }, { fails: fixableOr(500) }),
  post("/api/providers/small", { model: sent }, async ({ res, body }) => {
    // "auto": Auto picks for each small job (small.provider.ts). It has one setting there: the cheapest model that's up to it.
    const model = body.model ? (isAutoChoice(String(body.model)) ? "auto" : String(body.model)) : null;
    if (model && model !== "auto" && !(await listModels()).models.some((m) => m.id === model)) throw refuse(400, `Unknown model "${model}"`);
    setSmallModel(model);
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, smallModel: smallModel() });
  }, { fails: fixableOr(500) }),
  post("/api/providers/auto-exclude", { model: text, on: isTrue }, ({ res, body }) => {
    // on: true lets Auto pick the model again; false takes it out of Auto's choices (routing.service.ts).
    if (!body.model) throw refuse(400, "No model given");
    setAutoExcluded(body.model, body.on);
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, autoExclude: autoExcluded() });
  }, { fails: fixableOr(500) }),
  // What another provider's model costs you, per million tokens ({ model: "groq:kimi-k3", or "groq:" for all of
  // them, input, output }); input null takes the price back out. Zero and zero is free, so a run's
  // budget no longer counts it: a runner's models and Claude's aren't priced here.
  post("/api/providers/price", { model: text, input: sent, output: sent }, ({ res, body }) => {
    if (!PROVIDERS.some((p) => body.model.startsWith(`${p.id}:`))) throw refuse(400, "Pick a model from a provider you've connected, or all of a provider's.");
    try { setModelPrice(body.model, body.input === null ? null : { input: body.input, output: body.output }); }
    catch (e: any) { throw refuse(400, e.message); }
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, modelPrices: modelPrices() });
  }, { fails: fixableOr(500) }),

  // Runners: other companies' coding CLIs (acp.provider.ts). The list says, for each, whether it's
  // on, how it's connected, and whether its CLI is there and signed in (looked for only once it's on).
  get("/api/runners", async ({ res }) => send(res, 200, { runners: await runnersState() })),
  // check: look for a runner's CLI again now ({ id }), whether or not it's on.
  post("/api/runners/check", { id: text }, async ({ res, body }) => {
    if (!runnerConfig(body.id)) throw refuse(400, `Unknown runner "${body.id}"`);
    forgetRunnerProbes();
    return send(res, 200, { ok: true, runner: await runnerState(body.id as RunnerId, true) });
  }, { fails: fixableOr(500), localOnly: true }),
  // set: switch one on or off ({ id, on }), choose how it connects ({ connect: "signin" or a provider
  // whose key the camp holds }), or put one of its models in or out of Auto's choices ({ model, auto }).
  // Only from this machine: it decides what gets started here, and on whose key.
  post("/api/runners/set", { id: text, on: sent, connect: sent, model: sent, auto: sent }, async ({ res, body }) => {
    const cfg = runnerConfig(body.id);
    if (!cfg) throw refuse(400, `Unknown runner "${body.id}"`);
    const now = runnerSettings(cfg.id);
    if (body.on !== undefined) setRunnerSettings(cfg.id, { on: !!body.on });
    if (body.connect !== undefined) {
      const connect = String(body.connect);
      if (connect !== "signin" && !cfg.key?.kinds.includes(connect as any)) throw refuse(400, `${cfg.name} can't be connected with "${connect}".`);
      // Its models are named differently on a key, so the ones picked for Auto don't carry over.
      if (connect !== now.connect) setRunnerSettings(cfg.id, { connect, auto: [] });
    }
    if (body.model !== undefined) {
      const model = String(body.model);
      if (runnerModel(model)?.runner !== cfg.id) throw refuse(400, `"${model}" isn't one of ${cfg.name}'s models.`);
      const auto = new Set(runnerSettings(cfg.id).auto);
      if (body.auto) auto.add(model); else auto.delete(model);
      setRunnerSettings(cfg.id, { auto: [...auto] });
    }
    forgetRunnerProbes();
    emit({ type: "changed", what: "settings" });
    return send(res, 200, { ok: true, runner: await runnerState(cfg.id) });
  }, { fails: fixableOr(500), localOnly: true }),

  // A run a restart cut off: picked up by itself, asked about first, or left ({ mode: "on" | "ask" | "off" }).
  post("/api/pick-up", { mode: sent }, ({ res, body }) => {
    if (!isPickUpMode(body.mode)) throw refuse(400, "Pick one of: on, ask, off.");
    setPickUpMode(body.mode);
    return send(res, 200, { ok: true, pickUp: pickUpMode() });
  }),

  // How many expeditions run at once ({ parallel: 1–8 }).
  post("/api/parallel", { parallel: sent }, ({ res, body }) => {
    const n = Number(body.parallel);
    if (!Number.isInteger(n) || n < 1 || n > PARALLEL_MAX) throw refuse(400, `Pick a number from 1 to ${PARALLEL_MAX}`);
    setParallelLimit(n);
    drain(); // a higher limit starts queued work now
    return send(res, 200, { ok: true, parallel: parallelLimit() });
  }),

  // What the camp does unasked ({ brief, briefAt, retro }).
  post("/api/drive", whole, ({ res, body }) => {
    setDrive(body); return send(res, 200, { ok: true, drive: drive() });
  }),
];
