// Getting Outpost, written once: the Tour's last chapter and the Promo page's last section both show
// these. The README's "Install and first run" says the same five commands, and the site build's
// test holds it to these: when one changes, change it in both.
import type { Install } from "./shape.ts";

export const INSTALL: Install = {
  steps: [
    { run: "git clone https://github.com/rameden/the-outpost.git && cd the-outpost" },
    { run: "npm install -g @anthropic-ai/claude-code", note: "Once, if `claude` isn't installed. Skip it on an API key." },
    { run: "npm install" },
    { run: "claude auth login", note: "On an API key, connect it in Settings once the outpost is open." },
    { run: "npm start", note: "The star chart opens. Launch your first outpost and you're in." },
  ],
  needs: [
    "Node 22.22.2+ or 24.15+, with npm",
    "Claude Pro or Max through Claude Code, or an API key",
    "macOS, with an app for your Dock. Linux as an always-on host",
  ],
  mac: "On a Mac, `npm run app:install` puts Outpost in your Applications folder.",
};
