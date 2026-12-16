import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { standInKeychain } from "../../../tests/helpers/keychain.js";
import { secretService } from "../outposts/secrets.service.js";
import { privateHome } from "../run/sandbox.service.js";
import { openPlanStores, PlanStoreConflict, planStoreExists, planStorePaths, planStoreRefs } from "./auth-store.service.js";

function temporaryHome(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "plan-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

for (const [platform, app, keys] of [
  ["linux", ".local/share", ".local/share/keyrings"],
  ["darwin", "Library/Application Support", "Library/Keychains"],
] as const) {
  test(`${platform}: private plan storage is sandbox-hidden and never creates a keychain directory`, t => {
    const relative = join(app, "the-outpost-chatgpt-plan");
    const expected = join(homedir(), relative);
    assert.equal(planStorePaths(homedir(), platform).root, expected);
    assert.ok(privateHome().includes(expected));
    const home = temporaryHome(t);
    const paths = planStorePaths(home, platform);
    const stores = openPlanStores(paths, standInKeychain());
    stores.close();
    assert.equal(statSync(join(home, relative)).mode & 0o777, 0o700);
    assert.ok(existsSync(join(home, relative, secretService(), "profiles.sqlite")));
    assert.equal(existsSync(join(home, keys)), false);
  });

  test(`${platform}: move the whole legacy store once, retaining identity and sealing keys`, async t => {
    const home = temporaryHome(t);
    const paths = planStorePaths(home, platform);
    const keyring = standInKeychain();
    const legacy = join(home, keys, ".the-outpost-chatgpt-plan");
    const old = openPlanStores(legacy, keyring);
    const host = await old.registrations.hostId();
    const profile = await old.registrations.register({ issuer: "issuer", subject: "subject", clientId: "client", label: "user@example.test" });
    const ref = profile.registrationRef;
    const prior = await old.registrations.session(ref);
    assert.ok(prior);
    const session = await old.registrations.transition(prior, "connected");
    assert.ok(session);
    const tokens = { epoch: session.epoch, accessToken: "access", refreshToken: "refresh", grantedScopes: [], expiresAtMs: 123 };
    await old.tokens.replace(ref, tokens);
    old.close();
    const inode = statSync(legacy).ino;
    for (let i = 0; i < 2; i++) {
      const current = openPlanStores(paths, keyring);
      try {
        assert.equal(existsSync(legacy), false);
        assert.equal(statSync(paths.root).ino, inode);
        assert.equal(await current.registrations.hostId(), host);
        assert.deepEqual(await current.registrations.list(), [profile]);
        assert.deepEqual(await current.tokens.read(ref), tokens);
      } finally { current.close(); }
    }
  });
}

test("migration refuses a symlink or competing store rather than overwriting data", t => {
  const home = temporaryHome(t);
  const paths = planStorePaths(home);
  mkdirSync(dirname(paths.legacy), { recursive: true });
  symlinkSync(home, paths.legacy);
  assert.throws(() => openPlanStores(paths, standInKeychain()), /Private storage/);
  rmSync(paths.legacy);
  mkdirSync(paths.legacy, { mode: 0o700 });
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  assert.throws(() => openPlanStores(paths, standInKeychain()), (error: unknown) => {
    assert.ok(error instanceof PlanStoreConflict);
    // Names both folders, says which is which, and how to set one aside without deleting it.
    for (const text of [`${paths.root} (this version's)`, `${paths.legacy} (made by an older Outpost`, `rename ${paths.legacy}`, `rename ${paths.root}`]) {
      assert.ok(error.message.includes(text), text);
    }
    return true;
  });
  assert.throws(() => planStoreRefs(paths), PlanStoreConflict);
  assert.ok(existsSync(paths.legacy) && existsSync(paths.root));
});

test("the sign-out probe reads refs still holding a session or tokens, and never creates or migrates a store", async t => {
  const home = temporaryHome(t);
  const paths = planStorePaths(home);
  assert.deepEqual(planStoreRefs(paths), []);
  assert.equal(planStoreExists(paths), false);
  assert.equal(existsSync(paths.root) || existsSync(paths.legacy), false);
  const keyring = standInKeychain();
  const old = openPlanStores(paths.legacy, keyring);
  const refs: string[] = [];
  for (const subject of ["kept", "out"]) {
    const { registrationRef } = await old.registrations.register({ issuer: "issuer", subject, clientId: "client", label: "user@example.test" });
    const prior = await old.registrations.session(registrationRef);
    assert.ok(prior);
    assert.ok(await old.registrations.transition(prior, "connected"));
    refs.push(registrationRef);
  }
  const out = await old.registrations.session(refs[1]);
  assert.ok(out && await old.registrations.transition(out, "signed_out"));
  old.close();
  assert.equal(planStoreExists(paths), true);
  assert.deepEqual(planStoreRefs(paths), [refs[0]]);
  assert.equal(existsSync(paths.root), false);
  assert.equal(keyring.items.size, 0);
});
