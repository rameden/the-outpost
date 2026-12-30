// What a live model wrote for the ear, stop by stop, for the two walkthroughs in live.fixtures.ts (#952
// and #999): each stop's `script`, as it was kept. Written by a script from the full walkthroughs, and
// not edited by hand.

export const SCRIPTS_952: readonly string[] = [
  "This is where the server decides what the page sees. The function badgesShown builds a small summary for each crew member and fullState adds it to the camp's state. The function memberBadges gives one member's page every step with its date. With badges off, badgesShown returns nobody, and memberBadges returns nothing.",
  "New badges are said once. The function announce emits one notice per badge, at its highest new step, in the conversation of the run that earned it. Under quiet or off it says nothing and marks everything seen. The function sawBadges clears the new flag and tells the page to look again.",
  "Where badges show is one setting. The function setCrewBadgesShown stores quiet or off, and removes the key for on. The function crewBadgesShown reads it back and defaults to on. Two new routes set it and mark a member's badges seen, and Appearance has a row of three buttons.",
  "Here the crew bar learns about badges. The function cardBadges gives a card its count, the newest drawing and a hover label. The function badgesLine adds one line to the slim strip's hover. The Crew component also sets a dot on a ring while a badge is new, and Orbit's Panel gets a Badges row under Level.",
  "On a member's page, the function shelf lays out earned badges first and the rest after. The function shelfItems turns that into items to draw, with a date and progress. About shows the shelf. AgentDrawer adds the streak beside the level and posts that the badges were seen once About is open.",
  "The first load went over budget, so some code moved. How each badge is earned is now in BADGE_HOW, beside the shelf, instead of on each badge. The badge count test reads from BADGE_HOW. The budget for index.html scripts goes from 332,000 to 334,000 bytes."
];

export const SCRIPTS_999: readonly string[] = [
  "The catapult, the ghost train, the champagne table and the dance floor used to follow the heap's surface. So whatever landed on it lifted them. Now CatapultScene, GhostTrainScene, TowerScene and DanceOff each work out their base from depthAt, minus the level it was levelled to. DanceOff keeps that level in its show.",
  "In the sparklers, each dot is now dropped once FADE has passed, so they stop piling up. Sparklers gets a feet value. The dwarf, its hand and its bubble use feet, so they rise with new confetti. The writing stays where it was.",
  "Seven activities now end at once when their place is gone. CATAPULT, GHOST_TRAIN, CONFETTI_ANGELS, BALL_DROP, POPPERS, SPARKLERS and CHAMPAGNE_TOWER keep doing in a ref. An effect reports done if there's no place. The view renders nothing.",
  "Feasting, Play and Toast now read useSceneBeat instead of keeping their own timers. If a beat is missed, the loop does it on the next one. In Feasting, crumbs draws this beat's crumbs and the last beat's. Each crumb lasts CRUMB_MS, so it's there when it lands.",
  "Speech bubbles now glide along with the dwarf. The same transition that eases a guest's position also covers the scene-say bubble in the feast and the finale. Two tests read the stylesheets to check the rule is there.",
  "Dwarfs no longer pile up. In the finale, planOf keeps every spot APART from the last and clear of the Composer. The ghost train gets a fixed queue and WATCH a body's width apart. And spots in the toast takes one window from each end tower.",
  "The catapult arm now carries its parts. Pivot turns its children with the arm. The weight and the loaded pumpkin hang from it and stay upright. The scene draws in STEP_MS steps, and the pumpkin leaves the sling where it was last drawn. In keys, each dwarf's walk is timed by distance.",
  "The champagne tower's lines are retimed, so each is up long enough to read. lines is now exported. A new saidAt gives the last line begun, until the next or 1.7 seconds. TowerScene calls saidAt. A test checks the gaps between lines.",
  "A lot of per-render work moved out. Sprite rows such as BASE_ROWS, BASKETS and TUNNEL_ROWS are built once as constants. The ball drop caches its written sign, and POLE_DOWN replaces a slice done on every render. The stage's BULBS is hoisted too."
];
