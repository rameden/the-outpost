// The page that lists all your projects, each as a card (the catalog's Plate, opening from anywhere on it): its folders, its description, and how
// many conversations it has.

import type { View } from "../feed/conversation.ts";
import { plural, when } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { ofProject } from "../utils/projects.ts";
import { w } from "../utils/words.ts";
import { Button, LinkButton, Plate, PlateBody } from "../parts/parts.tsx";

// A description as one plain line, for a card (the project's page shows it formatted).
const plain = (text?: string) => (text ?? "").replace(/[*_`#>]+/g, "").replace(/^\s*[-•]\s+/gm, "").replace(/\s+/g, " ").trim();

export function ProjectsOverview({ S, setView, onNew }: { S: CampState; setView: (v: View) => void; onNew: () => void }) {
  return (
    <div className="feed pc-dock-feed proj-page">
      <header className="proj-head">
        <div>
          <h2>Projects</h2>
          <div className="meta">Each project keeps its conversations together and decides what the {w("crew")} sees: its folders, your notes, and what they've learned there.</div>
        </div>
        <div className="proj-actions"><Button small variant="primary" icon="plus" onClick={onNew}>New project</Button></div>
      </header>
      <ul className="plate-grid">
        {S.history.projects.map((p) => {
          const list = ofProject(S, p.id);
          return (
            <li key={p.id}>
              <Plate className="plate-opens proj-plate"
                title={<LinkButton icon={false} inherit className="opens-title" onClick={() => setView({ kind: "project", id: p.id })}>{p.pinned && <><Icon name="pin" /> </>}{p.name}</LinkButton>}
                foot={<span className="pc-meta">{list.length} {plural(list.length, "conversation")}{list[0] ? ` · last ${when(list[0].updated)}` : ""}</span>}>
                <PlateBody>
                  {!!p.links?.length && <code>{p.links.map((l) => `links/${l}/`).join("  ")}</code>}
                  <span className="proj-card-desc">{plain(p.description) || (p.id === "general" ? "Anything not filed under a project." : "No description yet.")}</span>
                </PlateBody>
              </Plate>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
