// Chapter 4: the three ways voice comes into an outpost. Dictation puts words in the message box,
// Velocity works the app, and read aloud is the outpost speaking. Each says where your voice (or
// the text) goes in one line; the providers' own terms are the reference's. Held to
// docs/how-it-works.md ("Dictation", "Read aloud") and src/services/run/velocity.service.ts.
// A live microphone can't be reached from the demo outpost the pictures are taken in, and it holds
// no ElevenLabs key, so the dictation and read-aloud pictures are their sections of Settings → Voice
// and Velocity's is its bar at rest.
import type { Chapter } from "../shape.ts";

export const talk: Chapter = {
  id: "talk",
  title: "Talk to it",
  lede: "You can type everything. You can also say it.",
  stops: [
    {
      title: "Dictation",
      picture: { shot: "dictation", alt: "Settings, Voice, in a demo outpost, at Dictation: the key to hold, four choices for who hears you (three speech services, each waiting for a key, and a model on this machine), a line on where your voice goes, and hold or tap." },
      what: "Hold [[Ctrl+Shift+Space]], or press the mic beside Send, and talk. Your words go in at the cursor and wait for your Enter: dictation never sends.",
      why: "A long ask is quicker said than typed.",
      bullets: [
        "Your voice goes to the speech service you choose, or to a model on this machine and nowhere else",
        "The outpost keeps no recording",
        "[[Esc]] while it listens throws the take away",
      ],
      more: { text: "Dictation, in full", to: "how-it-works.md#the-page" },
    },
    {
      title: "Velocity",
      picture: { shot: "velocity", alt: "Velocity's bar in a demo outpost, hanging open from its button in the top bar and at rest: a box to type an ask into, and a line that names the key to hold." },
      what: "Velocity is a voice mode for the app itself. Hold its key and say what you want: go to a page, send a message, steer or stop a run, answer a card.",
      why: "For when your hands are busy, or the thing you want is three clicks away.",
      bullets: [
        "Off until you switch it on, in Settings",
        "A send or an answer is read back for your yes first",
        "It hears you through the same speech service as dictation",
      ],
      more: { text: "Velocity, in full", to: "how-it-works.md#the-page" },
    },
    {
      title: "Read aloud",
      picture: { shot: "read-aloud", alt: "Settings, Voice, in a demo outpost, at read aloud: a line on what can be read to you, and the ElevenLabs card, not connected, with a box for a key and a line on what is sent." },
      what: "With an ElevenLabs key connected, the outpost reads to you: an answer, a job's report, an inbox item, or text you select, in the voice you choose.",
      why: "Hear a long report while you do something else.",
      bullets: [
        "One player in the top bar pauses, skips and changes speed",
        "The text goes to ElevenLabs to be read, under your own key",
        "Each piece is kept, so hearing it again costs nothing",
      ],
      more: { text: "Read aloud, in full", to: "how-it-works.md#the-page" },
    },
  ],
};
