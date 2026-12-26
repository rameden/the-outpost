// Run by tests/integration/own-code.test.ts in a process of its own whose folder is the code's
// folder: an outpost that runs where its code is (Tosche Station). The file tools' folder is fixed when
// tools.tool.ts loads, so this case can't be reached from a test's own throwaway folder.
// It asks and writes nothing: what the file tools and the sandbox's plan would answer for every
// name at the top of the folder, read from the folder as it is now, and for a few that aren't there.
import { readdirSync } from "node:fs";
import { join } from "node:path";

const repo = process.cwd();
const { campPath, sandboxPlanFor } = await import(join(repo, "src/tools/tools.tool.ts"));
const { selfEditAllowed } = await import(join(repo, "src/services/outposts/settings.service.ts"));

const why = (path: string): string => { try { campPath(path, "write", "artificer"); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); } };
const top = readdirSync(repo, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() }));
const refused: Record<string, string> = {};
for (const e of top) refused[e.name] = why(e.dir ? `${e.name}/probe.txt` : e.name);
const others: Record<string, string> = {};
for (const path of ["a-folder-nobody-listed/probe.ts", "notes/plan.md", "camp/agents/artificer/outputs/probe.txt", "camp/agents/scout/outputs/probe.txt", "scripts/env.mjs", ".git/hooks/pre-commit", ".github/workflows/ci.yml", ".claude/commands/probe.md"]) others[path] = why(path);

process.stdout.write(JSON.stringify({ repo, selfEdit: selfEditAllowed(), top, refused, others, plan: sandboxPlanFor(repo, "artificer") }));
process.exit(0);
