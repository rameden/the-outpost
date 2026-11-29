import { createContext } from "react";

// Whether the conversation could have a pull request to post on (worksInRepo in reducer.ts: it
// works in a linked git repository, or read a pull request). Only then is "Post on the pull
// request…" offered: a conversation that built something in a plain folder has none. Feed provides it.
export const WorksInRepo = createContext(false);
