// Starts a stand-in for a service the camp calls (a model provider, Jira, Google…) on a free port
// on this machine, and gives back its address.
//
// It never closes a connection for being idle. A Node server closes one after 5 seconds by default,
// and the stand-in runs in the same process as the code calling it: when that process is busy for
// about that long between two calls (a slow Windows runner, say), its next fetch takes the pooled
// connection just as the server's timer closes it, and fails with ECONNRESET ("fetch failed"). The
// client still drops idle connections on its own timer, and closing the server drops the rest.
import type http from "node:http";
import type { AddressInfo } from "node:net";

export async function listenLocally(server: http.Server): Promise<string> {
  server.keepAliveTimeout = 0;
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
