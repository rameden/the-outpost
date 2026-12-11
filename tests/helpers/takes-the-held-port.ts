// Loaded ahead of a server a test starts on a port it holds (startServerOnHeldPort in ./server.ts).
// The test has the port open and listening already, and hands that socket to this process as file
// descriptor 3. The server asks to listen on its port by number (CAMP_PORT, src/server.ts); here
// that one call listens on the socket it was handed instead, so the port is never let go of between
// the test choosing it and the server using it. Every other listen is left as it is.
import net from "node:net";

const fd = Number(process.env.OUTPOST_TEST_LISTEN_FD);
delete process.env.OUTPOST_TEST_LISTEN_FD; // (not for anything this server starts in turn)
const port = Number(process.env.CAMP_PORT);

if (fd > 2 && port > 0) {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (this: net.Server, ...args: any[]) {
    if (args[0] !== port) return listen.apply(this, args as any);
    net.Server.prototype.listen = listen; // once
    const done = args.find((a) => typeof a === "function");
    return listen.call(this, { fd }, done);
  } as typeof listen;
}

export {};
