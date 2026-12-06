// The address bar's dev servers say where each came from: a terminal, the crew, or one crew
// member's background process by its id.
import { expect, test } from "vitest";
import { suggestionsFor } from "./suggestions.ts";

test("a server the crew keeps running in the background says whose it is and its id", () => {
  const got = suggestionsFor({
    servers: [
      { port: 3104, url: "http://localhost:3104/", command: "npm run dev", from: "crew", by: "Artificer", proc: "p3", project: "web" },
      { port: 3000, url: "http://localhost:3000/", command: "npm start", from: "crew", project: "api" },
      { port: 5173, url: "http://localhost:5173/", command: "node vite", from: "terminal", project: "site" },
    ],
    recent: [],
  });
  expect(got.map((s) => s.detail)).toEqual([
    "web · the Artificer's p3: npm run dev",
    "api · started by the crew: npm start",
    "site · node vite",
  ]);
});
