// For long work on the main thread: await breathe() often, and whenever `ms` have gone by it lets
// the server answer something else before going on.
export function breather(ms = 15): () => Promise<void> | void {
  let since = performance.now();
  return () => {
    if (performance.now() - since < ms) return;
    return new Promise((done) => setImmediate(() => { since = performance.now(); done(); }));
  };
}
