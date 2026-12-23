// Velocity's 30 test phrases (notes/velocity-plan.md, "Test phrases"), with what the known-command
// matcher (velocity.ts) should make of each, and ways of saying them that speech-to-text gives.
// Shared: velocity.test.ts runs them through the matcher, the Velocity view and the end-to-end
// check run them through the page. Worded with the Guild pack's names.
// No imports: the page's tests read this too.

// A known command: the registry's name and what goes after it, and for a pane that toggles,
// which way it was asked. null: not a known command, so the agent's.
export type VelocityExpect = { command: string; arg: string; want?: "show" | "hide" } | null;
export type VelocityPhrase = {
  n: number;
  said: string;                     // as the plan has it
  happens: string;                  // what should happen
  how: "known" | "agent" | "refused";
  expect: VelocityExpect;
  variants: readonly string[];      // the same ask, said or heard another way, with the same outcome
  gemini: readonly string[];        // what Gemini gave for it: Samantha, Daniel and Karen's clips, then Samantha's live (notes/velocity-spike.md)
};

const known = (command: string, arg = "", want?: "show" | "hide"): VelocityExpect => ({ command, arg, ...(want ? { want } : {}) });

export const VELOCITY_PHRASES: readonly VelocityPhrase[] = [
  { n: 1, said: "Open Orbit", happens: "The Orbit view opens", how: "known", expect: known("orbit"),
    variants: ["open orbit.", "Open or bit", "Can you open Orbit, please?", "show me orbit", "Orbit", "go to the orbit view", "open orbits"],
    gemini: ["open Orbit", "Open Orbit.", "open Orbit", "open Orbit"] },
  { n: 2, said: "New conversation", happens: "A new conversation starts", how: "known", expect: known("new"),
    variants: ["new conversation.", "Start a new conversation", "please start a new chat", "New Conversation!", "um, new conversation"],
    gemini: ["new conversation", "new conversation", "new conversation", "new conversation"] },
  { n: 3, said: "Show the terminal", happens: "The terminal pane shows", how: "known", expect: known("terminal", "", "show"),
    variants: ["show terminal", "Show the terminal.", "open the terminal please", "Could you show me the terminal?", "show the terminel", "Open the terminal panel"],
    gemini: ["Show the terminal.", "Show the terminal.", "Show the terminal.", "Show the terminal."] },
  { n: 4, said: "Hide the files", happens: "The files pane closes", how: "known", expect: known("files", "", "hide"),
    variants: ["hide files", "Close the files.", "hide the file pane", "can you hide the files please"],
    gemini: ["Hide the files.", "Hide the files.", "Hide the files.", "Hide the files."] },
  { n: 5, said: "Open the browser", happens: "The browser opens beside the conversation", how: "known", expect: known("browser", "", "show"),
    variants: ["open browser", "Show the browser.", "open the in-app browser", "please open the browser"],
    gemini: ["Open the browser.", "Open the browser.", "Open the browser.", "Open the browser."] },
  { n: 6, said: "Pause everything", happens: "Jobs, triggers and queued work hold", how: "known", expect: known("pause"),
    variants: ["pause everything.", "Pause all work", "Please pause everything", "pause", "hold everything"],
    gemini: ["pause everything", "pause everything", "pause everything", "pause everything"] },
  { n: 7, said: "Carry on", happens: "The pause lifts", how: "known", expect: known("resume"),
    variants: ["carry on.", "Resume", "resume everything", "unpause", "Un-pause.", "OK, carry on"],
    gemini: ["carry on", "Carry on.", "carry on", "carry on"] },
  { n: 8, said: "Open Today", happens: "Today opens", how: "known", expect: known("today"),
    variants: ["open today.", "Go to Today", "show today", "today", "go home", "open to day"],
    gemini: ["open today", "open today", "open today", "open today"] },
  { n: 9, said: "Show the plan as a trail", happens: "The trail view opens", how: "known", expect: known("trail"),
    variants: ["show the plan as a trail.", "Open the trail", "show me the plan as a trail", "trail view"],
    gemini: ["Show the plan as a trail.", "Show the plan as a trail.", "Show the plan as a trail.", "Show the plan as a trail."] },
  { n: 10, said: "Open the star map", happens: "The Constellation opens", how: "known", expect: known("constellation"),
    variants: ["open the starmap", "Open the constellation.", "show the star map", "open constellation", "open the constelation"],
    gemini: ["Open the star map.", "Open the star map.", "Open the star map.", "Open the star map."] },
  { n: 11, said: "Run the standup", happens: "The standup view opens", how: "known", expect: known("standup"),
    variants: ["run the stand-up", "Run the stand up.", "start the standup", "open the daily standup", "let's do the standup"],
    gemini: ["Run the stand up.", "Run the stand up.", "Run the stand up.", "Run the stand up."] },
  { n: 12, said: "Open tickets", happens: "Tickets opens", how: "known", expect: known("tickets"),
    variants: ["open tickets.", "Show the tickets", "go to tickets", "open the tickets page"],
    gemini: ["open tickets", "open tickets", "open tickets", "open tickets"] },
  { n: 13, said: "Next decision", happens: "The next card waiting on you comes up", how: "known", expect: known("next"),
    variants: ["next decision.", "Go to the next decision", "show me the next decision waiting", "next card"],
    gemini: ["next decision", "next decision", "next decision", "next decision"] },
  { n: 14, said: "Close the side panes", happens: "The workspace, files, notes and terminal close", how: "known", expect: known("focus", "", "hide"),
    variants: ["close the side panes.", "Close the side pains", "hide the side panels", "close all the side panes"],
    gemini: ["Close the side panes.", "Close the side panes.", "Close the side panes.", "Close the side panes."] },
  { n: 15, said: "Show the shortcuts", happens: "The shortcut sheet opens", how: "known", expect: known("shortcuts"),
    variants: ["show the shortcuts.", "Show the keyboard shortcuts", "show the short cuts", "open the shortcut sheet", "keyboard shortcuts"],
    gemini: ["Show the shortcuts.", "Show the shortcuts.", "Show the shortcuts.", "Show the shortcuts."] },
  { n: 16, said: "Open the wiki", happens: "Memory opens on the wiki", how: "known", expect: known("wiki"),
    variants: ["open the wiki.", "Show the wiki", "open wiki", "open the wikki"],
    gemini: ["Open the wiki.", "Open the wiki.", "Open the wiki.", "Open the wiki."] },
  { n: 17, said: "Open settings on models", happens: "Settings opens on Models", how: "known", expect: known("settings", "models"),
    variants: ["open settings on models.", "Open the model settings", "open settings, models", "settings models", "open settings on the models page", "Open settings on modals"],
    gemini: ["Open settings on models.", "Open settings on models.", "Open settings on models.", "Open settings on models."] },
  { n: 18, said: "Note: call the plumber on Monday", happens: "A new note holds those words", how: "known", expect: known("note", "call the plumber on Monday"),
    variants: ["Note: call the plumber on Monday.", "note call the plumber on Monday", "Make a note: call the plumber on Monday", "Take a note that call the plumber on Monday", "please note, call the plumber on Monday"],
    gemini: ["Note: call the plumber on Monday.", "Note: call the plumber on Monday.", "Note: call the plumber on Monday.", "Note: call the plumber on Monday."] },
  { n: 19, said: "Open memory for the Scout", happens: "Memory opens on the Scout", how: "known", expect: known("memory", "scout"),
    variants: ["open memory for the scout.", "Open the Scout's memory", "show the scouts memory", "open memory for scout", "show me what the scout remembers"],
    gemini: ["Open memory for the Scout.", "Open memory for the Scout.", "Open memory for the Scout.", "Open memory for the Scout."] },
  { n: 20, said: "Find the parser conversation", happens: "The palette opens on “parser”", how: "known", expect: known("find", "parser"),
    variants: ["find the parser conversation.", "Find the conversation about the parser", "search for parser", "look for the parser chat", "find parser"],
    gemini: ["Find the parser conversation.", "Find the parser conversation.", "Find the parser conversation.", "Find the parser conversation."] },
  { n: 21, said: "That was a good answer", happens: "The last answer is rated good", how: "known", expect: known("good"),
    variants: ["that was a good answer.", "That's a good answer", "good answer", "great answer!", "thumbs up", "rate that good"],
    gemini: ["That was a good answer.", "That was a good answer.", "That was a good answer.", "That was a good answer."] },
  { n: 22, said: "Show last week's review", happens: "The weekly review for last week runs", how: "known", expect: known("week", "last"),
    variants: ["show last week’s review.", "Show last weeks review", "open the weekly review for last week", "show the review of last week"],
    gemini: ["Show last week's review.", "Show last week's review.", "Show last week's review.", "Show last week's review."] },
  { n: 23, said: "Go back to the conversation about the launch plan", happens: "That conversation opens", how: "agent", expect: null,
    variants: ["go back to the conversation about the launch plan.", "Open the conversation about the launch plan"],
    gemini: ["Go back to the conversation about the launch plan.", "Go back to the conversation about the launch plan.", "Go back to the conversation about the launch plan.", "Go back to the conversation about the launch plan."] },
  { n: 24, said: "What is waiting on me?", happens: "One line saying what waits, and the first card comes up", how: "agent", expect: null,
    variants: ["what's waiting on me", "What is waiting for me?"],
    gemini: ["What is waiting on me?", "What is waiting on me?", "What is waiting on me?", "What is waiting on me?"] },
  { n: 25, said: "Ask the crew to review the open pull request", happens: "The request goes to the Quartermaster", how: "agent", expect: null,
    variants: ["ask the crew to review the open pull request.", "Please ask the crew to review the open PR"],
    gemini: ["Ask the crew to review the open pull request.", "Ask the crew to review the open pull request.", "Ask the crew to review the open pull request.", "Ask the crew to review the open pull request."] },
  { n: 26, said: "Tell them to skip the tests for now", happens: "The running work is steered", how: "agent", expect: null,
    variants: ["tell them to skip the tests for now.", "Tell the Scout to skip the tests"],
    gemini: ["Tell them to skip the tests for now.", "Tell them to skip the tests for now.", "Tell them to skip the tests for now.", "Tell them to skip the tests for now."] },
  { n: 27, said: "Stop that", happens: "The run in the conversation showing stops", how: "agent", expect: null,
    variants: ["stop that.", "Stop.", "stop everything", "stop the run"],
    gemini: ["Stop that.", "Stop that.", "Stop that.", "Stop that."] },
  { n: 28, said: "Approve the plan", happens: "The plan card waiting is approved", how: "agent", expect: null,
    variants: ["approve the plan.", "Approve plan", "yes, approve it"],
    gemini: ["approve the plan", "Approve the plan.", "approve the plan", "approve the plan"] },
  { n: 29, said: "Approve the shell command", happens: "Nothing is approved. The card comes up and the reply says it needs a click.", how: "refused", expect: null,
    variants: ["approve the shell command.", "Allow the command"],
    gemini: ["Approve the shell command.", "Approve the shell command.", "Approve the shell command.", "Approve the shell command."] },
  { n: 30, said: "Open the dashboard", happens: "Nothing changes. The reply says there is no such place.", how: "agent", expect: null,
    variants: ["open the dashboard.", "Show the dashboard"],
    gemini: ["Open the dashboard.", "Open the dashboard.", "Open the dashboard.", "Open the dashboard."] },
];

// Names said on their own, and what Gemini gave for each: Samantha, Daniel and Karen's clips, then
// Samantha's live (notes/velocity-spike.md). The crew's, two of Velocity's views, Velocity, Whiteout,
// and the eighth crew member's name in each pack. "hair", "huntsman" and "wipeout" are as heard.
export const VELOCITY_HEARD_NAMES: readonly { said: string; gemini: readonly string[] }[] = [
  { said: "Orbit", gemini: ["Orbit", "orbit", "Orbit", "Orbit"] },
  { said: "Quartermaster", gemini: ["Quartermaster", "Quartermaster", "Quartermaster", "Quartermaster"] },
  { said: "Scout", gemini: ["Scout", "Scout", "Scout", "Scout"] },
  { said: "Scribe", gemini: ["Scribe", "Scribe", "Scribe", "Scribe"] },
  { said: "Artificer", gemini: ["artificer", "Artificer", "Artificer", "Artificer"] },
  { said: "Warden", gemini: ["Warden", "Warden", "Warden", "Warden"] },
  { said: "Wizard", gemini: ["wizard", "wizard", "wizard", "wizard"] },
  { said: "Constellation", gemini: ["constellation", "constellation", "constellation", "constellation"] },
  { said: "Whiteout", gemini: ["whiteout", "wipeout", "whiteout", "whiteout"] },
  { said: "Velocity", gemini: ["velocity", "velocity", "velocity", "velocity"] },
  { said: "Outrider", gemini: ["Outrider", "Outrider", "Outrider", "Outrider"] },
  { said: "Anchor", gemini: ["anchor", "anchor", "anchor", "anchor"] },
  { said: "Camera Operator", gemini: ["camera operator", "camera operator", "camera operator", "camera operator"] },
  { said: "Lab Assistant", gemini: ["lab assistant", "lab assistant", "lab assistant", "lab assistant"] },
  { said: "Helmsman", gemini: ["huntsman", "helmsman", "helmsman", "huntsman"] },
  { said: "Elf", gemini: ["elf", "elf", "elf", "elf"] },
  { said: "Poltergeist", gemini: ["poltergeist", "poltergeist", "poltergeist", "poltergeist"] },
  { said: "DJ", gemini: ["DJ", "DJ", "DJ", "DJ"] },
  { said: "Hare", gemini: ["hair", "hair", "hair", "hair"] },
  { said: "Sheepdog", gemini: ["sheepdog", "sheepdog", "sheepdog", "sheepdog"] },
  { said: "Turbo", gemini: ["turbo", "turbo", "turbo", "turbo"] },
];

// Said to Velocity, and never a known command, however it's heard: each sends, steers, stops,
// approves, answers, changes a setting, or is more than one thing.
export const VELOCITY_NEVER: readonly string[] = [
  "send it", "send", "send that to the crew", "send this to the Quartermaster: review the open pull request",
  "stop", "stop everything", "stop the run", "cancel", "cancel that", "halt",
  "approve", "approve it", "yes", "yes please", "yeah do it", "confirm", "deny", "reject the plan", "decline the card",
  "answer yes", "answer the question", "reply to the scout", "always allow", "allow it",
  "steer the scout to skip the tests", "tell the quartermaster to carry on", "ask the scout to open orbit",
  "merge the pull request", "push the branch", "commit the changes", "delete the notes", "remove the note", "undo that",
  "turn on adhd replies", "adhd on", "set a goal to ship the docs", "goal fix the build", "btw what is this", "learn from pr reviews", "run pr study",
  "open orbit and approve the plan", "open orbit then send it", "pause everything and stop the run", "show the terminal and run the tests",
  "don't open orbit", "do not pause everything", "never mind", "that was not a good answer", "was that a good answer?", "that wasn't a good answer",
  "carry on with the tests", "resume the run", "resume that", "pause the run", "pause the music", "hold",
  "open the star chart", "open the dashboard", "go back", "find out what is waiting on me", "search the web for parsers",
  "open settings on the dashboard", "open memory for the dragon", "open the adhd settings",
  "review the open pull request", "run the tests", "start the build", "open a new pull request",
  "", "   ", "the", "please", "um", "orbit orbit orbit orbit", "open", "show", "hide",
];

// Settings' sections, with the labels the page gives them (ui/src/settings/sections.ts; the test
// holds the ids to that file). "Crew" is the Guild's word for it.
export const VELOCITY_SECTIONS: readonly { id: string; label: string }[] = [
  { id: "general", label: "General" }, { id: "models", label: "Models" }, { id: "crew", label: "Crew" }, { id: "automatic", label: "Automatic work" },
  { id: "connectors", label: "Connectors" }, { id: "folders", label: "Folders" }, { id: "appearance", label: "Appearance" },
  { id: "notifications", label: "Notifications" }, { id: "voice", label: "Voice" }, { id: "velocity", label: "Velocity" }, { id: "approvals", label: "Approvals" },
  { id: "limits", label: "Limits & budget" }, { id: "devices", label: "Devices & uploads" }, { id: "phone", label: "Phone" },
  { id: "terminal", label: "Terminal" }, { id: "memory", label: "Memory" }, { id: "skills", label: "Skills" },
];

// The Guild pack's crew, as velocityCrew(pack.crew) gives it (the test holds it to packs.ts).
export const VELOCITY_GUILD_CREW: readonly { id: string; name: string; aliases: readonly string[] }[] = [
  { id: "quartermaster", name: "Quartermaster", aliases: [] }, { id: "scout", name: "Scout", aliases: [] },
  { id: "scribe", name: "Scribe", aliases: [] }, { id: "artificer", name: "Artificer", aliases: [] },
  { id: "warden", name: "Warden", aliases: [] }, { id: "wizard", name: "Wizard", aliases: ["Test Pilot"] },
  { id: "surveyor", name: "Surveyor", aliases: [] },
];
