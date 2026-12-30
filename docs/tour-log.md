# Tour and Promo log

When the Tour (`docs/index.html`), the Promo page (`docs/landing.html`) and the Films page (`docs/films.html`) were last brought up to date, and which merged pull requests that covered. The `update-tour-promo` skill reads the last entry to know where to start, and adds a new one at the top each time.

Each entry: the date (month first), the PR that made the update, the commit on `main` it covers up to (`Covered through`), the PRs it took in, and the ones it looked at and left out.

Since 12/30/2026 the three pages are built from `docs/site/` (`npm run site:build`) and never edited by hand. Entries before that one describe hand edits to pages that no longer exist: they are kept as the record, and their section names (`kit`, `nums`, the films' tabs) are the old pages'.

## 12/30/2026 — #PENDING (the rebuild)

The pages were written again from the ground up, in six pull requests, and this one made them the live ones: #1007 (the films' seventh crew member), #1013 (the build and the frame), #1017 (fonts and pictures as files beside the page), #1021 (the Promo page), #1029 (the Tour's chapters 1 to 4), #1035 (chapters 5 to 9, the questions and the Films page), and the swap.

- Covered through: `6547b16f3f4deec3945071eb644b9409ffa2b7a2` (the merge of #1001: the rebuild was planned from the 178 pull requests #825 to #1001 that the old pages were behind)
- What the pages are now:
  - The Tour (`docs/index.html`; `/splash` in an outpost, `/about` on the public site): nine chapters in the order a newcomer meets things (a run, the crew, mission control, talking to it, what it remembers, your code and tickets, while you're away, your call, outposts and getting one), 22 stops with a screenshot each, four promises in chapter 8, five questions, and two films played where they stand (the whole sky, the constellation). 2,694 words of a budget of 2,750.
  - The Promo page (`docs/landing.html`; the public site's `/`): the scroll film, one ask in four beats, the crew of seven, three reasons, five commands. 550 words.
  - The Films page (`docs/films.html`; `/films` in both): all eight films, each a still with Play. New.
  - The facts on them (the crew and what each pack calls them, the marks, colours, palettes, fonts, `/commands`) are read from the code as the pages are built; the screenshots are taken by `npm run site:shots` from a throwaway outpost; a budget for words, bytes and pictures holds each page to its job.
- Took in, new to the pages: Velocity, `/parallel`, the Surveyor (a crew of seven, drawn as line marks under all twelve packs, no emoji), crew badges, a crew member drafted from a line, the button for the one next step, the night shift as it now is.
- For the reference only, from the same 178: Jira writes behind a card, an outpost run on a feature branch, the nightly restart, choices as rows, the file viewer's previews, the decoration scenes.
- Left the Tour for the reference (`docs/how-it-works.md` and its neighbours, which a later pull request brings up to date): connectors, other models and how Auto chooses, housekeeping, Standup's controls, the voice providers' data terms, Node's version numbers, the Linux notes, the name's essay and the orb, "Outpost beside Claude Code" as a section, the numbers strip, and the old Tour's Orbit demo and six-film tab strip (the films are on their own page).
- Not looked at for the pages, merged after the plan was drawn up: #1002 to #1041 other than the rebuild's own. A reader would notice the Walkthrough (#1024, #1028, #1032), the Slack panel, linked threads, posting and the Slack view (#1014, #1019, #1023, #1026, #1031, #1041), each linked folder's tile and catching folders up (#1016, #1022, #1025, #1036). The next update starts from `Covered through` and sorts these.
- Still to do: the films other than the whole sky wear the Starship pack's names, the night shift film says "at most three small model calls" and the constellation film pins a star; the Tour and the Films page say so in words. Changing a film is its own work.

## 12/19/2026 — #824

- Covered through: `7069609e147fa70291e547fc7e1032b9768ad511` (the merge of #823)
- Took in:
  - Dictation (#811, #812, #813, #814, #816, #818, #820, #821, #822, #823). Tour: a Dictation card in mission control (the key or the mic, hold or tap, Esc, your own Enter, words as you speak with Gemini and their switch, who hears you, the microphone only while you hold it, no audio kept, what it doesn't do yet); the Ask stop says a request can be said; the FAQ's data answer names the speech provider, a new FAQ entry gives where your voice goes for each choice, in the words the code shows, and the Linux answer says dictation hasn't been tried there or on an Intel Mac. The Read aloud card keeps its words under a tag of its own. Promo: the kit's lede. Reference: `docs/how-it-works.md` (Dictation, under the page), `docs/configuration.md` (`camp/listen.json`, the Gemini speech addresses), `docs/safety.md`.
  - A small change goes straight to one crew member with no plan (#611). Tour: the Approve the plan stop and the plan stat; Promo: the plan number.
  - The next step as a button that sends it to the crew member (#719). Tour: the Reports come home stop; Reference: the page.
  - The browser opens from the ··· menu, not an icon in the header (#566). Tour: the browser card.
  - Skills as /commands, added by pasting a SKILL.md, proposed by a plain chat (#794, #795, #796). Tour: the Skills card; Reference: memory and skills, `docs/commands.md`.
  - Reference only: Log and Status in place of Condensed and Detailed (#805), conversations marked done (#710), the file viewer's editor and videos (#713, #678), retrying a failed plan step from its row (#731), the memory limit on a crew command and `CAMP_CMD_MEMORY` (#697).
- Already on the pages: #550, #551, #555, #557 (the browser, in the last entry), #594, #652, #665, #666, #667, #668, #686, #702, #721, #729, #806.
- Left out: too small to say, a change to how something already described looks, or behind a flag that's off by default (the ChatGPT plan, #696) (#543, #547, #548, #549, #552, #553, #554, #556, #558, #559, #560, #561, #562, #563, #564, #565, #567, #568, #580, #586, #588, #590, #606, #607, #645, #653, #656, #657, #659, #661, #662, #663, #664, #669, #670, #671, #672, #673, #674, #675, #676, #677, #679, #680, #681, #682, #683, #684, #685, #692, #693, #694, #695, #696, #698, #700, #714, #718, #723, #724, #725, #726, #727, #740, #752, #779, #780, #793, #803, #804, #807, #808, #809, #810, #815); internal, tests, hardening of the run loop and unattended work, or fixes to what the pages already claim (#546, #569, #570, #571, #572, #573, #574, #575, #576, #577, #578, #579, #581, #582, #583, #584, #585, #587, #589, #591, #592, #593, #595, #596, #597, #598, #599, #600, #601, #602, #603, #604, #605, #608, #609, #610, #612, #613, #614, #615, #616, #617, #618, #619, #620, #621, #622, #623, #624, #625, #626, #627, #628, #629, #630, #631, #632, #633, #634, #635, #636, #637, #638, #639, #640, #641, #642, #643, #644, #646, #647, #648, #649, #650, #651, #654, #655, #658, #660, #687, #688, #689, #690, #691, #701, #703, #704, #705, #706, #707, #708, #709, #711, #712, #715, #716, #717, #720, #722, #728, #732, #733, #734, #735, #736, #737, #738, #739, #741, #742, #743, #744, #745, #746, #747, #748, #749, #750, #751, #753, #754, #756, #757, #758, #759, #760, #761, #762, #763, #768, #817, #819).
- Still to do: the crew's cards and the theme pack list on the Tour draw each crew member as an emoji, where the app now draws line marks for each theme pack (#564).

## 12/10/2026 — #557

- Covered through: `f96332c4d4d9029677e2e8ed607904523374cb6c` (unchanged: this one took in the browser's move only, and the rest merged since is still to be looked at)
- Took in: the browser as a view you call for, written with the last of that work and stacked on it: #550 (merged: a crew member's browsing is said in the conversation with a small live picture, Open the browser and Take over, and nothing opens by itself), #551 and #555 (covered from their branch before they merged: the browser on a stage over the right side of the page, opened from the header, `/browser` or View → Browser, and "Move to its own window").
  - Tour: the browser's card, which no longer says "beside the conversation" or "the Browser section"; the Bug reports card says "the browser".
  - Promo: the kit's lede says the browser is opened, not always there.
  - Reference: `docs/how-it-works.md` (the browser's opening paragraph and "The crew uses it too"), `docs/commands.md` (`/browser`, `/focus`).
- Left out: nothing looked at. Merged since `f96332c4` and waiting for the next update: #543, #546, #547, #548, #549, #552, #553, #554, #556.

## 12/10/2026 — #545

- Covered through: `f96332c4d4d9029677e2e8ed607904523374cb6c` (unchanged from #544: this one took in no pull requests)
- Not an update: the two pages were cut back to their jobs. The Tour is a walk through Outpost again, in the order how a run goes, the crew, the kit, Orbit, the films, the rules, costs, Outpost and Claude Code, the name, getting started, the FAQ, with each card a short paragraph and a few bullets. The Promo page lost the lists in its crew aside, its kit intro and its setup notes. The README and the remote access page lost their last lines about Windows.
- What the Tour no longer says is in `docs/how-it-works.md` and the pages beside it, which the Tour links to.

## 12/10/2026 — #544

- Covered through: `f96332c4d4d9029677e2e8ed607904523374cb6c` (the merge of #542)
- Took in:
  - Tour, a Connectors card beside Bug reports: remote MCP servers with a header or an OAuth sign-in, resources and prompts in the message box, held-back tools, confidential projects, sign-in never during a run (#421, #534, #535, #536, #541).
  - Tour, a Rules card under Memory: rules ahead of the notes, the night's engine that drafts, merges, rewords and retires them, each rule's health, the weekly report (#376, #378, #379, #380, #382, #383, #384, #385, #388, #391, #394, #396, #398, #399, #401, #403).
  - Tour, Memory card: tidies and rewrites as a diff (#501, #502), duplicates by meaning and updates that replace (#381, #389, #393), notes that read like instructions held (#400, #402, #413, #505), By member's rail and the Wiki tab (#404, #407, #408). The Archived fold (#386) was already there.
  - Tour, a Code & hooks card under Tickets: the code map, `symbols` and `find_references`, language servers and the Warden's errors (#426, #435, #438, #442, #445, #448, #451); a folder's hooks, a repository's own and Claude Code's once trusted (#424, #429, #434, #441, #444, #454). The Claude Code settings FAQ says so too.
  - Tour, mission control: `/btw` (#542), the next step as the reply (#504), the context and limits meter (#539), big files by path and long pastes as files (#540), a few words in the / menu (#377), whoever you name is sent (#499), the Files view (#494), the findings dock (#496, #497, #500, #503), background processes (#419, #431, #433, #437, #453, #491), Auto-rate (#506).
  - Tour, Projects card: draft pull requests and the default branch never pushed (#418), a switch per folder in the ticket wizard (#374). Router card: the Quartermaster routed for its own job (#498).
  - Tour, While you're away: a job in the same conversation each run (#537); runs a restart cut off are picked up (#538).
  - Tour, Outposts: the machine's tag (#522), `npm run stop` (#366), the desktop app's Find, right-click menu, crash recovery and Dock icon (#416, #417, #508), remote mode's menu item and restart (#516, #533), the chart keeping outposts running and the box's panel with `--kiosk` (#509, #519, #520, #523, #526). Orbit: a moon can be clicked (#410).
  - Tour, rules: Loosening stays here (#411); credentials out of memory writes (#397); a connector's sign-in in the secret store, and its changed tools waiting for Accept.
  - Tour, decorations: what each hangs under the top bar (#463), the Retro Arcade's falling blocks (#371), new scenes on a 5 to 10 minute clock (#464, #466, #468, #488, #490, #372), Piles along the bottom (#489), Whiteout's looks per decoration (#358–#363).
  - Tour and Promo: Windows is gone from the system lines and the app notes, which #460 had missed.
  - Promo: connectors in the kit's intro; rules, runs picked up after a restart, the code map and hooks, and a box at home, each as a line in an existing card.
- Left out: already on the pages (#387, #390, #422, #460, #462, #467, #510, #521, #531); too small to say, or a change to how something already described looks (#365, #367, #368, #373, #375, #420, #443, #461, #492, #495, #511, #512, #513, #514, #517, #518, #529, #532); internal, tests, or fixes to what the pages already claim (#357, #364, #369, #370, #392, #395, #405, #406, #409, #412, #414, #415, #423, #425, #427, #428, #430, #432, #436, #439, #440, #446, #447, #449, #450, #452, #455, #456, #457, #458, #459, #465, #493, #507, #515, #524, #525, #527, #528, #530).
- Also brought up to date: `docs/how-it-works.md` (the message box, runs picked up after a restart, side questions, background processes, rules, code and language servers, hooks, jobs in one conversation, MCP servers), `docs/configuration.md` (new `camp/` files and the code map's variables), `docs/commands.md` (`/btw`), `docs/safety.md` (MCP servers, hooks, background processes, memory writes, what only the outpost's own machine may loosen) and the README's pointer.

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
