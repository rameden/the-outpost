// A command that prints as it goes, the way an install or a build does, on both of its outputs.
console.log("building…");
await new Promise((done) => setTimeout(done, 50));
console.error("a warning");
await new Promise((done) => setTimeout(done, 50));
console.log("built.");
