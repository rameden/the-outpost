// Where a piece placed with bits.tsx's `placed` is: x px from the window's left, y up from its bottom.
export const xOf = (el: Element) => parseFloat((el as HTMLElement).style.getPropertyValue("--at-x"));
export const yOf = (el: Element) => -parseFloat((el as HTMLElement).style.getPropertyValue("--at-y"));
