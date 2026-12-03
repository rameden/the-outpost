// A Linear issue's link is read as that issue, the way a Figma link is read as its design: in a
// message, an attached link and a ticket's own text. Anything else on linear.app is left alone.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { linearLines, linearLinksIn, linkSections, parseLinearLink } from "./linearlinks.ts";

const LINK = "https://linear.app/acme/issue/ENG-123/dark-mode-flickers";

test("an issue's link is that issue; a project, a view or another site isn't", () => {
  assert.deepEqual(parseLinearLink(LINK), { url: LINK, workspace: "acme", key: "ENG-123" });
  assert.equal(parseLinearLink("https://linear.app/acme/issue/eng-9")?.key, "ENG-9");
  assert.equal(parseLinearLink("https://linear.app/acme/project/themes-1a2b3c"), null);
  assert.equal(parseLinearLink("https://linear.app/acme/view/mine"), null);
  assert.equal(parseLinearLink("http://linear.app/acme/issue/ENG-1"), null, "not over https");
  assert.equal(parseLinearLink("https://linear.app.evil.com/acme/issue/ENG-1"), null);
  assert.equal(parseLinearLink("https://linear.app/acme/issue/not-a-key"), null);
});

test("the links in a text: each issue once, in order, without the full stop after it", () => {
  const found = linearLinksIn(`Fix ${LINK}. Same as ${LINK}?query, and see https://linear.app/acme/issue/ENG-7.`);
  assert.deepEqual(found.map((l) => l.key), ["ENG-123", "ENG-7"]);
  assert.equal(found[1].url, "https://linear.app/acme/issue/ENG-7");
  assert.deepEqual(linearLines(`see ${LINK}`), [`- Linear issue ENG-123 (${LINK}). Read it with the linear tool: {action: "get", key: "ENG-123"}.`]);
});

test("a ticket's links come out as sections of their own, leaving out the ticket itself", () => {
  const body = `# ENG-123: Flicker\n${LINK}\nBlocked by https://linear.app/acme/issue/ENG-2 and the design https://www.figma.com/design/AbCdEf0123456789/App?node-id=1-2`;
  const out = linkSections(body, "eng-123");
  assert.match(out, /^## Figma designs\n- Figma design: file AbCdEf0123456789, node 1:2/);
  assert.match(out, /\n\n## Linear issues\n- Linear issue ENG-2 \(https:\/\/linear\.app\/acme\/issue\/ENG-2\)/);
  assert.doesNotMatch(out, /ENG-123/);
  assert.equal(linkSections("nothing linked here"), "");
});

test("a message with a Linear link tells the crew to read the issue, not fetch the page", async () => {
  const { buildRequest } = await import("../services/run/attachments.service.ts");
  const { rl } = await import("../tools/tools.tool.ts");
  after(() => rl.close());
  const typed = buildRequest(`Fix this: ${LINK}`).content as string;
  assert.match(typed, /Attachments from the user:\n- Linear issue ENG-123 .*\{action: "get", key: "ENG-123"\}/);
  const attached = buildRequest("Fix this", [{ kind: "url", name: "issue", url: LINK } as any]).content as string;
  assert.match(attached, /- Linear issue ENG-123/);
  assert.doesNotMatch(attached, /web_fetch/);
});
