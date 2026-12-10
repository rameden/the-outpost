// A connector's resources and prompts (mcpcontext.service.ts), for the message box: what the crew
// member a message goes to can be sent from their MCP servers, and, when it's sent, one resource read
// or one prompt filled in. Either is saved with that message's uploads (as a ticket is), so it
// reaches the crew as an attached file, between connectorData's tags, as it was when sent.

import { saveUpload } from "../services/run/attachments.service.js";
import { getPrompt, listPrompts, listResources, readResource } from "../services/integrations/mcpcontext.service.js";
import { fixableOr, send } from "../utils/http.js";
import { sent, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

const projectOf = (p: unknown) => (typeof p === "string" && p ? p : undefined);
const save = (name: string, said: string, batch: unknown) =>
  saveUpload({ name: `${name}.md`, data: Buffer.from(said).toString("base64"), batch: typeof batch === "string" ? batch : undefined });

export const mcpcontextRoutes: Route[] = [
  // The resources and prompts of the servers camp/mcp.json gives a crew member (?agent=), for a
  // message in a project (&project=: a confidential one leaves remote servers out). A server
  // that's down, or has none, adds nothing.
  get("/api/mcp/context", async ({ res, url }) => {
    const agent = url.searchParams.get("agent") ?? "";
    const project = url.searchParams.get("project") || undefined;
    const [resources, prompts] = await Promise.all([listResources(agent, project), listPrompts(agent, project)]);
    return send(res, 200, { resources, prompts });
  }),

  // A resource attached to a message, read as the message is sent ({ agent, server, uri, project?, batch? }).
  // A binary one, or one the server no longer lists, is a 400 saying so.
  post("/api/mcp/resource", { agent: text, server: text, uri: text, project: sent, batch: sent }, async ({ res, body }) => {
    const r = await readResource(body.agent, body.server, body.uri, projectOf(body.project));
    return send(res, 200, { ...save(`${body.server}-${r.name}`, r.text, body.batch), cut: r.cut });
  }, { fails: fixableOr(502) }),

  // A prompt run from the / menu, filled in ({ agent, server, name, args, project?, batch? }). One
  // missing a required argument is a 400, and the server isn't asked.
  post("/api/mcp/prompt", { agent: text, server: text, name: text, args: sent, project: sent, batch: sent }, async ({ res, body }) => {
    const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};
    const p = await getPrompt(body.agent, body.server, body.name, args, projectOf(body.project));
    return send(res, 200, save(`${body.server}-${p.name}-prompt`, p.text, body.batch));
  }, { fails: fixableOr(502) }),
];
