// What a file is, by its name alone. Kept apart from the viewer that opens it (components/FileViewer.tsx),
// which the page fetches later: a file's row in the feed asks this without it.
export const isMarkdown = (name: string) => /\.(md|markdown|mdx)$/i.test(name);
