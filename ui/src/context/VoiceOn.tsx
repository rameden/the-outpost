import { createContext } from "react";

// Whether a voice is connected (Settings, Voice). Without one there's nothing to read with, so the
// Read aloud buttons stay away. (On by default, for a piece shown on its own.)
export const VoiceOn = createContext(true);
