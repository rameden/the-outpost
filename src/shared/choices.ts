// Choices offered at the end of a turn for the user to pick from (services/run/choices.service.ts),
// as the run's end event carries them to the page's card (feed/ChoicesCard.tsx), and the replies the
// card sends. Two kinds: a plain choice between ways forward ("switch the model, or send the
// Artificer"), and design options, each with a picture, that a crew member drew to pick from before
// anything is built. A pick or a tweak is an ordinary reply in the conversation: it names the choice
// (and a design's files), so the turn that takes it up has it in front of it without asking again.

// detail: a line on what it is. tradeoff: what it gives up. pick: the one the Quartermaster would take.
// picture and page: a design's screenshot and its mockup, paths as the feed shows them.
export type Choice = { label: string; detail: string; tradeoff?: string; pick?: true; picture?: string; page?: string };
// kind: "design" when the choices have pictures, made by who (and redrawn by them on a tweak).
export type ChoicesOffer = { id: string; kind: "choice" | "design"; title?: string; who?: string; choices: Choice[] };

// A, B, C, D: what the card and the replies call each choice, by its place.
export const letterOf = (i: number): string => String.fromCharCode(65 + i);

const filesOf = (c: Choice): string => c.page ? `${c.page} (picture: ${c.picture})` : c.picture ?? "";
const of = (offer: Pick<ChoicesOffer, "title">) => offer.title ? ` of the ${offer.title} options` : "";

function choiceAt(offer: Pick<ChoicesOffer, "choices">, i: number): Choice {
  const c = offer.choices[i];
  if (!c) throw new Error(`No option ${letterOf(i)}`);
  return c;
}

// The reply its button sends: a design is built from, a plain choice is gone with.
export function pickText(offer: Pick<ChoicesOffer, "kind" | "title" | "choices">, i: number): string {
  const c = choiceAt(offer, i);
  if (offer.kind === "design") return `Build option ${letterOf(i)}${of(offer)}, "${c.label}". Its mockup: ${filesOf(c)}. Plan the build from it.`;
  return `Go with option ${letterOf(i)}${of(offer)}, "${c.label}".`;
}

// note: what the user wrote. For design options: what should change, in the choice at i or, with
// none, in all of them. For a plain choice: their own answer instead of any of them.
export function otherText(offer: Pick<ChoicesOffer, "kind" | "title" | "who" | "choices">, note: string, i?: number): string {
  const said = note.trim();
  if (offer.kind !== "design") return `None of those options${of(offer)}: ${said}`;
  const which = i === undefined
    ? `all the ${offer.title ? `${offer.title} ` : ""}options`
    : `option ${letterOf(i)}${of(offer)}, "${choiceAt(offer, i).label}" (${filesOf(choiceAt(offer, i))})`;
  return `Tweak ${which}: ${said}\n\nSend them back to ${offer.who}, who made them, to draw the next round (keeping the others as they are), then offer it with offer_choices. Don't build anything yet.`;
}

// What became of a card's choices, read from the message the conversation went on with: one of them
// picked (its letter), a tweak or an answer of the user's own, or something else said.
export type ChoicesThen = { picked: string } | { other: true } | { moved: true };
export function choicesThen(task: string): ChoicesThen {
  const picked = task.match(/^(?:Build|Go with) option ([A-Z])\b/);
  if (picked) return { picked: picked[1] };
  return /^(Tweak (option [A-Z]\b|all the )|None of those options\b)/.test(task) ? { other: true } : { moved: true };
}
