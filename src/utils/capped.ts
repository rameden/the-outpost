// A response's body read up to a cap: bytes are counted as they arrive, and the download stops
// as soon as there are more than `max`, so a large or endless body is never held whole.
// null when it went past the cap.

export async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  if (!res.body) {
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length > max ? null : bytes;
  }
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts, total);
}
