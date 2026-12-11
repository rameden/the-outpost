// A port of the test's own that nothing else can take. Asking the system for a free port (listening
// on port 0) and closing it again to hand the number on leaves a gap before it's used: another test
// file, or anything else on the machine, can be given the same port in between, and the server
// meant for it then finds it taken. So the port is held, listening, until whatever uses it takes
// over the listening socket itself:
//
// - a server in the test's own process listens on the held one: `http.createServer(…).listen(held.server)`;
// - a camp started as a child process is handed the socket as it starts (startServer in ./server.ts).
import { createServer, type Server } from "node:net";

export type HeldPort = { port: number; server: Server };

export async function holdPort(host = "127.0.0.1"): Promise<HeldPort> {
  const server = createServer();
  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(0, host, () => ok()); });
  return { port: (server.address() as { port: number }).port, server };
}
