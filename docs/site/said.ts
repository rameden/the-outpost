// How a name and a number are said, for the build (scripts/site-build/frame.ts) and the page's script
// (site.ts) alike, so a crew member renamed in the browser reads as the built page would have put it.

// A crew member's name as a sentence says it: "Scout", "the Scout", "The Scout", "an Engineer". A name
// said bare ("Santa", src/shared/packs.ts) takes no "the" or "a".
export function named(n: { name: string; bare?: boolean }, form?: string): string {
  if (!form || n.bare) return n.name;
  const lead = form.toLowerCase() === "the" ? "the" : /^[aeiou]/i.test(n.name) ? "an" : "a";
  return `${form[0] === form[0].toUpperCase() ? lead[0].toUpperCase() + lead.slice(1) : lead} ${n.name}`;
}

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
// How many, as a word: "seven". Past twenty, the figure.
export const counted = (n: number): string => NUMBERS[n] ?? String(n);
