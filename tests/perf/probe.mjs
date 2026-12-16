// Loaded into the throwaway outpost's server by the perf run (NODE_OPTIONS=--import <this file>), so
// the server is measured from outside its own code: nothing under src/ knows it's there.
//
// It writes to PERF_PROBE_OUT, one JSON line at a time:
//   {"k":"req","t":<ms since epoch at the start>,"m":"GET","u":"/api/state?full=0","ms":3.2,"b":1234}
//       every request the server answered: how long from its arrival to the end of the answer, and the bytes written
//   {"k":"tick","t":...,"eld":{"p50":..,"p99":..,"max":..},"rss":..,"heap":..}
//       once a second: the event loop's delay over that second (ms) and the memory the process holds (bytes)
//
// Only the outpost's server takes it up (argv names src/server.ts or dist/server.js); any other node
// process started with the same environment (a crew command, a hook) leaves it alone.

import { appendFileSync } from "node:fs";
import http from "node:http";
import { monitorEventLoopDelay } from "node:perf_hooks";

const out = process.env.PERF_PROBE_OUT;
const mine = process.argv.some((a) => /(src|dist)\/server\.(ts|js)$/.test(a));

if (out && mine) {
  let lines = [];
  const flush = () => { if (!lines.length) return; const text = lines.join("\n") + "\n"; lines = []; try { appendFileSync(out, text); } catch { /* the run's folder is gone */ } };

  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, res) {
    if (event === "request" && res && typeof res.on === "function") {
      const t = Date.now(), start = process.hrtime.bigint();
      let bytes = 0;
      const write = res.write, end = res.end;
      const count = (chunk, enc) => { if (chunk && typeof chunk !== "function") bytes += Buffer.isBuffer(chunk) || chunk instanceof Uint8Array ? chunk.length : Buffer.byteLength(String(chunk), typeof enc === "string" ? enc : "utf8"); };
      res.write = function (chunk, enc, cb) { count(chunk, enc); return write.call(this, chunk, enc, cb); };
      res.end = function (chunk, enc, cb) { count(chunk, enc); return end.call(this, chunk, enc, cb); };
      const done = () => {
        lines.push(JSON.stringify({ k: "req", t, m: req.method, u: req.url, s: res.statusCode, ms: Number(process.hrtime.bigint() - start) / 1e6, b: bytes, ct: String(res.getHeader?.("content-type") ?? "") }));
      };
      res.once("finish", done);
    }
    return emit.apply(this, arguments);
  };

  const h = monitorEventLoopDelay({ resolution: 5 });
  h.enable();
  const tick = setInterval(() => {
    const ms = (ns) => Math.round((ns / 1e6) * 100) / 100;
    const m = process.memoryUsage();
    lines.push(JSON.stringify({ k: "tick", t: Date.now(), eld: { p50: ms(h.percentile(50)), p99: ms(h.percentile(99)), max: ms(h.max) }, rss: m.rss, heap: m.heapUsed }));
    h.reset();
    flush();
  }, 1000);
  tick.unref();
  process.on("exit", flush);
}
