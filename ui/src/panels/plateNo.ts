// A record's number on its Plate, in the catalog's way: JOB 01, TRIGGER 12.

export const plateNo = (kind: string, i: number) => `${kind} ${String(i + 1).padStart(2, "0")}`;
