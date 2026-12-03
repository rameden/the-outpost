// The part of the recorder that runs in the page itself, where the page's own console, fetch and
// XMLHttpRequest are: it watches them and passes on each console line and each request as it
// finishes (to recorder.js, in the extension's own world, as an event on the document). It reads
// only what the in-app recorder keeps: no headers at all, and a body only for a request that
// failed or one of the page's own API calls. The page can see and forge these events; whoever
// receives them (capture.ts) trusts none of it beyond its shape.
(() => {
  if (window.__outpostInpage) return;
  try { Object.defineProperty(window, "__outpostInpage", { value: true }); } catch (e) { return; }
  const MAX = 64000;
  const tell = (d) => { try { document.dispatchEvent(new CustomEvent("outpost-capture", { detail: JSON.stringify(d) })); } catch (e) { /* nothing that can be said */ } };
  const say = (a) => {
    try {
      if (typeof a === "string") return a;
      if (a instanceof Error) return a.stack || a.message;
      const j = JSON.stringify(a);
      return j === undefined ? String(a) : j;
    } catch (e) { return String(a); }
  };

  // The console, and what's thrown and never caught.
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const was = console[level];
    if (typeof was !== "function") continue;
    console[level] = function () {
      tell({ k: "console", level, text: Array.prototype.map.call(arguments, say).join(" ").slice(0, 5000) });
      return was.apply(this, arguments);
    };
  }
  window.addEventListener("error", (ev) => {
    if (!ev.message) return;
    tell({ k: "console", level: "error", exception: true, text: String(ev.message).slice(0, 5000), source: ev.filename ? ev.filename + ":" + ev.lineno : "", stack: ev.error && ev.error.stack ? String(ev.error.stack).slice(0, 4000) : "" });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    tell({ k: "console", level: "error", exception: true, text: ("Uncaught (in promise) " + (r && r.message ? r.message : say(r))).slice(0, 5000), stack: r && r.stack ? String(r.stack).slice(0, 4000) : "" });
  });

  const absolute = (u) => { try { return new URL(String(u), location.href).href; } catch (e) { return ""; } };
  const bodyText = (b) => {
    try {
      if (typeof b === "string") return b.slice(0, MAX);
      if (b instanceof URLSearchParams) return b.toString().slice(0, MAX);
      if (b instanceof FormData) return Array.from(b.entries()).map(([k, v]) => encodeURIComponent(k) + "=" + (typeof v === "string" ? encodeURIComponent(v) : "[file]")).join("&").slice(0, MAX);
    } catch (e) { /* not text */ }
    return "";
  };
  const textual = (mime) => /json|text|xml|x-www-form-urlencoded/.test(mime);
  const sends = (method) => method !== "GET" && method !== "HEAD";

  // fetch.
  const realFetch = window.fetch;
  if (typeof realFetch === "function") {
    window.fetch = function (input, init) {
      const at = Date.now();
      let method = "GET", url = "", sent = "";
      try {
        method = String((init && init.method) || (input && typeof input === "object" && input.method) || "GET").toUpperCase();
        url = absolute(input && typeof input === "object" && "url" in input ? input.url : input);
        if (sends(method)) sent = bodyText(init && init.body);
      } catch (e) { /* told without them */ }
      const p = realFetch.apply(this, arguments);
      p.then((res) => {
        const row = { k: "request", at, method, url, type: "Fetch", status: res.status, statusText: res.statusText, ms: Date.now() - at, mimeType: (res.headers.get("content-type") || "").split(";")[0].trim(), requestBody: sent };
        if (res.status >= 400 && textual(row.mimeType)) res.clone().text().then((t) => { row.responseBody = t.slice(0, MAX); tell(row); }, () => tell(row));
        else tell(row);
      }, (err) => tell({ k: "request", at, method, url, type: "Fetch", error: String((err && err.message) || err).slice(0, 300), ms: Date.now() - at, requestBody: sent }));
      return p;
    };
  }

  // XMLHttpRequest.
  const X = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (X) {
    const open = X.open, send = X.send, about = new WeakMap();
    X.open = function (method, url) {
      try { about.set(this, { method: String(method || "GET").toUpperCase(), url: absolute(url) }); } catch (e) { /* told without them */ }
      return open.apply(this, arguments);
    };
    X.send = function (body) {
      const a = about.get(this);
      if (a) {
        const at = Date.now(), sent = sends(a.method) ? bodyText(body) : "";
        this.addEventListener("loadend", () => {
          const row = { k: "request", at, method: a.method, url: a.url, type: "XHR", ms: Date.now() - at, requestBody: sent };
          try {
            if (this.status) {
              row.status = this.status; row.statusText = this.statusText;
              row.mimeType = (this.getResponseHeader("content-type") || "").split(";")[0].trim();
              if (this.status >= 400 && (this.responseType === "" || this.responseType === "text")) row.responseBody = String(this.responseText || "").slice(0, MAX);
            } else row.error = "No answer";
          } catch (e) { /* told as far as it got */ }
          tell(row);
        });
      }
      return send.apply(this, arguments);
    };
  }

  // Everything else the page loads (the document, scripts, styles, pictures): what the browser
  // timed, with the status where it gives one. No bodies.
  const KINDS = { script: "Script", link: "Stylesheet", css: "Stylesheet", img: "Image", image: "Image", font: "Font", iframe: "Document", video: "Media", audio: "Media" };
  const timed = (e) => {
    if (e.entryType === "resource" && (e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest")) return;
    tell({ k: "request", at: Math.round(performance.timeOrigin + e.startTime), method: "GET", url: e.name, type: e.entryType === "navigation" ? "Document" : KINDS[e.initiatorType] || "Other",
      status: e.responseStatus || undefined, ms: Math.round(e.duration), size: e.transferSize || undefined });
  };
  try {
    for (const type of ["navigation", "resource"]) new PerformanceObserver((l) => l.getEntries().forEach(timed)).observe({ type, buffered: true });
  } catch (e) { /* an older browser: fetch and XHR are still watched */ }
})();
