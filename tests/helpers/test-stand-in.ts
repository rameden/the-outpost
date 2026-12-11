// A stand-in for a test file, for tests/integration/server-stops.test.ts. Run with a camp folder to start the
// server in, it starts one the way a test does (startServerOnHeldPort), prints "server <pid> <port>"
// once the server is up, then waits: it never stops the server itself, as a test that's killed never does.
// It goes with the test that started it too, so nothing is left if that one is cut short.
import "./goes-with-the-test.ts";
import { startServerOnHeldPort } from "./server.ts";

const { child: server, port } = await startServerOnHeldPort(process.argv[2], process.env);
let printed = "";
let said = false;
server.stderr!.on("data", (d) => process.stderr.write(d));
server.stdout!.on("data", (d) => {
  printed += d;
  if (!said && /\/#k=[0-9a-f]+/.test(printed)) { said = true; console.log(`server ${server.pid} ${port}`); }
});
server.on("exit", () => process.exit(1));
