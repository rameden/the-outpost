import { createContext } from "react";

// The run whose Stop is in the message box (the conversation's working run): its card doesn't show one too.
export const StopInBox = createContext<string | undefined>(undefined);
