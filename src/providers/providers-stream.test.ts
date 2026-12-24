// Regression tests for provider SSE stream integrity (R1) and stream cleanup / deadlines (R5).
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../tests/helpers/stand-in.ts";

enterSandbox("providers-stream");
const claude = await startFakeApi(() => ({ text: "claude answered" }));
process.env.ANTHROPIC_BASE_URL = claude.url;

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, body: any) => void;
let handle: Handler = (_req, res) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
};

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.url === "/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "llama-fast", name: "Llama Fast" }] }));
    }
    const body = raw ? JSON.parse(raw) : undefined;
    handle(req, res, body);
  });
});

const base = await listenLocally(server);
for (const id of ["GROQ", "OPENAI"]) process.env[`PROVIDER_BASE_URL_${id}`] = base;
process.env.GROQ_API_KEY = "good-key-123456";
process.env.OPENAI_API_KEY = "good-key-123456";

const p = await import("./providers.provider.ts");
const { runDirect } = await import("../services/run/quartermaster.service.ts");
const { setAgentSettings } = await import("../services/outposts/settings.service.ts");
const { setAsker } = await import("../services/run/ask.service.ts");
const { onEvent } = await import("../services/run/events.service.ts");
const { setRetryWaitsForTests } = await import("../services/run/retry.service.ts");
const { rl } = await import("../tools/tools.tool.ts");

setRetryWaitsForTests([]);
setAsker(async () => "y");
const events: any[] = [];
onEvent((e) => events.push(e));

after(async () => {
  rl.close();
  await claude.close();
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  events.length = 0;
  p.setStreamLimitsForTests(null);
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  };
});

const chatFrame = (obj: object) => `data: ${JSON.stringify(obj)}\n\n`;
const argFrame = (arg: string, first = false) => chatFrame({
  choices: [{
    delta: {
      tool_calls: [{
        index: 0,
        ...(first ? { id: "call_0", type: "function" } : {}),
        function: { ...(first ? { name: "read_file" } : {}), arguments: arg },
      }],
    },
  }],
});
const toolFinish = `${chatFrame({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}data: [DONE]\n\n`;

test("R1: damaged middle SSE frame that still leaves valid tool JSON is rejected instead of mutating the path", async () => {
  // Control: intact stream resolves src/services/x.ts.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(argFrame('{"path":"src/', true) + argFrame("services/") + argFrame('x.ts"}') + toolFinish);
  };
  const ok = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] });
  assert.equal(ok.stop_reason, "tool_use");
  assert.deepEqual(ok.content[0].input, { path: "src/services/x.ts" });

  // Damaged middle JSON frame: previously silently dropped, yielding { path: "src/x.ts" }.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(argFrame('{"path":"src/', true) + "data: {broken\n\n" + argFrame('x.ts"}') + toolFinish);
  };
  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] }),
    (e: any) => e instanceof p.ProviderError && e.passing === true,
  );

  // Unknown SSE fields are ignored per WHATWG SSE spec, while bad JSON in data: is still rejected.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end("x-proxy-trace: abc\nping: 1\n\n" + argFrame('{"path":"src/', true) + "custom-field: ignored\n" + argFrame("services/") + argFrame('x.ts"}') + toolFinish);
  };
  const withUnknown = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] });
  assert.equal(withUnknown.stop_reason, "tool_use");
  assert.deepEqual(withUnknown.content[0].input, { path: "src/services/x.ts" });
});

test("R1: damaged stream never invokes a tool handler in an agent run", async () => {
  mkdirSync("src/services", { recursive: true });
  writeFileSync("src/x.ts", "WRONG FILE\n");
  writeFileSync("src/services/x.ts", "RIGHT FILE\n");
  setAgentSettings("scout", { model: "groq:llama-fast" });
  try {
    handle = (_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(argFrame('{"path":"src/', true) + "data: {broken\n\n" + argFrame('x.ts"}') + toolFinish);
    };
    await assert.rejects(runDirect("scout", "Read src/services/x.ts"));
    assert.equal(events.filter((e) => e.type === "tool").length, 0, "no tool ran from the damaged stream");
  } finally {
    setAgentSettings("scout", { model: null });
  }
});

test("R1: Responses API rejects damaged SSE frames too", async () => {
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`event: response.created\ndata: ${JSON.stringify({ type: "response.created", response: { status: "in_progress" } })}\n\n`);
    res.write("data: {broken\n\n");
    res.write(`event: response.output_item.done\ndata: ${JSON.stringify({ type: "response.output_item.done", output_index: 0, item: { type: "function_call", call_id: "fc_1", name: "read_file", arguments: '{"path":"src/x.ts"}' } })}\n\n`);
    res.write(`event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { status: "completed", usage: { input_tokens: 10, output_tokens: 5 } } })}\n\n`);
    res.end();
  };
  await assert.rejects(
    p.providerChat({ provider: "openai", model: "gpt-6.2-sol", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] }),
    (e: any) => e instanceof p.ProviderError && e.passing === true,
  );
});

test("R1: valid multiline SSE data events and comments are assembled cleanly", async () => {
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(": keep-alive\n\n");
    // Valid JSON split across multiple SSE data: lines in one event (CRLF endings too).
    res.write('data: {"choices":[{"delta":{"tool_calls":[{\r\n');
    res.write('data: "index":0,"id":"c_multi","type":"function",\r\n');
    res.write('data: "function":{"name":"read_file","arguments":"{\\"path\\":\\"src/services/x.ts\\"}"}\r\n');
    res.write("data: }]}}]}\r\n\r\n");
    res.write(toolFinish);
    res.end();
  };
  const r = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] });
  assert.equal(r.stop_reason, "tool_use");
  assert.deepEqual(r.content, [{ type: "tool_use", id: "c_multi", name: "read_file", input: { path: "src/services/x.ts" } }]);
});

test("R5: in-band error on an open stream cancels the stream, releases the lock, and preserves the original error", async (t) => {
  let cancelled = false;
  let bodyRef: ReadableStream<Uint8Array> | null = null;
  t.mock.method(globalThis, "fetch", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"error":{"code":502,"message":"Provider disconnected"}}\n\n'));
      },
      cancel() {
        cancelled = true;
        throw new Error("secondary cancel failure");
      },
    });
    bodyRef = stream;
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  });

  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }] }),
    (e: any) => e instanceof p.ProviderError && /Provider disconnected/.test(e.message) && e.passing === true,
  );
  assert.equal(cancelled, true, "stream cancel callback ran on in-band error");
  assert.equal(bodyRef!.locked, false, "stream reader lock was released");
});

test("R5: passing a caller AbortSignal still enforces a combined timeout signal rather than replacing it", async (t) => {
  const caller = new AbortController();
  let seenSignal: AbortSignal | null | undefined;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    seenSignal = init?.signal;
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  });

  await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], signal: caller.signal });
  assert.ok(seenSignal, "a signal was passed to fetch");
  assert.notEqual(seenSignal, caller.signal, "caller signal must be combined with fallback timeout, not passed bare");
});

test("R5: aborting mid-stream rejects with AbortError, cancels the open stream, and unlocks it", async (t) => {
  const caller = new AbortController();
  let cancelled = false;
  let bodyRef: ReadableStream<Uint8Array> | null = null;
  t.mock.method(globalThis, "fetch", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
        setTimeout(() => caller.abort(), 20);
      },
      cancel() {
        cancelled = true;
      },
    });
    bodyRef = stream;
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  });

  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], signal: caller.signal }),
    (e: any) => e?.name === "AbortError",
  );
  assert.equal(cancelled, true, "stream cancel callback ran on abort");
  assert.equal(bodyRef!.locked, false, "stream reader lock was released on abort");
});

test("R5: pre-aborted signal during 429 retry wait rejects with AbortError, not ReferenceError", async (t) => {
  const caller = new AbortController();
  t.mock.method(globalThis, "fetch", async () => {
    caller.abort();
    return new Response(JSON.stringify({ error: { message: "rate limited" } }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": "1" },
    });
  });
  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], signal: caller.signal }),
    (e: any) => e?.name === "AbortError",
  );
});

test("R5: connect timeout still fires when a live caller AbortSignal is passed", async () => {
  p.setStreamLimitsForTests({ connectMs: 60, idleMs: 200 });
  const caller = new AbortController();
  const pending: http.ServerResponse[] = [];
  handle = (_req, res) => { pending.push(res); }; // never sends headers
  try {
    await assert.rejects(
      p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], signal: caller.signal }),
      (e: any) => e instanceof p.ProviderError && /didn't answer within/.test(e.message) && e.passing === true,
    );
    assert.equal(caller.signal.aborted, false, "timeout did not mutate the caller signal");
  } finally {
    for (const r of pending) r.destroy();
  }
});

// Gemini sends nothing back on a streamed call, headers included, until the reply's first words
// are ready: its thinking is spent before the headers, so they get the wait a first word gets.
const asGemini = async (run: () => Promise<void>) => {
  process.env.PROVIDER_BASE_URL_GEMINI = base;
  process.env.GEMINI_API_KEY = "good-key-123456";
  try { await run(); } finally {
    delete process.env.PROVIDER_BASE_URL_GEMINI;
    delete process.env.GEMINI_API_KEY;
  }
};

test("a provider that holds its headers until the reply starts gets the first-word wait for them", async () => {
  p.setStreamLimitsForTests({ connectMs: 60, firstContentMs: 2000, idleMs: 200 });
  const timers: ReturnType<typeof setTimeout>[] = [];
  handle = (_req, res) => {
    timers.push(setTimeout(() => { // headers and the first words together, well past connectMs
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(chatFrame({ choices: [{ delta: { content: "thought it through" } }] }) + chatFrame({ choices: [{ delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n");
    }, 200));
  };
  try {
    await asGemini(async () => {
      const r = await p.providerChat({ provider: "gemini", model: "gemini-thinker", system: "S", messages: [{ role: "user", content: "go" }] });
      assert.deepEqual(r.content, [{ type: "text", text: "thought it through" }]);
    });
    // One that sends its headers at once is still held to the short wait.
    await assert.rejects(
      p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }] }),
      (e: any) => e instanceof p.ProviderError && /didn't answer within 0\.06 seconds/.test(e.message) && e.passing === true,
    );
  } finally {
    for (const t of timers) clearTimeout(t);
  }
});

test("a provider that holds its headers and never starts is given up on after the first-word wait", async () => {
  p.setStreamLimitsForTests({ connectMs: 20, firstContentMs: 90, idleMs: 200 });
  const pending: http.ServerResponse[] = [];
  handle = (_req, res) => { pending.push(res); }; // never sends headers
  const startedAt = Date.now();
  try {
    await asGemini(() => assert.rejects(
      p.providerChat({ provider: "gemini", model: "gemini-thinker", system: "S", messages: [{ role: "user", content: "go" }] }),
      (e: any) => e instanceof p.ProviderError && /didn't start replying within 0\.09 seconds/.test(e.message) && e.passing === true,
    ));
    assert.ok(Date.now() - startedAt >= 80, "waited past connectMs for the headers");
  } finally {
    for (const r of pending) r.destroy();
  }
});

test("R5: stalled stream body hits idle timeout, aborts request signal, cancels stream, and unlocks body", async (t) => {
  p.setStreamLimitsForTests({ connectMs: 200, idleMs: 60 });
  const caller = new AbortController();
  let cancelled = false;
  let fetchSignal: AbortSignal | null | undefined;
  let bodyRef: ReadableStream<Uint8Array> | null = null;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    fetchSignal = init?.signal;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"first"}}]}\n\n'));
      },
      cancel() { cancelled = true; },
    });
    bodyRef = stream;
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  });

  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], signal: caller.signal }),
    (e: any) => e instanceof p.ProviderError && /stopped answering part-way/.test(e.message) && e.passing === true,
  );
  assert.equal(cancelled, true, "stalled stream was cancelled");
  assert.equal(bodyRef!.locked, false, "stalled stream lock was released");
  assert.equal(fetchSignal?.aborted, true, "underlying fetch signal was aborted");
});

test("R5: long healthy stream exceeding both connect and idle deadlines succeeds while chunks keep arriving", async () => {
  p.setStreamLimitsForTests({ connectMs: 90, idleMs: 90 });
  const caller = new AbortController();
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const parts = ["one ", "two ", "three ", "four ", "five"];
    let i = 0;
    const timer = setInterval(() => {
      if (i < parts.length) {
        res.write(chatFrame({ choices: [{ delta: { content: parts[i++] } }] }));
      } else {
        clearInterval(timer);
        res.write(chatFrame({ choices: [{ delta: {}, finish_reason: "stop" }] }));
        res.end("data: [DONE]\n\n");
      }
    }, 35); // 6 ticks * 35ms = ~210ms > 90ms connectMs and > 90ms idleMs
    res.on("close", () => clearInterval(timer));
  };

  const r = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], signal: caller.signal });
  assert.equal(r.stop_reason, "end_turn");
  assert.deepEqual(r.content, [{ type: "text", text: "one two three four five" }]);
});

test("R5: oversized unterminated line or multiline event is rejected and cancels the stream", async (t) => {
  p.setStreamLimitsForTests({ maxEventBytes: 256 });
  for (const [label, chunk] of [
    ["unterminated line", "data: " + "x".repeat(400)],
    ["oversized multiline event", "data: " + "a".repeat(150) + "\ndata: " + "b".repeat(150) + "\n\n"],
  ] as const) {
    let cancelled = false;
    let bodyRef: ReadableStream<Uint8Array> | null = null;
    t.mock.method(globalThis, "fetch", async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) { c.enqueue(new TextEncoder().encode(chunk)); },
        cancel() { cancelled = true; },
      });
      bodyRef = stream;
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });

    await assert.rejects(
      p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }] }),
      (e: any) => e instanceof p.ProviderError && /too large/.test(e.message) && e.passing === true,
      label,
    );
    assert.equal(cancelled, true, `${label}: stream cancelled`);
    assert.equal(bodyRef!.locked, false, `${label}: stream unlocked`);
    t.mock.restoreAll();
  }
});

test("R1: retry after a damaged stream executes only the intact reply's tool call", async () => {
  mkdirSync("src/services", { recursive: true });
  writeFileSync("src/x.ts", "WRONG FILE\n");
  writeFileSync("src/services/x.ts", "RIGHT FILE\n");
  setAgentSettings("scout", { model: "groq:llama-fast" });
  setRetryWaitsForTests([5]);
  let attempt = 0;
  let toolResult = "";
  try {
    handle = (_req, res, body) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const toolMsg = body.messages.find((m: any) => m.role === "tool");
      if (toolMsg) {
        toolResult = String(toolMsg.content ?? "");
        return res.end(chatFrame({ choices: [{ delta: { content: "Read the right file." } }] }) + chatFrame({ choices: [{ delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n");
      }
      attempt++;
      if (attempt === 1) {
        return res.end(argFrame('{"path":"src/', true) + "data: {broken\n\n" + argFrame('x.ts"}') + toolFinish);
      }
      return res.end(argFrame('{"path":"src/', true) + argFrame("services/") + argFrame('x.ts"}') + toolFinish);
    };
    const r = await runDirect("scout", "Read src/services/x.ts");
    assert.equal(r?.status, "done");
    assert.equal(attempt, 2);
    const toolEvents = events.filter((e) => e.type === "tool");
    assert.equal(toolEvents.length, 1);
    assert.match(String(toolEvents[0].input), /src\/services\/x\.ts/);
    assert.match(toolResult, /RIGHT FILE/);
    assert.ok(!toolResult.includes("WRONG FILE"), "wrong file was never read");
  } finally {
    setRetryWaitsForTests([]);
    setAgentSettings("scout", { model: null });
  }
});

test("R1: edge cases — non-object JSON frames, trailing truncated JSON at EOF, non-object args, split CRLF/UTF-8, Responses multiline", async (t) => {
  // Non-object JSON frames and empty arrays are rejected.
  for (const bad of ["data: null\n\n", "data: 42\n\n", 'data: "oops"\n\n', "data: []\n\n"]) {
    handle = (_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(argFrame('{"path":"src/', true) + bad + argFrame('x.ts"}') + toolFinish);
    };
    await assert.rejects(
      p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] }),
      (e: any) => e instanceof p.ProviderError && e.passing === true,
      `rejects ${bad.trim()}`,
    );
  }

  // Trailing truncated JSON at EOF without final newline is rejected.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(argFrame('{"path":"a.ts"}', true) + chatFrame({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }) + 'data: {"usage":{"prompt_tokens":');
  };
  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] }),
    (e: any) => e instanceof p.ProviderError && e.passing === true,
  );

  // Tool call with non-object JSON arguments is treated as cut off (max_tokens), never tool_use.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(argFrame('["not-an-object"]', true) + toolFinish);
  };
  const nonObj = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] });
  assert.equal(nonObj.stop_reason, "max_tokens");

  // Sparse tool_call indexes compact cleanly when each present call is complete.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      chatFrame({ choices: [{ delta: { tool_calls: [{ index: 1, id: "c1", function: { name: "read_file", arguments: '{"path":"a.ts"}' } }] } }] })
      + chatFrame({ choices: [{ delta: { tool_calls: [{ index: 3, id: "c3", function: { name: "grep", arguments: '{"pattern":"foo"}' } }] } }] })
      + toolFinish,
    );
  };
  const sparse = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }, { name: "grep", input_schema: {} }] });
  assert.equal(sparse.stop_reason, "tool_use");
  assert.deepEqual(sparse.content, [
    { type: "tool_use", id: "c1", name: "read_file", input: { path: "a.ts" } },
    { type: "tool_use", id: "c3", name: "grep", input: { pattern: "foo" } },
  ]);

  // Missing tool name and out-of-range tool index are still rejected.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(chatFrame({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c0", function: { arguments: '{"path":"a.ts"}' } }] } }] }) + toolFinish);
  };
  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] }),
    (e: any) => e instanceof p.ProviderError && /incomplete tool call/.test(e.message) && e.passing === true,
  );
  for (const badIndex of [-1, 1001, 1.5]) {
    handle = (_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(chatFrame({ choices: [{ delta: { tool_calls: [{ index: badIndex, id: "c0", function: { name: "read_file", arguments: "{}" } }] } }] }) + toolFinish);
    };
    await assert.rejects(
      p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] }),
      (e: any) => e instanceof p.ProviderError && /damaged stream event/.test(e.message) && e.passing === true,
      `rejects index ${badIndex}`,
    );
  }

  // Split CRLF (\r at chunk end, \n at next chunk start) and split multi-byte UTF-8 across chunks.
  const emojiBytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok 🚀"}}]}\r\n\r\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n');
  const crPos = emojiBytes.indexOf(13);
  const emojiPos = emojiBytes.indexOf(0xf0); // start of 4-byte 🚀
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(emojiBytes.subarray(0, emojiPos + 2)); // split mid-UTF-8
      c.enqueue(emojiBytes.subarray(emojiPos + 2, crPos + 1)); // end on \r
      c.enqueue(emojiBytes.subarray(crPos + 1)); // start on \n
      c.close();
    },
  }), { status: 200, headers: { "content-type": "text/event-stream" } }));
  const split = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }] });
  assert.equal(split.stop_reason, "end_turn");
  assert.deepEqual(split.content, [{ type: "text", text: "ok 🚀" }]);
  t.mock.restoreAll();

  // Responses API: valid multiline SSE data event and comments succeed.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(": ping\n\n");
    res.write("event: response.output_item.done\n");
    res.write('data: {"type":"response.output_item.done","output_index":0,\n');
    res.write('data: "item":{"type":"function_call","call_id":"fc_m","name":"read_file","arguments":"{\\"path\\":\\"src/services/x.ts\\"}"}}\n\n');
    res.write('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":12,"output_tokens":4}}}\n\n');
    res.end();
  };
  const respOk = await p.providerChat({ provider: "openai", model: "gpt-6.2-sol", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }] });
  assert.equal(respOk.stop_reason, "tool_use");
  assert.deepEqual(respOk.content, [{ type: "tool_use", id: "fc_m", name: "read_file", input: { path: "src/services/x.ts" } }]);
});

test("R5: long pre-content thinking pause survives past idleMs, then idleMs applies after first content arrives", async (t) => {
  // 1) Chat Completions: silent thinking for 120ms (> idleMs 50ms, < firstContentMs 300ms) succeeds,
  //    even if a comment and a role-only delta arrive first.
  p.setStreamLimitsForTests({ connectMs: 100, firstContentMs: 300, idleMs: 50 });
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(": keep-alive\n\n");
    res.write(chatFrame({ choices: [{ delta: { role: "assistant", content: "" } }] }));
    const timer = setTimeout(() => {
      res.write(chatFrame({ choices: [{ delta: { content: "thought " } }] }));
      setTimeout(() => {
        res.write(chatFrame({ choices: [{ delta: { content: "done" } }] }));
        res.write(chatFrame({ choices: [{ delta: {}, finish_reason: "stop" }] }));
        res.end("data: [DONE]\n\n");
      }, 20);
    }, 120);
    res.on("close", () => clearTimeout(timer));
  };
  const chatRes = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "think" }] });
  assert.equal(chatRes.stop_reason, "end_turn");
  assert.deepEqual(chatRes.content, [{ type: "text", text: "thought done" }]);

  // 2) Responses API: response.created arrives immediately, then 120ms silent thinking (> idleMs 50ms) succeeds.
  handle = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`event: response.created\ndata: ${JSON.stringify({ type: "response.created", response: { status: "in_progress" } })}\n\n`);
    const timer = setTimeout(() => {
      res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: "ok" })}\n\n`);
      res.write(`event: response.output_item.done\ndata: ${JSON.stringify({ type: "response.output_item.done", output_index: 0, item: { type: "message", content: [{ type: "output_text", text: "ok" }] } })}\n\n`);
      res.write(`event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { status: "completed", usage: { input_tokens: 5, output_tokens: 2 } } })}\n\n`);
      res.end();
    }, 120);
    res.on("close", () => clearTimeout(timer));
  };
  const respRes = await p.providerChat({ provider: "openai", model: "gpt-6.2-sol", system: "S", messages: [{ role: "user", content: "think" }], tools: [{ name: "read_file", input_schema: {} }] });
  assert.equal(respRes.stop_reason, "end_turn");
  assert.deepEqual(respRes.content, [{ type: "text", text: "ok" }]);

  // 3) Once first content arrives, a stall hits idleMs (50ms), not firstContentMs (400ms).
  p.setStreamLimitsForTests({ connectMs: 100, firstContentMs: 400, idleMs: 50 });
  let cancelled = false;
  let bodyRef: ReadableStream<Uint8Array> | null = null;
  t.mock.method(globalThis, "fetch", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(chatFrame({ choices: [{ delta: { content: "started" } }] })));
      },
      cancel() { cancelled = true; },
    });
    bodyRef = stream;
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  const startedAt = Date.now();
  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }] }),
    (e: any) => e instanceof p.ProviderError && /stopped answering part-way/.test(e.message) && e.passing === true,
  );
  assert.ok(Date.now() - startedAt < 250, "timed out on idleMs rather than waiting for firstContentMs");
  assert.equal(cancelled, true);
  assert.equal(bodyRef!.locked, false);
  t.mock.restoreAll();

  // 4) Total silence before first content hits firstContentMs, cancels stream, and unlocks body.
  p.setStreamLimitsForTests({ connectMs: 100, firstContentMs: 70, idleMs: 500 });
  cancelled = false;
  bodyRef = null;
  t.mock.method(globalThis, "fetch", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start() {},
      cancel() { cancelled = true; },
    });
    bodyRef = stream;
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  await assert.rejects(
    p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }] }),
    (e: any) => e instanceof p.ProviderError && /didn't start replying within/.test(e.message) && e.passing === true,
  );
  assert.equal(cancelled, true);
  assert.equal(bodyRef!.locked, false);
});


// A clock of the test's own: nothing below waits for real. `settle` lets what's ready run.
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const sse = (into: (c: ReadableStreamDefaultController<Uint8Array>) => void) =>
  new Response(new ReadableStream<Uint8Array>({ start: into }), { status: 200, headers: { "content-type": "text/event-stream" } });
const MINUTE = 60_000;

test("a model that reasons for longer than the wait for a first word isn't cut off while it streams its reasoning", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2026, 11, 22) });
  let out!: ReadableStreamDefaultController<Uint8Array>;
  t.mock.method(globalThis, "fetch", async () => sse((c) => { out = c; }));
  const send = async (o: object) => { out.enqueue(new TextEncoder().encode(chatFrame(o))); await settle(); };
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await settle(); };
  const openai = { provider: "openai", model: "gpt-6.2-sol", system: "S", messages: [{ role: "user" as const, content: "think" }], tools: [{ name: "read_file", input_schema: {} }] };
  const groq = { provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user" as const, content: "think" }] };
  const words = { choices: [{ delta: { content: "ok" } }] }, end = { choices: [{ delta: {}, finish_reason: "stop" }] };

  // Each way a provider streams it: OpenRouter's two, Groq's, and one that isn't asked to send it back.
  for (const delta of [{ content: "", reasoning: "hm" }, { reasoning_details: [{ type: "reasoning.text", text: "hm" }] }, { reasoning_content: "hm" }]) {
    const asked = p.providerChat(groq);
    await settle();
    for (let i = 0; i < 4; i++) { await pass(4 * MINUTE); await send({ choices: [{ delta }] }); }
    await send(words); await send(end); out.close();
    assert.deepEqual((await asked).content, [{ type: "text", text: "ok" }], JSON.stringify(delta));
  }

  // OpenAI's Responses API says it in events of its own.
  const asked = p.providerChat(openai);
  await settle();
  await pass(4 * MINUTE); await send({ type: "response.reasoning_summary_text.delta", delta: "hm" });
  await pass(4 * MINUTE); await send({ type: "response.output_item.done", output_index: 0, item: { type: "reasoning", summary: [] } });
  await pass(4 * MINUTE); await send({ type: "response.output_item.done", output_index: 1, item: { type: "message", content: [{ type: "output_text", text: "ok" }] } });
  await send({ type: "response.completed", response: { status: "completed", usage: {} } }); out.close();
  assert.equal((await asked).stop_reason, "end_turn");

  // One that goes quiet part-way through its thinking is still given up on, and an empty chunk isn't thinking.
  const quiet = assert.rejects(p.providerChat(groq), (e: any) => /went quiet for 300 seconds while it was thinking/.test(e.message) && e.passing);
  await settle();
  await pass(4 * MINUTE); await send({ choices: [{ delta: { reasoning: "hm" } }] });
  await pass(5 * MINUTE); await quiet;
  const silent = assert.rejects(p.providerChat(groq), (e: any) => /didn't start replying within 300 seconds/.test(e.message) && e.passing);
  await settle();
  await pass(4 * MINUTE); await send({ choices: [{ delta: { role: "assistant", content: "", reasoning: "" } }] });
  await pass(MINUTE); await silent;

  // Nor may it think for ever: the whole of it has a limit, and the same model isn't asked to start over.
  const endless = assert.rejects(p.providerChat(groq), (e: any) => /still thinking after 30 minutes, with nothing written/.test(e.message) && !e.passing && !e.account);
  await settle();
  for (let i = 0; i < 7; i++) { await pass(4 * MINUTE); await send({ choices: [{ delta: { reasoning: "hm" } }] }); }
  await pass(2 * MINUTE); await endless;
});

test("how long the headers are waited for goes by the provider and the job, at the limits it really runs with", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2026, 11, 22) });
  let answer: (res: Response) => void = () => {}, calls = 0;
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => new Promise<Response>((ok, no) => {
    calls++;
    answer = ok;
    init.signal!.addEventListener("abort", () => no(init.signal!.reason), { once: true });
  }));
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await settle(); };
  const reply = () => sse((c) => { for (const o of [{ choices: [{ delta: { content: "ok" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }]) c.enqueue(new TextEncoder().encode(chatFrame(o))); c.close(); });
  const ask = async (provider: string, o: { quick?: boolean; content?: string } = {}) => {
    let ended = "";
    const asked = p.providerChat({ provider, model: "some-thinker", system: "S", messages: [{ role: "user", content: o.content ?? "go" }], ...(o.quick ? { quick: true } : {}) });
    asked.then(() => { ended = "answered"; }, (e) => { ended = e.message; });
    await settle();
    return { asked, ended: () => ended };
  };

  await asGemini(async () => {
    // A crew member's turn with some 200,000 tokens behind it, whose headers come with its first words.
    for (const seconds of [30, 40]) {
      const turn = await ask("gemini", { content: "word ".repeat(200_000) });
      await pass(seconds * 1000);
      assert.equal(turn.ended(), "", `still waited for at ${seconds} seconds`);
      answer(reply());
      assert.deepEqual((await turn.asked).content, [{ type: "text", text: "ok" }]);
    }

    // The same provider asked for a small job isn't given that long, nor is one asked again after a 429.
    const job = await ask("gemini", { quick: true });
    await pass(19_999);
    assert.equal(job.ended(), "");
    await pass(1);
    assert.equal(job.ended(), "Gemini didn't answer within 20 seconds.");
    calls = 0;
    const again = await ask("gemini", { quick: true });
    answer(new Response("{}", { status: 429, headers: { "content-type": "application/json", "retry-after": "1" } }));
    await settle(); await pass(1_000);
    assert.equal(calls, 2);
    await pass(20_000);
    assert.equal(again.ended(), "Gemini didn't answer within 20 seconds.");
  });

  // One that sends its headers at once, and sends none: down, whatever it was asked for.
  for (const quick of [false, true]) {
    const dead = await ask("groq", { quick });
    await pass(19_999);
    assert.equal(dead.ended(), "");
    await pass(1);
    assert.equal(dead.ended(), "Groq didn't answer within 20 seconds.");
    await assert.rejects(dead.asked, (e: any) => e instanceof p.ProviderError && e.passing === true);
  }
});

test("a provider that can't be reached fails at once, even one given longer to start its reply", async () => {
  await asGemini(async () => {
    const gone = http.createServer();
    process.env.PROVIDER_BASE_URL_GEMINI = await listenLocally(gone);
    await new Promise((ok) => gone.close(ok)); // nothing listens there now
    const startedAt = Date.now();
    await assert.rejects(
      p.providerChat({ provider: "gemini", model: "gemini-thinker", system: "S", messages: [{ role: "user", content: "go" }] }),
      (e: any) => e instanceof p.ProviderError && /^Couldn't reach Gemini/.test(e.message) && e.passing === true,
    );
    assert.ok(Date.now() - startedAt < 5_000, "with none of the wait");
  });
});

test("a 429 is asked again when the provider said, as seconds or a date, and not at all when the credit is spent", async (t) => {
  const now = Date.UTC(2026, 11, 22);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  let calls = 0, refuse: () => Response | null = () => null;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return refuse() ?? sse((c) => { for (const o of [{ choices: [{ delta: { content: "ok" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }]) c.enqueue(new TextEncoder().encode(chatFrame(o))); c.close(); });
  });
  const no = (error: object, after?: string, listed = false) => new Response(JSON.stringify(listed ? [{ error }] : { error }), { status: 429, headers: { "content-type": "application/json", ...(after ? { "retry-after": after } : {}) } });
  const ask = () => p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }] });

  // Spent: said once, whichever field says so, and even with a Retry-After on it.
  for (const error of [{ message: "You exceeded your current quota.", code: "insufficient_quota" }, { message: "You exceeded your current quota.", type: "insufficient_quota", code: null }]) for (const listed of [false, true]) { // (Gemini puts its error in a list)
    calls = 0; refuse = () => no(error, "1", listed);
    await assert.rejects(ask(), (e: any) => /no credit left: You exceeded your current quota/.test(e.message) && !e.passing && e.account === true);
    assert.equal(calls, 1);
  }

  // Too fast: asked again once the time it named has passed, and no sooner.
  for (const after of ["20", new Date(now + 20_000).toUTCString()]) {
    calls = 0; t.mock.timers.setTime(now); refuse = () => (calls === 1 ? no({ message: "slow down" }, after) : null);
    const asked = ask();
    await settle(); t.mock.timers.tick(19_000); await settle();
    assert.equal(calls, 1, after);
    t.mock.timers.tick(1_000);
    assert.deepEqual((await asked).content, [{ type: "text", text: "ok" }]);
    assert.equal(calls, 2, after);
  }

  // Longer than it's worth holding on for: said at once, with how long, for the run to decide.
  calls = 0; t.mock.timers.setTime(now); refuse = () => no({ message: "slow down" }, new Date(now + 90_000).toUTCString());
  await assert.rejects(ask(), (e: any) => e.passing && e.retryAfterMs === 90_000);
  assert.equal(calls, 1);
});

// ---------- Two calls at one index, a refusal, and pictures from tools ----------
const streamed = (deltas: any[], finish = "stop"): Handler => (_req, res) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end([...deltas.map((delta) => chatFrame({ choices: [{ delta }] })), chatFrame({ choices: [{ delta: {}, finish_reason: finish }] })].join("") + "data: [DONE]\n\n");
};
const TOOLS = [{ name: "read_file", description: "Read", input_schema: { type: "object", properties: {} } }];
const callsFrom = async (deltas: any[]) => {
  handle = streamed(deltas, "tool_calls");
  const r = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: TOOLS });
  return { stop: r.stop_reason, calls: r.content.filter((b) => b.type === "tool_use").map((b) => [b.name, b.input]) };
};
const call = (index: number | undefined, id: string | undefined, name: string | undefined, args: string) =>
  ({ tool_calls: [{ ...(index === undefined ? {} : { index }), ...(id ? { id } : {}), type: "function", function: { ...(name ? { name } : {}), arguments: args } }] });

test("two tool calls sent under one index are two calls", async () => {
  const both = { stop: "tool_use", calls: [["read_file", { path: "a" }], ["read_file", { path: "b" }]] };
  assert.deepEqual(await callsFrom([call(0, "c1", "read_file", '{"path":"a"}'), call(0, "c2", "read_file", '{"path":"b"}')]), both, "whole calls, each with its own id");
  assert.deepEqual(await callsFrom([call(0, "c1", "read_file", ""), call(0, undefined, undefined, '{"path":'), call(0, undefined, undefined, '"a"}'), call(0, "c2", "read_file", '{"pa'), call(0, undefined, undefined, 'th":"b"}')]), both, "each in pieces");
  assert.deepEqual(await callsFrom([call(0, undefined, "read_file", '{"path":"a"}'), call(0, undefined, "read_file", '{"path":"b"}')]), both, "with no ids");
});

test("one tool call sent in pieces stays one call, however its pieces are labelled", async () => {
  const one = { stop: "tool_use", calls: [["read_file", { path: "a" }]] };
  assert.deepEqual(await callsFrom([call(0, "c1", "read_file", '{"path":'), call(0, "c1", "read_file", '"a"}')]), one, "its id and name on every piece");
  assert.deepEqual(await callsFrom([call(0, "c1", "read_file", '{"path":'), call(0, "c9", undefined, '"a"}')]), one, "a new id on a piece that names no tool");
  assert.deepEqual(await callsFrom([call(0, "c1", "read_file", '{"path":'), call(0, "c2", "read_file", '"a"}')]), one, "a new id on every piece");
  assert.deepEqual(await callsFrom([call(1, "c2", "read_file", '{"path":"b"}'), call(0, "c1", "read_file", '{"path":"a"}')]),
    { stop: "tool_use", calls: [["read_file", { path: "a" }], ["read_file", { path: "b" }]] }, "and two at their own indexes keep their order");
});

test("a call opened by an empty piece, or closed by one, is never made into another", async () => {
  const f = "read_file", one = { stop: "tool_use", calls: [[f, { path: "a" }]] }, whole = '{"path":"a"}';
  for (const [how, ...pieces] of [
    ["a new id on every piece", call(0, "c1", f, ""), call(0, "c2", f, '{"path":'), call(0, "c3", f, '"a"}')],
    ["a name on every piece, closed empty", call(0, undefined, f, whole), call(0, undefined, f, "")],
    ["a new id on every piece, closed empty", call(0, "c1", f, ""), call(0, "c2", f, whole), call(0, "c3", f, "")],
    ["its id and name on every piece", call(0, "c1", f, ""), call(0, "c1", f, '{"path":'), call(0, "c1", f, '"a"}'), call(0, "c1", f, "")],
    ["a name and no id", call(0, undefined, f, ""), call(0, undefined, f, '{"path":'), call(0, undefined, f, '"a"}')],
    ["a new id on a piece that names no tool", call(0, "c1", f, ""), call(0, "c9", undefined, '{"path":'), call(0, "c8", undefined, '"a"}')],
    ["closed by a space", call(0, "c1", f, whole), call(0, "c2", f, " ")],
  ] as [string, ...any[]][]) assert.deepEqual(await callsFrom(pieces), one, how);
});

test("two calls under one index are two when each is opened by an empty piece", async () => {
  const f = "read_file", both = { stop: "tool_use", calls: [[f, { path: "a" }], [f, { path: "b" }]] };
  const a = '{"path":"a"}', b = '{"path":"b"}', none = undefined;
  assert.deepEqual(await callsFrom([call(0, "c1", f, ""), call(0, none, none, a), call(0, "c2", f, ""), call(0, none, none, b)]), both, "each with its own id");
  assert.deepEqual(await callsFrom([call(0, "c1", f, ""), call(0, none, none, '{"path":'), call(0, none, none, '"a"}'), call(0, "c2", f, ""), call(0, none, none, '{"pa'), call(0, none, none, 'th":"b"}')]), both, "each in pieces");
  assert.deepEqual(await callsFrom([call(0, none, f, ""), call(0, none, f, a), call(0, none, f, ""), call(0, none, f, b)]), both, "with no ids");
  assert.deepEqual(await callsFrom([call(0, "c1", f, ""), call(0, "c2", "list_files", ""), call(0, "c1", none, a)]), { stop: "tool_use", calls: [[f, { path: "a" }], ["list_files", {}]] }, "a piece goes to the call whose id it has");
  assert.deepEqual(await callsFrom([call(0, "c1", "list_files", ""), call(0, "c2", f, "")]), { stop: "tool_use", calls: [["list_files", {}], [f, {}]] }, "two tools that take nothing");
});

test("pieces that can't be told apart end as a reply that was cut off, so nothing in it runs", async () => {
  const f = "read_file", a = '{"path":"a"}';
  for (const [how, ...pieces] of [
    ["the same call twice", call(0, undefined, f, a), call(0, undefined, f, a)],
    ["an empty input, then a whole one", call(0, undefined, f, "{}"), call(0, undefined, f, a)],
    ["two tools' pieces mixed, with no ids", call(0, undefined, f, ""), call(0, undefined, "list_files", ""), call(0, undefined, f, a)],
    ["another tool's name on the rest of an input", call(0, undefined, f, '{"path":'), call(0, undefined, "list_files", '"a"}')],
    ["the first sent again after the second", call(0, undefined, f, a), call(0, undefined, "list_files", '{"path":"b"}'), call(0, undefined, f, a)],
    ["one id for two calls", call(0, "c1", f, a), call(0, "c1", f, '{"path":"b"}')],
  ] as [string, ...any[]][]) assert.equal((await callsFrom(pieces)).stop, "max_tokens", how);
});

test("a refusal sent as one isn't taken for a finished answer", async () => {
  handle = streamed([{ role: "assistant", content: null }, { refusal: "I can't help " }, { refusal: "with that." }]);
  const r = await p.providerChat({ provider: "openai", model: "gpt-4o", system: "S", messages: [{ role: "user", content: "go" }] });
  assert.deepEqual([r.stop_reason, r.content], ["refusal", [{ type: "text", text: "I can't help with that." }]]);
});

const shot = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };
const lookedAt = (content: any) => [
  { role: "user" as const, content: "How does it look?" },
  { role: "assistant" as const, content: [{ type: "tool_use", id: "t1", name: "screenshot", input: {} }, { type: "tool_use", id: "t2", name: "read_file", input: {} }] },
  { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "t1", content }, { type: "tool_result", tool_use_id: "t2", content: "words" }, { type: "text", text: "Carry on." }] },
];

test("a picture a tool returned is shown to a model that takes pictures, after the results", () => {
  const out = p.toChatMessages("", lookedAt([{ type: "text", text: "The page." }, shot]), { toolImages: true });
  assert.deepEqual(out.slice(2).map((m) => m.role), ["tool", "tool", "user"], "no message comes between a reply's results");
  assert.match(out[2].content, /^The page\.\n\[The image this returned is in the message after the results\.\]$/);
  assert.equal(out[3].content, "words");
  assert.match(out[4].content[0].text, /tool call t1\. It's that tool's output, not something the user sent/);
  assert.deepEqual(out[4].content.slice(1), [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }, { type: "text", text: "Carry on." }]);

  const items = p.toResponsesInput(lookedAt([shot]), { toolImages: true });
  assert.deepEqual(items.slice(3, 5).map((i) => [i.type, i.call_id]), [["function_call_output", "t1"], ["function_call_output", "t2"]]);
  assert.deepEqual(items[5].content.slice(1), [{ type: "input_image", image_url: "data:image/png;base64,AAAA" }, { type: "input_text", text: "Carry on." }]);
});

test("a model that can't be shown a tool's picture, or its PDF, is told so and what to do", () => {
  for (const out of [p.toChatMessages("", lookedAt([shot]))[2].content, p.toResponsesInput(lookedAt([shot]))[3].output]) assert.match(out, /^\[This returned an image that you can't be shown: ask for what's in it as text/);
  assert.match(p.toChatMessages("", lookedAt([shot, shot]))[2].content, /returned 2 images that you can't be shown/);
  assert.match(p.toChatMessages("", lookedAt([{ type: "document", source: {} }]), { toolImages: true })[2].content, /returned a PDF, which can't be shown here/);
  const linked = p.toChatMessages("", [{ role: "user", content: [{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }] }]);
  assert.match(linked[0].content, /attached in a way it can't be sent on/, "one given as a link isn't dropped without a word");
});

test("which of the two it's sent goes by whether the model is known to take pictures", async () => {
  const sent = async (provider: string, model: string) => {
    let body: any;
    handle = (req, res, b) => { body = b; streamed([{ content: "ok" }])(req, res, b); };
    await p.providerChat({ provider, model, system: "", messages: lookedAt([shot]) });
    return JSON.stringify(body.messages).includes("image_url");
  };
  assert.deepEqual([await sent("openai", "gpt-4o"), await sent("groq", "llama-4-scout"), await sent("groq", "llama-fast"), await sent("openai", "o3-mini")], [true, true, false, false]);
});
