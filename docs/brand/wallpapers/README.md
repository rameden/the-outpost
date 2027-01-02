# Phone wallpapers

Four wallpapers drawn from the app's own pictures on the HD orbit view's night sky, at a Pixel Pro screen's size
(1280×2856) and three times that (3840×8568, the `-3x` files). Each comes in two cuts, laid out around the phone's own things
so nothing small and bright sits under them:

- `-lock` — the focus is the band above the big clock; the crew sit beside it and down the free sides below.
- `-home` — the focus is the empty icon cell in the middle of row 2 (leave it empty); the crew sit in the gaps between icons.

The scenes:

- `mae-system` — the camp at rest: the logo as the sun, the crew on their contour-line orbits (MaeSystem).
- `mae-memory` — the memory map: each place a cluster of stars on an open contour line, joined by nerve fibres (constellation/).
- `mae-crew` — the crew as a trail of badges, each ringed with its own contour lines.
- `mae-trail` — a topographic map with a dashed route up past the crew to the logo on the summit.

And four for The Outpost itself rather than one camp (`outpost-*`, at 1280×2856, which is a Pixel 11 Pro's screen exactly):

- `outpost-chart` — the star chart: a sun that is nobody's, each outpost a planet on its own line, the running ones glowing.
- `outpost-rings` — the logo with its rings carried on outwards, an outpost's dot in the gap of each. Flat navy, no sky.
- `outpost-beacon` — a lookout on a ridge at night, lit, the logo as the moon and other outposts' lights on the far ranges.
- `outpost-paper` — the one light wallpaper: a paper map, a dashed route, an outpost drawn as a little logo at each stop.
- `outpost-paper-dark` — the same map in the app's dark theme: dark ground, cream lines, an amber summit and route.
- `outpost-neo-weave` — the desktop's Neo Weave for the phone: cream triple-line arcs weaving across flat navy, the logo in a
  round navy clearing at the screen's focus, and the crew's dots on the lines only where the phone shows nothing of its own.

`wallpapers.html` draws them all: `?scene=system|memory|crew|trail|chart|rings|beacon|paper|paper-dark|neo-weave`, `&screen=lock|home`, `&k=3` for three times the size,
and `&ui=1` to show the phone's clock, icons, widgets and bars in red, to check nothing lands under them. Those zones are in
`SCREENS` at the top of the scene code; change them if the home screen layout changes. To render one:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=3 --window-size=1280,2856 --virtual-time-budget=120000 \
  --screenshot="$PWD/mae-memory-home-3x.png" "file://$PWD/wallpapers.html?scene=memory&screen=home&k=3"
```

Keep `--force-device-scale-factor` the same as `k`.

The `-3x` files are not kept in the repo (26 MB each): render them with the command above when you need one.

# Desktop wallpapers

Twelve 16:9 wallpapers for The Outpost at 8K (7680×4320), in `desktop/8k/` as `outpost-<scene>-8k.png`:

- `classic-paper-dark` — the paper map in the app's dark theme: contour lines, a dashed route, an outpost at each stop.
- `neo-split` — half paper, half navy, the logo's rings carried out to the edges with crew dots on the thin ones.
- `neo-blocks` — flat geometric tiles in the app's colours, in three 6×6 groups that repeat; the shapes on a group's edge finish in the group beside it. The logo sits in one block.
- `neo-blocks-night` — Neo Blocks on dark navy, with purple, teal, amber and rust; its own three groups, the logo in a cream block.
- `neo-blocks-ember` — Neo Blocks in warm colours only (cream, sand, amber, rust, ink, navy); its own three groups.
- `neo-sunrise` — thin bands from blue through amber to cream rising over a horizon, mirrored as lines below it.
- `cyber-hud` — the logo as a glitched reticle, a trace out to each crew member, circuitry behind.
- `neo-weave` — cream triple-line arcs weaving across navy, crew dots on the lines. The logo sits in a round navy clearing.
- `neo-radar` — the dark theme with rings of rounded dashes in cream, amber and crew colours round the logo.
- `cyber-topo` — the contour map as a neon survey grid with a ping for each crew member.
- `wild-agate` — warped bands in loud colours rippling out from the logo.
- `wild-flow` — thousands of fine strokes following a flow field round the logo.

`desktop.html` draws them with the scenes in `scenes.js`, and eight more that were not taken to 8K (all twelve of the first round are on
`desktop/sheet.png`; `desktop/thumbs/` keeps the thumbnails of the five chosen from it):
`?scene=<name>` for one, `?scene=sheet` for all of them numbered. `&k=6` is the output size (1280×720 times `k`).
`&d=2` draws the art in a space twice as wide without enlarging it, so an 8K screen gets finer art and more of the
pattern; the twelve above follow it, the other eight are drawn for `d=1` only. To render one:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=6 --window-size=1280,720 --virtual-time-budget=180000 \
  --screenshot="$PWD/desktop/8k/outpost-neo-split-8k.png" "file://$PWD/desktop.html?scene=neo-split&k=6&d=2"
```

The same twelve for an ultrawide screen are in `desktop/3440x1440/` as `outpost-<scene>-3440x1440.png`. They are drawn for
that shape, not cropped: `&w=3440&h=1440` in place of `k` keeps the art the size `d` gives it against the screen's height
and lets the scene fill the extra width. The window is the screen's size and the scale factor is 1:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=3440,1440 --virtual-time-budget=180000 \
  --screenshot="$PWD/desktop/3440x1440/outpost-neo-split-3440x1440.png" "file://$PWD/desktop.html?scene=neo-split&w=3440&h=1440&d=2"
```

The same twelve for the 5" 800×480 touch screen the panel can fill on the box that runs Outpost (`desktop/panel/`,
`--kiosk`), where they turn behind a big clock, are in `desktop/800x480/` as `outpost-<scene>-800x480.png`. They're drawn
at `d=1`, not 2, so the art and the logo are big enough to read on a screen that small:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=800,480 --virtual-time-budget=180000 \
  --screenshot="$PWD/desktop/800x480/outpost-neo-split-800x480.png" "file://$PWD/desktop.html?scene=neo-split&w=800&h=480&d=1"
```

## Moving

The twelve move. On the panel's kiosk screen each is played live over its still once the still has faded in
(`desktop/panel/preload.ts`, which bundles `scenes.js`); a folder of your own pictures (`--wallpapers=<dir>`) stands still.
What each does is in a comment above its scene: the paper map's route is walked, Neo Split's crew swing on their rings,
a Neo Blocks tile makes a quarter turn every few seconds, the sunrise's bands widen, the HUD's rings turn and its traces
carry a light, the weave's dots ride its lines, the radar's rings turn, the survey grid is swept and pinged, the agate
ripples and the flow runs.

A scene draws a whole frame for a time `TM` in seconds, and at 0 it is the still exactly, so the files above are still
made the same way. What doesn't move is drawn once and kept (`still`), and what's worked out once is kept too (`memo`).
`moving.html` plays all twelve side by side at the kiosk screen's shape; click one to fill the window with it. Open it
as it is, it takes nothing in its address:

```bash
open moving.html
```

`desktop.html` takes `&play=1` to play one scene, `&t=<seconds>` to draw it as it stands at a time, and `&bench=1` to say
what a frame costs to draw. `open` drops what follows the `?` of a file's address, so hand these to Chrome itself:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "file://$PWD/desktop.html?scene=neo-radar&w=800&h=480&play=1"
```

A still in `desktop/800x480/` has to be the one its scene draws now, or the picture jumps when it starts to move: render
it again after changing a scene. `desktop/panel/kiosk.test.ts` checks that every still there has a scene that moves.
