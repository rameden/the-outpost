# Tour and Promo log

When the Tour (`docs/index.html`) and the Promo page (`docs/landing.html`) were last brought up to date, and which merged pull requests that covered. The `update-tour-promo` skill reads the last entry to know where to start, and adds a new one at the top each time.

Each entry: the date (month first), the PR that made the update, the commit on `main` it covers up to (`Covered through`), the PRs it took in, and the ones it looked at and left out.

## 12/10/2026 — pending

- Covered through: `f39936b6a00f403a72bbf5d99b1264c82840207e` (unchanged: this one took in no pull requests)
- Not an update: the two pages were cut back to their jobs. The Tour is a walk through Outpost again, in the order how a run goes, the crew, the kit, Orbit, the films, the rules, costs, Outpost and Claude Code, the name, getting started, the FAQ, with each card a short paragraph and a few bullets. The Promo page lost the lists in its crew aside, its kit intro and its setup notes. Both now say macOS and Linux, not Windows.
- What the Tour no longer says is in `docs/how-it-works.md` and the pages beside it, which the Tour links to.

## 12/04/2026 — #356

- Covered through: `f39936b6a00f403a72bbf5d99b1264c82840207e` (the merge of #355)
- Took in:
  - Tour, theme-pack paragraph beside Barnstorm: Whiteout, the skiing game in the More menu (the haze, steering, ramps and tricks, the snow beast, huts, being caught, best scores, dressed for whichever decoration is on, one game on the page at a time) (#342, #343, #345, #346, #347, #349, #355).
  - Tour, mission control: ADHD-style replies, the switch, `/adhd`, the button and its badge (#335, #337, #344); Skip on the To rate page (#338).
  - Tour, Projects card: the Scribe drafts commit messages and pull request descriptions from either Commit button (#331, #339).
  - Tour, Memory card: suggestions already kept or turned down aren't put again (#340). Other models card: the reviewer's approval is Settings → Models (#327). Housekeeping card: every worktree the camp made that nothing uses (#341). Star chart card: a launch folds the chart into the stars running into the mark (#328, #329, #332, #333, #334, #348, #350).
  - Promo: nothing; none of these is a headline, and nothing there was wrong.
- Left out: internal, or fixes to what the pages already claim (#330, #336, #354); added then taken out again (#351, #352, #353).
- Also brought up to date: `docs/how-it-works.md` (a Whiteout entry under the hood, and the games in the More menu).

## 12/03/2026 — #326

- Covered through: `98d88dc0329aed15232e2b1acd531063ffd3a0bb` (the merge of #325)
- Took in:
  - Tour: a Bug reports card beside the browser's: record, ticket, Test Pilot replay, the five-minute buffer, Outpost Recorder, outside reports kept as information (#280, #282, #284, #292, #294, #309, #323).
  - Tour, browser card: Console and Network (#267); copy text, cURL with secrets masked, HAR (#318, #321); crew tabs' own cookies and proxy (#304, #310).
  - Tour, Projects card: Linear beside Jira (#277, #286, #291, #313) and Figma (#278); the Tickets card names Linear too.
  - Tour, Memory card: recall by meaning (#281, #297). Other models card: the Copilot runner (#283, #299, #307, #311, #317) and the review on an approved other provider (#275, #295). Skills card: skills matched to each task (#256). Mission control: Settings → Folders (#261). Rules: outside bug reports are information.
  - Tour and Promo: the Spring, Autumn and Retro Arcade packs in the pickers and the text (#242); the Tour's decorations paragraph covers what they now do (#244, #246, #247, #248, #249, #251, #252, #269, #271, #272, #274).
  - Promo: the built-in browser and bug reports in the kit's intro; Jira or Linear in the note-to-pull-request card.
- Left out: already on the pages (#238, #240, #259, #260, #262, #265, #266, #268, #276, #279, #296, #302, #303); internal, or fixes to what the pages already claim (#239, #241, #243, #250, #253, #255, #258, #263, #264, #270, #285, #287, #288, #289, #290, #298, #300, #301, #306, #308, #312, #314, #315, #316, #319, #320, #322, #324, #325); added then removed (#245, #254).
- Also brought up to date: `docs/how-it-works.md` (the browser's devtools, copying and bug reports, Outpost Recorder, runners, memory by meaning, Linear and Figma, the six decorations and twelve packs), `docs/configuration.md` (the review on another provider, new `camp/` files and variables), `docs/safety.md`, `docs/development.md` and the README's pointer.
- Not done: no film shows the browser.

## 12/01/2026 — #237

- Covered through: `c2010241099e774923358ba1c85586b545b2accc` (the merge of #237)
- Took in: the desktop app, `npm run app:install` and the star chart's Updates button (an optional sixth setup step, a card on the app and two FAQ entries in the Tour; a card under the install commands on the Promo page).
- Since then, outside this log: #279 added the star loop to the Tour and the Promo page on its own.

## 11/29/2026 — #196

- Covered through: the merge of #196
- Took in: what the outpost does after #126–#195.
