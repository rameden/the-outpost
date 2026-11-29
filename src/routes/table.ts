// Every route the server answers: the route files, in one list. src/server.ts mounts it, and
// tests/server/route-inventory.test.ts reads it to check nothing was added, lost or regated.

import type { Route } from "./router.js";
import { uploadsRoutes } from "./uploads.routes.js";

export const ROUTES: Route[] = [
  ...uploadsRoutes,
];
