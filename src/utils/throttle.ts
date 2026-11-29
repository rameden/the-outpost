// A chore done at most once in a while for each camp folder, which several parts of the camp had
// each written out for themselves (the sweeps for old journals, runs and spilled output).

// A check that says whether the chore is due in the camp folder the process is in now
// (process.cwd(), so each outpost a test or a server moves between keeps its own time): true at
// most once every `every` milliseconds, and when it says true it counts that as done now. Each
// call to oncePerCamp keeps its own times.
export function oncePerCamp(every: number): (now?: number) => boolean {
  const last = new Map<string, number>(); // camp folder → when the chore was last done there
  return (now = Date.now()) => {
    const camp = process.cwd();
    if (now - (last.get(camp) ?? -Infinity) < every) return false;
    last.set(camp, now);
    return true;
  };
}
