---
name: commit-message
description: "Use whenever you make, write or suggest a git commit: \"commit and push\", a signed commit, amending one, or a message for the user to paste. Sets how the message is shaped."
triggers: commit, amend
---

# Writing commit messages

1. Run `git diff --staged` to see what is staged. If nothing is staged, run `git diff` and tell the user nothing is staged yet.
2. Write the message in Conventional Commits form: `type(scope): summary`
   - type is one of: feat, fix, refactor, docs, test, chore
   - summary is imperative ("add", not "added"), under 60 characters, no trailing period
3. If the change needs explaining, add a blank line and a short body saying *why*, not *what*.
4. If the change does something a person can see or use, end the body with a `Testing:` section: numbered steps someone could follow in the running app to check it works. Skip it for changes nobody can try by hand (pure refactors, test-only, docs, tooling).
5. Show the message to the user. Only run `git commit` if they explicitly asked you to commit.

## Testing steps

Write them for a person clicking through the app, not for a developer reading the code.

- Go in order: where to go and what should be there, what to do, what should happen, then what that changed elsewhere.
- Name things the way they appear on screen: the button's label, the panel's title, the message that shows up. Never file names, component names, functions or selectors.
- Each step says what to do *and* what you should see, so a wrong result is obvious.
- Cover the main path first, then the edges worth a look: cancelling, empty or bad input, an error, a reload, a second click.
- Usually 3 to 8 steps. One check per step.

For a change that adds an Archive button to a ticket:

```
Testing:
1. Open any ticket. An "Archive" button sits beside "Close" in the ticket's top bar.
2. Hover it. The tooltip reads "Archive this ticket".
3. Click it. The ticket closes and a "Ticket archived" note appears with an Undo link.
4. The ticket no longer shows in the Tickets list; switch the filter to Archived and it's there.
5. Click Undo on the note. The ticket is back in the main list, unchanged.
6. Reload the page. The ticket's archived or not-archived state is kept.
```

Not like this: "Verify `ArchiveButton` renders in `TicketHeader.tsx` and calls `archiveTicket()`."

