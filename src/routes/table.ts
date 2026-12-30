// Every route the server answers: the route files, in one list. src/server.ts mounts it, and
// tests/server/route-inventory.test.ts reads it to check nothing was added, lost or regated.

import type { Route } from "./router.js";
import { uploadsRoutes } from "./uploads.routes.js";
import { notesRoutes } from "./notes.routes.js";
import { memoryRoutes } from "./memory.routes.js";
import { rulesRoutes } from "./rules.routes.js";
import { planRoutes } from "./plan-owner.routes.js";
import { settingsRoutes } from "./settings.routes.js";
import { crewRoutes } from "./crew.routes.js";
import { reposRoutes } from "./repos.routes.js";
import { terminalRoutes } from "./terminal.routes.js";
import { browserRoutes } from "./browser.routes.js";
import { inboxRoutes } from "./inbox.routes.js";
import { projectsRoutes } from "./projects.routes.js";
import { filesRoutes } from "./files.routes.js";
import { skillsRoutes } from "./skills.routes.js";
import { connectorsRoutes } from "./connectors.routes.js";
import { mcpcontextRoutes } from "./mcpcontext.routes.js";
import { slackmcpRoutes } from "./slackmcp.routes.js";
import { ticketsRoutes } from "./tickets.routes.js";
import { reportsRoutes } from "./reports.routes.js";
import { jobsRoutes } from "./jobs.routes.js";
import { runRoutes } from "./run.routes.js";
import { checksRoutes } from "./checks.routes.js";
import { sideRoutes } from "./side.routes.js";
import { walkthroughRoutes } from "./walkthrough.routes.js";
import { listenRoutes } from "./listen.routes.js";
import { listenLiveRoutes } from "./listenlive.routes.js";
import { velocityRoutes } from "./velocity.routes.js";
import { liveRoutes } from "./live.routes.js";
import { pageRoutes } from "./page.routes.js";

export const ROUTES: Route[] = [
  ...uploadsRoutes,
  ...notesRoutes,
  ...memoryRoutes,
  ...rulesRoutes,
  ...settingsRoutes,
  ...planRoutes,
  ...crewRoutes,
  ...reposRoutes,
  ...terminalRoutes,
  ...browserRoutes,
  ...inboxRoutes,
  ...projectsRoutes,
  ...filesRoutes,
  ...skillsRoutes,
  ...connectorsRoutes,
  ...mcpcontextRoutes,
  ...slackmcpRoutes,
  ...ticketsRoutes,
  ...reportsRoutes,
  ...jobsRoutes,
  ...runRoutes,
  ...checksRoutes,
  ...sideRoutes,
  ...walkthroughRoutes,
  ...listenRoutes,
  ...listenLiveRoutes,
  ...velocityRoutes,
  ...liveRoutes,
  ...pageRoutes,
];
