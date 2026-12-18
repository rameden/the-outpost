// The two ticket trackers the page can read from. Their issues come back in the same shapes
// (TicketRef, TicketCard, TicketDetail), so what differs is only the name, where the camp is asked, and
// which setting holds its write-back; a ticket carries its tracker rather than guessing from its key.
export type Tracker = "jira" | "linear";
export const TRACKERS = {
  jira: { name: "Jira", api: "/api/jira", write: "jiraWrite", noun: "ticket" },
  linear: { name: "Linear", api: "/api/linear", write: "linearWrite", noun: "issue" },
} as const;
// A ticket in one of them: what opening one, from the palette or a conversation, names.
export type TicketAt = { key: string; tracker: Tracker };

// Where a tracker's own word for a ticket's state falls (the Dot before it on a TicketCard): finished, under way, or not
// started, which is also what a word it doesn't know reads as. A tracker card carries its group already; the brief's line has only the word.
export const ticketTone = (status: string): "todo" | "doing" | "done" =>
  /done|closed|resolved|released/i.test(status) ? "done" : /progress|review|doing|testing|\bqa\b|blocked/i.test(status) ? "doing" : "todo";
