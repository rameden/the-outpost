import { useSyncExternalStore } from "react";
import { onReading, reading } from "../services/readaloud.service.ts";

// What is being read aloud just now, kept current (services/readaloud.service.ts).
export const useReading = () => useSyncExternalStore(onReading, reading);
