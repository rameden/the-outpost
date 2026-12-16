import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { promisify } from "node:util";
import { planStoreExists, planStoreRefs } from "../services/chatgpt/auth-store.service.js";
import { ACCESS, PORT } from "../services/outposts/here.service.js";
import { isLocal, relayed } from "../services/outposts/access.service.js";
import { planRuntime } from "../services/chatgpt/runtime.service.js";
import { planEnabled, planId } from "../services/chatgpt/policy.service.js";
import { blocked, preflight } from "../services/run/plan-agent.service.js";
import { refuse, send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";
import { chatgptRoutes } from "./chatgpt.routes.js";

// Never infer owner from the shared camp key, or a forwarded localhost connection.
// Pair one tab by matching a browser challenge at the host's physical desktop.
const base = "/api/chatgpt-plan";
const local = { localOnly: true, bodyLimit: 16384 };
const eligible = () => !ACCESS.lan && !ACCESS.proxied.length && ACCESS.listen === "127.0.0.1" && !process.env.SSH_CONNECTION;
const enabled = () => eligible() && planEnabled();
// Deployment eligibility gates plan use. Even cleanup requires a direct local browser.
const direct = (req: IncomingMessage) => isLocal(req.socket.remoteAddress) && !relayed(req.headers)
  && [`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host ?? "")
  && req.headers["sec-fetch-site"] === "same-origin" && !req.headers["user-agent"]?.includes("Electron/");

// Only probe this outpost. Leave opening, creation and migration to the approved runtime.
const hasStore = () => planStoreExists();
const reject = () => refuse(403, "Unlock the plan at the local desktop in Settings → Models.");
const invalid = () => refuse(400, "Invalid plan request.");
function body(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
async function desktopPrompt(message: string) {
  const mac = process.platform === "darwin";
  await promisify(execFile)(mac ? "/usr/bin/osascript" : "/usr/bin/zenity", mac
    ? ["-e", `display dialog "${message}" buttons {"Deny", "Allow"} default button "Deny" cancel button "Deny"`]
    : ["--question", "--default-cancel", "--text", message], { timeout: 45000 });
}

export function createPlanRoutes(prompt = desktopPrompt, start = planRuntime) {
  let lease = "", expires = 0, prompting = false, cleanupOnly = false;
  let app: ReturnType<typeof planRuntime> | undefined;
  const canUse = () => !cleanupOnly && enabled();
  const owner = (req: IncomingMessage) => direct(req) && expires > Date.now() && req.headers["x-plan-owner"] === lease
    && (canUse() || hasStore());
  const runtime = () => app ??= start(() => canUse() && expires > Date.now());
  async function closePlan() { expires = 0; await app?.close(); }

  const planRoutes: Route[] = [
    post(`${base}/unlock`, body, async ({ req, res, body: input }) => {
      if (!direct(req) || typeof input.code !== "string" || !/^[a-f0-9]{8}$/.test(input.code) || Object.keys(input).length !== 1) throw reject();
      const cleanup = !enabled();
      if (prompting || (cleanup && !hasStore())) throw reject();
      prompting = true;
      try {
        const scope = cleanup ? "sign out of" : "manage and spend";
        await prompt(`Allow this tab to ${scope} your ChatGPT plan for 30 minutes? Confirm only if you just requested access in local Outpost Settings and the code matches: ${input.code}`);
        lease = randomBytes(32).toString("hex"); expires = Date.now() + 1800000;
        cleanupOnly = cleanup;
      } catch { throw reject(); } finally { prompting = false; }
      send(res, 200, { lease });
    }, local),
    ...chatgptRoutes(() => runtime().settings, { enabled: canUse, isOwner: owner, usageLog: () => runtime().usageLog(),
      // The store is read without starting the runtime, so a status read never migrates it.
      signOut: async () => ({ registrationRefs: planStoreRefs(), revocationUnconfirmed: !!app && await app.revocationUnconfirmed() }) }),
    ...runRoutes(runtime, req => canUse() && owner(req)),
  ];
  return { planRoutes, closePlan };
}

export const { planRoutes, closePlan } = createPlanRoutes();

function runRoutes(runtime: () => ReturnType<typeof planRuntime>, allowed: (req: IncomingMessage) => boolean): Route[] {
  return [get(`${base}/runs`, async ({ req, res, url }) => {
    if (!allowed(req) || url.search) throw reject();
    const ref = await runtime().selected();
    send(res, 200, ref ? runtime().queue.recent(ref) : []);
  }, { localOnly: true }),
  post(`${base}/run`, body, async ({ req, res, body: input, url }) => {
    if (!allowed(req) || url.search) throw reject();
    const { action, id, question, model, registrationRef, provider, required, file } = input;
    const ref = await runtime().selected();
    if (!ref || (id !== undefined && (typeof id !== "string" || !planId(id)))) throw invalid();
    const { queue } = runtime();
    if (action === "resume" || action === "cancel") {
      if (!id || Object.keys(input).length !== 2 || !queue.recent(ref).some(r => r.id === id)) throw invalid();
      if (action === "resume") await runtime().resume(id, ref);
      else queue.cancel(id);
      send(res, 200, { id }); return;
    }
    if (action !== "start" || provider !== "chatgpt_plan" || registrationRef !== ref || typeof question !== "string" || typeof model !== "string"
      || (file !== undefined && typeof file !== "string") || Object.keys(input).some(k => !["action", "id", "registrationRef", "provider", "model", "file", "question", "required"].includes(k))) throw invalid();
    try {
      preflight(required);
      const run = queue.start({ registrationRef, model, provider }, question, file, required as string[], id);
      send(res, 200, { id: run });
    } catch { throw refuse(400, blocked); }
  }, local)];
}
