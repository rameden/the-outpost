// Who can reach mission control: this machine only, or (LAN mode) your other machines at home.
import { test } from "node:test";
import assert from "node:assert/strict";
import { accessFrom, addressOf, hostAllowed, isLocal, ownAddress, relayed, relayedOrigin } from "./access.service.ts";

const nics = {
  lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }, { address: "::1", family: "IPv6", internal: true }],
  en0: [{ address: "192.168.1.20", family: "IPv4", internal: false }, { address: "fe80::1", family: "IPv6", internal: false }],
  eth1: [{ address: "10.0.0.7", family: "IPv4", internal: false }],
} as any;

test("by default the camp is this machine's alone", () => {
  for (const env of [{}, { CAMP_LAN: "" }, { CAMP_LAN: "0" }, { CAMP_LAN: "no" }, { CAMP_HOST: "0.0.0.0" }, { CAMP_NAMES: "winbox" }]) {
    assert.deepEqual(accessFrom(env, "winbox", nics), { lan: false, listen: "127.0.0.1", names: [], proxied: [] }, JSON.stringify(env));
  }
  const here = accessFrom({}, "winbox", nics);
  assert.equal(hostAllowed("127.0.0.1:4747", 4747, here), true);
  assert.equal(hostAllowed("localhost:4747", 4747, here), true);
  for (const host of ["winbox:4747", "192.168.1.20:4747", "evil.example:4747", "127.0.0.1:9999", "127.0.0.1", undefined]) assert.equal(hostAllowed(host, 4747, here), false, String(host));
});

test("LAN mode: every interface, answering to this machine's own name and addresses and no others", () => {
  const lan = accessFrom({ CAMP_LAN: "1" }, "WinBox", nics);
  assert.equal(lan.lan, true);
  assert.equal(lan.listen, "0.0.0.0");
  assert.deepEqual(lan.names, ["winbox", "winbox.local", "192.168.1.20", "10.0.0.7"]);
  for (const host of ["winbox:4747", "WINBOX:4747", "winbox.local:4747", "192.168.1.20:4747", "10.0.0.7:4747", "127.0.0.1:4747", "localhost:4747"]) assert.equal(hostAllowed(host, 4747, lan), true, host);
  // A page elsewhere that points its own name at this machine is still refused, as is any other port or name.
  for (const host of ["evil.example:4747", "192.168.1.21:4747", "winbox:80", "winbox", "winbox.evil.example:4747", "0.0.0.0:4747", ""]) assert.equal(hostAllowed(host, 4747, lan), false, host);
  assert.equal(addressOf(lan.names[0], 4747), "http://winbox:4747/");
});

test("your own names come first, one address can be chosen, and odd input is dropped", () => {
  const lan = accessFrom({ CAMP_LAN: "true", CAMP_NAMES: " camp.home , http://Den-PC:4747/ , bad name!, ,localhost", CAMP_HOST: "192.168.1.20" }, "winbox.lan", nics);
  assert.equal(lan.listen, "192.168.1.20");
  assert.deepEqual(lan.names, ["camp.home", "den-pc", "winbox.lan", "192.168.1.20", "10.0.0.7"]);
  // No network just now: it still starts, reachable only by the names you gave (or none).
  assert.deepEqual(accessFrom({ CAMP_LAN: "1" }, "localhost", { lo0: nics.lo0 }).names, []);
});

test("whether a connection came from the camp's own machine", () => {
  for (const a of ["127.0.0.1", "127.0.0.53", "::1", "::ffff:127.0.0.1"]) assert.equal(isLocal(a), true, a);
  for (const a of ["192.168.1.30", "::ffff:192.168.1.30", "10.0.0.2", "fe80::1", "", undefined]) assert.equal(isLocal(a), false, String(a));
});

test("a request a proxy passed on is not from this machine, whatever the connection says", () => {
  for (const h of ["cf-connecting-ip", "cf-ray", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded"]) {
    assert.equal(relayed({ host: "127.0.0.1:4747", [h]: "203.0.113.9" }), true, h);
  }
  assert.equal(relayed({ host: "127.0.0.1:4747", "user-agent": "x" }), false);
  assert.equal(relayed({}), false);
});

test("the address a relayed request was first sent to: one plain host from its proxy's headers, or none", () => {
  assert.equal(relayedOrigin({ host: "127.0.0.1:4747", "x-forwarded-host": "Mae.Example.com", "x-forwarded-proto": "https" }), "https://mae.example.com/");
  assert.equal(relayedOrigin({ "x-forwarded-host": "mae.example.com" }), "https://mae.example.com/", "a relay is HTTPS unless it says otherwise");
  assert.equal(relayedOrigin({ "x-forwarded-host": "mae.example.com:443", "x-forwarded-proto": "https" }), "https://mae.example.com/");
  assert.equal(relayedOrigin({ "x-forwarded-host": "mae.example.com:8443", "x-forwarded-proto": "https" }), "https://mae.example.com:8443/");
  assert.equal(relayedOrigin({ "x-forwarded-host": "box.home:8080", "x-forwarded-proto": "http" }), "http://box.home:8080/");
  // Nothing forwarded, this machine's own names, more than one host, or anything that isn't a host name.
  for (const h of [undefined, "", "localhost", "127.0.0.1:4747", "a.example, b.example", "evil.example/path", "evil.example#k=1", "user@evil.example", "[::1]", ["a.example", "b.example"]]) {
    assert.equal(relayedOrigin({ "x-forwarded-for": "203.0.113.9", "x-forwarded-host": h as any }), null, String(h));
  }
});

test("a proxy's HTTPS name is answered without LAN mode, and only as that name", () => {
  const a = accessFrom({ CAMP_PROXY_NAMES: " Outpost.example.com , https://outpost.example.com/, bad name!, localhost" }, "winbox", nics);
  assert.deepEqual(a, { lan: false, listen: "127.0.0.1", names: [], proxied: ["outpost.example.com"] });
  for (const h of ["outpost.example.com", "OUTPOST.example.com:443", "127.0.0.1:4747"]) assert.equal(hostAllowed(h, 4747, a), true, h);
  for (const h of ["outpost.example.com:4747", "outpost.example.com:80", "evil.example.com", "example.com", ""]) assert.equal(hostAllowed(h, 4747, a), false, h);
});

test("a proxy name with a port of its own is answered only on that port", () => {
  const a = accessFrom({ CAMP_PROXY_NAMES: "outpost.example.com:4748, https://outpost.example.com:443/, outpost.example.com:99999, localhost:4748" }, "winbox", nics);
  assert.deepEqual(a.proxied, ["outpost.example.com:4748", "outpost.example.com"]);
  const b = accessFrom({ CAMP_PROXY_NAMES: "outpost.example.com:4748" }, "winbox", nics);
  assert.equal(hostAllowed("outpost.example.com:4748", 4748, b), true);
  for (const h of ["outpost.example.com", "outpost.example.com:443", "outpost.example.com:4749"]) assert.equal(hostAllowed(h, 4748, b), false, h);
});

test("a connection from one of this machine's own addresses is from here", () => {
  const mine = { ...nics, wlan0: [{ address: "fd89:bfbf:cf99:1::6f6c", family: "IPv6", internal: false }, { address: "fe80::e460%wlan0", family: "IPv6", internal: false }] } as any;
  for (const a of ["192.168.1.20", "::ffff:192.168.1.20", "10.0.0.7", "FD89:BFBF:CF99:1::6F6C", "fe80::e460", "fe80::e460%wlan0", "127.0.0.1", "::1"]) assert.equal(ownAddress(a, mine), true, a);
  for (const a of ["192.168.1.30", "::ffff:192.168.1.30", "10.0.0.70", "fd89:bfbf:cf99:1::1", "", undefined]) assert.equal(ownAddress(a, mine), false, String(a));
  assert.equal(ownAddress("192.168.1.20", {}), false);
});
