// Dictation's on-machine model, as Settings → Voice works it: which model, fetching it (only when
// you ask), and removing it. The camp's side is src/services/integrations/listenmachine.service.ts;
// choosing the machine itself goes through dictation.service.ts's chooseProvider("machine"), as
// any provider does, and every answer is the ear's state as it is now.
import { api } from "./api.service.ts";
import type { ListenState } from "./dictation.service.ts";

export type MachineModelId = "moonshine-base" | "moonshine-tiny" | "parakeet" | (string & {});
// What the camp says of the model on this machine. state: unavailable (sherpa-onnx isn't here),
// missing (the chosen model isn't fetched), fetching, idle (fetched, not loaded), loading, ready, failed.
export type ListenMachine = {
  ready: boolean; reason?: string;
  state: "unavailable" | "missing" | "fetching" | "idle" | "loading" | "ready" | "failed";
  model: MachineModelId;
  models: { id: MachineModelId; name: string; about: string; bytes: number; fetched: boolean; words: boolean }[];
  fetch?: { model: MachineModelId; got: number; bytes: number; failed?: string };
  language: string; languages: string;
  where: string;
};

const state = (r: { listen?: ListenState }) => r.listen ?? api<ListenState>("/api/listen/state");
// Which model the machine uses. It isn't fetched by this.
export const chooseMachineModel = async (model: MachineModelId) => state(await api<{ listen?: ListenState }>("/api/listen/set", { model }));
// Start fetching a model. It comes in behind this: the state says how far it's got.
export const fetchMachineModel = async (model: MachineModelId) => state(await api<{ listen?: ListenState }>("/api/listen/fetch", { model }));
// Remove a model from this machine (a fetch partway through too).
export const removeMachineModel = async (model: MachineModelId) => state(await api<{ listen?: ListenState }>("/api/listen/remove", { model }));

// A size as Settings shows it: 287 MB, 1.2 GB.
export const sizeText = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
