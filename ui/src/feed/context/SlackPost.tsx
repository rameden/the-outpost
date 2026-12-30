// "Post to Slack" under a reply: given the reply's text, it opens the dialog that posts it to a
// Slack thread linked to the conversation (components/SlackPost.tsx). Null where there's no such
// thread, or no one conversation on show: the button isn't drawn.
import { createContext } from "react";

export const SlackPost = createContext<((text: string) => void) | null>(null);
