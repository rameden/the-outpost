// Small helpers for reading a conversation's messages, which several parts of the camp had each
// written out for themselves.
//
// Pure: no Node APIs and no imports.

// A tool's name without the camp's own MCP prefix: "mcp__camp__read_file" → "read_file". Null and
// undefined read as "".
export const bareToolName = (name: unknown) => String(name ?? "").replace(/^mcp__camp__/, "");

// A message's (or a tool result's) content as text: a string as it is, a list of blocks as their
// text with any other block as "[its type]", one block to a line; anything else as "".
export const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (b?.type === "text" ? b.text : `[${b?.type ?? "content"}]`)).join("\n") : "");
