// Loaded ahead of the server a test starts (startServer in ./server.ts). The test holds the other
// end of this process's stdin and never writes to it, so stdin ending means one thing: the test
// is gone (finished, failed, stopped or killed). Nobody is left to ask this server anything, so
// it goes too.

process.stdin.on("end", () => process.exit(0));
process.stdin.on("error", () => process.exit(0));
process.stdin.resume();

export {};
