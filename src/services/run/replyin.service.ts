// The reply a tool call came in, while it is still arriving.
//
// The camp's own loop runs a reply's tool calls once the whole reply is in. Claude Code starts a
// call that may run beside others as soon as its own part of the reply has arrived (2.1.345 does;
// 2.1.296 didn't), while the model is still writing the rest. A runtime like that runs each call's
// handler inReply, and a handler that has to know everything the reply asks for (quests sent
// together: questtrees.service.ts, settle) waits for replyIn first. Elsewhere it returns at once.

import { AsyncLocalStorage } from "node:async_hooks";

const replying = new AsyncLocalStorage<() => Promise<void>>();
// rest: resolves when the reply is complete (or the run is stopped).
export const inReply = <R>(rest: () => Promise<void>, fn: () => R): R => replying.run(rest, fn);
export const replyIn = async (): Promise<void> => { await replying.getStore()?.(); };
