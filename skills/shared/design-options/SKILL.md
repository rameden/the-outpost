---
name: design-options
description: "Use when the user wants a few designs to pick from before anything is built: \"give me 3 layouts\", \"show me some options\", \"a couple of directions for this screen\", mockups to choose between. Says how to make two or three options that really differ, as HTML mockups in the app's own look with a screenshot each, and how they get to the user as a card to pick from or tweak."
triggers: design options, options to pick, pick from, layouts, mockups, mock up, directions, variations, before we build, wow factor
---

# Design options to pick from

The user picks a direction before anything is built. Your job is to make that choice easy: two or three options they can see side by side, each different enough to be worth choosing between, and nothing built into the app yet.

## Who does what

- **The Quartermaster** sends one crew member to make all the options (one maker, so they're drawn the same way and differ only where they're meant to). Pick whoever can write HTML and use the browser. Then, when the maker's report is back, the Quartermaster calls `offer_choices` with their `options.json` as the manifest and the maker's name, and ends the turn. The card under the reply is how the user picks: don't also list the options as a numbered list to type back.
- **The maker** follows the rest of this page.
- When the user picks one, a message comes back saying which, with its files. That is the go-ahead to plan the build from that option. When they ask for a tweak, the same maker redraws (only the options named, unless the note says otherwise), and the Quartermaster offers the new round with `offer_choices` again.

## Making the options

1. **Read first.** Look at the screen or component being designed, the app's stylesheet tokens (colours, type, spacing, radii), and a part or two it would be built from. Mockups in the app's real look are worth far more than generic ones.
2. **Decide the directions before drawing.** Write one line for each: what it puts first and what it gives up. They must differ in layout or interaction (where things sit, what's shown at once, how you move through it), not only in colour or border radius. If the user named an example ("like GitHub Desktop"), one option can follow it closely and the others can push further from it.
3. **Same content in all of them.** The same realistic data (real-looking names, numbers and lengths, never lorem ipsum) in every option, so the user compares the design and not the data.
4. **One HTML file for each option**, self-contained: its CSS inline or in one shared file beside them, no build step, no network fonts or scripts. Copy the app's token values into it rather than linking the app's stylesheet. Throwaway code: it's never imported by the app.
5. **Screenshot each one the same way.** Serve the folder on localhost in the background (`python3 -m http.server 0 --bind 127.0.0.1 --directory <folder>` with `background: true`, then read the port it printed), `browser_open` each page, and take one `browser_screenshot` at the same window size for all of them. If the app has a dark theme, a dark shot of each is welcome but optional. Stop the server when you're done.
6. **Look at your own screenshots** (`view_file`) before you report. A broken layout, a missing font or an empty panel goes back to step 4.

## Where it all goes

In your outputs folder, one folder for the request: `outputs/<short-name>/`, with `a.html`, `b.html`, `c.html`, their pictures `a.png`, `b.png`, `c.png`, and `options.json`:

```json
{
  "title": "Files view",
  "options": [
    { "label": "Flat list", "pitch": "GitHub Desktop's layout: a flat file list beside a unified diff.", "tradeoff": "Long paths get cut off; deep folders are hard to scan.", "picture": "camp/agents/<you>/outputs/files-view/a.png", "page": "camp/agents/<you>/outputs/files-view/a.html" }
  ]
}
```

- `label`: two to four words, a name the user can say ("Folder tree", not "Option B").
- `pitch`: one sentence on what it is and who it suits.
- `tradeoff`: one sentence on what it gives up.
- `picture` and `page`: paths as the feed shows them (starting `camp/`).

Two options are fine when there are really only two ways to go; never more than three.

## Rounds

A tweak is a new round in a new folder (`outputs/<short-name>-2/`), so earlier rounds stay as they were. Keep the options that weren't asked about as they are, copied over, so the new card still shows all of them side by side.

## Your report

Say which folder they're in, a line for each option (its label and pitch), and anything you couldn't do (no dark theme, a font you had to stand in for). Don't recommend one unless asked: the user is choosing.
