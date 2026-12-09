import { test } from "node:test";
import assert from "node:assert/strict";
import { autologinOf, withAutologin } from "./autologin.ts";

// What Ubuntu ships in /etc/gdm3/custom.conf.
const UBUNTU = `# GDM configuration storage
#
# See /usr/share/gdm/gdm.schemas for a list of available options.

[daemon]
# Uncomment the line below to force the login screen to use Xorg
#WaylandEnable=false

# Enabling automatic login
#  AutomaticLoginEnable = true
#  AutomaticLogin = user1

[security]

[xdmcp]
`;

test("withAutologin: the two keys under [daemon], the commented examples left alone", () => {
  assert.equal(autologinOf(UBUNTU), null);
  const on = withAutologin(UBUNTU, "mae");
  assert.equal(autologinOf(on), "mae");
  assert.match(on, /\[daemon\]\nAutomaticLoginEnable=True\nAutomaticLogin=mae\n# Uncomment/);
  assert.ok(on.includes("#  AutomaticLogin = user1") && on.includes("[xdmcp]"));
  assert.equal(withAutologin(on, "mae"), on); // again: the same
  assert.equal(autologinOf(withAutologin(on, "ops")), "ops");
  assert.equal(withAutologin(on, null), UBUNTU); // off: back as it was
});

test("withAutologin: keys elsewhere or turned off don't count; no [daemon] gets one", () => {
  assert.equal(autologinOf("[daemon]\nAutomaticLoginEnable=false\nAutomaticLogin=mae\n"), null);
  assert.equal(autologinOf("[security]\nAutomaticLoginEnable=true\nAutomaticLogin=mae\n"), null);
  assert.equal(autologinOf("[daemon]\nAutomaticLoginEnable = TRUE\nAutomaticLogin = mae\n"), "mae");
  assert.equal(withAutologin("[security]\n", "mae"), "[security]\n\n[daemon]\nAutomaticLoginEnable=True\nAutomaticLogin=mae\n");
  assert.equal(withAutologin("", "mae"), "[daemon]\nAutomaticLoginEnable=True\nAutomaticLogin=mae\n");
  assert.throws(() => withAutologin(UBUNTU, "mae\nAutomaticLogin=root"));
});
