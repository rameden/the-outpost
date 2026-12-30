// The public site as scripts/site.sh would put it up, without putting it up: `site.sh stage <folder>`
// writes the folder a deploy uploads and stops. Held here: what's in that folder (the three pages
// and the Parts Catalog, and beside them exactly the fonts, screenshots and films the pages name),
// that every link in it lands on a file that's there, that a file a page names and the repo
// doesn't have stops it, and that staging asks AWS for nothing. And the edge of infra/site.yaml,
// read from the template: which file each address is answered with, and that a font may be read
// from any origin.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SITE_FILMS, SITE_FONTS } from "../../src/services/outposts/site-files.service.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const SCRIPT = join(ROOT, "scripts", "site.sh");

// A folder with an `aws` in it that only leaves word it was called: on the PATH ahead of any real
// one, so a test can't reach an account, and can say staging never tried.
function noAws(t: { after(fn: () => void): void }) {
  const bin = mkdtempSync(join(tmpdir(), "site-deploy-bin-")), called = join(bin, "called");
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, "aws"), `#!/bin/sh\necho "$@" >> "${called}"\nexit 1\n`);
  chmodSync(join(bin, "aws"), 0o755);
  return { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, called: () => existsSync(called) };
}

// Every file under a folder, as the address it would have.
const under = (dir: string, at = ""): string[] => readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? under(dir, `${at}${e.name}/`) : [`${at}${e.name}`])).sort();

// The viewer-request function of the stack, as CloudFront runs it: the code between
// "FunctionCode: !Sub |" and the next resource, with the one name CloudFormation fills in.
const template = readFileSync(join(ROOT, "infra", "site.yaml"), "utf8");
const edge = (() => {
  const code = /FunctionCode: !Sub \|\n((?: {8}.*\n|\n)+)/.exec(template)![1].replaceAll("${DomainName}", "outpostmae.app");
  const handler = new Function(`${code}; return handler;`)() as (event: unknown) => { uri?: string; statusCode?: number; headers?: { location: { value: string } } };
  return (address: string) => {
    const url = new URL(address);
    const querystring = Object.fromEntries([...url.searchParams].map(([k, v]) => [k, { value: v }]));
    const out = handler({ request: { uri: url.pathname, querystring, headers: { host: { value: url.host } } } });
    return out.statusCode ? `${out.statusCode} ${out.headers!.location.value}` : out.uri!;
  };
})();
// The file an address is answered with, once the edge has had it: "/" is the root object.
const answered = (pathname: string) => { const uri = edge(`https://outpostmae.app${pathname}`); return uri === "/" ? "index.html" : uri.slice(1); };

test("staging writes the whole site and nothing else, with no AWS: the pages, and exactly what they name", (t) => {
  const out = mkdtempSync(join(tmpdir(), "site-deploy-")), aws = noAws(t);
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const staged = join(out, "site");
  const run = spawnSync("bash", [SCRIPT, "stage", staged], { env: aws.env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(aws.called(), false, "staging asked AWS for nothing");
  const files = under(staged);
  assert.deepEqual(run.stdout.trim().split("\n").slice(0, -1), files, "it lists what it staged");
  assert.match(run.stdout, /Staged in .*: \d+ files, \d+ KB\. Nothing was uploaded\./);

  const page = (name: string) => readFileSync(join(staged, name), "utf8");
  const pages = { "index.html": page("index.html"), "about.html": page("about.html"), "films.html": page("films.html") };
  // What the three pages name, by folder.
  const named = (kind: string, ext: string, from: string[]) => [...new Set(from.flatMap((html) => [...html.matchAll(new RegExp(`(?<![a-z0-9.-])${kind}/([a-z0-9-]+\\.${ext})`, "g"))].map((m) => m[1])))].sort();
  const shots = named("shots", "webp", Object.values(pages));
  assert.ok(shots.length >= 60 && shots.every((name) => /-(?:light|dark)\.webp$/.test(name)));
  assert.deepEqual(files, [
    "about.html", "brand/favicon.svg", "films.html",
    ...[...SITE_FILMS].sort().map((name) => `films/${name}`),
    ...[...SITE_FONTS].sort().map((name) => `fonts/${name}`),
    "index.html", "og.png", "parts.html", "robots.txt",
    ...shots.map((name) => `shots/${name}`),
  ].sort(), "the three pages, the Parts Catalog, all eight films, the four fonts, the screenshots the pages name and no others, the favicon, og.png and robots.txt");
  // A picture only a doc shows stays in the repo.
  for (const name of ["chart-dark.webp", "orbit-dark.webp"]) assert.ok(existsSync(join(ROOT, "docs/shots", name)) && !files.includes(`shots/${name}`), name);
  // The films ask for the fonts too, and for no font that isn't staged.
  assert.deepEqual(named("fonts", "woff2", [...Object.values(pages), ...SITE_FILMS.map((name) => page(`films/${name}`))]), [...SITE_FONTS].sort());
  // Everything but the pages goes up as it is in the repo.
  for (const name of SITE_FILMS) assert.equal(page(`films/${name}`), readFileSync(join(ROOT, "docs/films", name), "utf8"), name);
  for (const name of SITE_FONTS) assert.deepEqual(readFileSync(join(staged, "fonts", name)), readFileSync(join(ROOT, "ui/src/styles/fonts", name)), name);
  for (const name of shots) assert.deepEqual(readFileSync(join(staged, "shots", name)), readFileSync(join(ROOT, "docs/shots", name)), name);
  assert.equal(page("robots.txt"), "User-agent: *\nAllow: /\n");

  // The pages' links to each other are the public addresses: the Promo page is /, the Tour /about,
  // the Films page /films. Nothing else of a page is changed.
  const built = (name: string) => readFileSync(join(ROOT, "docs", name), "utf8");
  assert.equal(pages["index.html"], built("landing.html").replaceAll('href="index.html"', 'href="/about"'));
  assert.equal(pages["about.html"], built("index.html").replaceAll('href="films.html', 'href="/films').replaceAll('href="https://outpostmae.app/"', 'href="/"'));
  assert.equal(pages["films.html"], built("films.html").replaceAll('href="index.html"', 'href="/about"').replaceAll('href="https://outpostmae.app/"', 'href="/"'));
  const linksOf = (html: string) => [...html.matchAll(/<(?:a|iframe|img)\b[^>]*?\s(?:href|src)="([^"#][^"]*)"/g)].map((m) => m[1]).filter((to) => !/^https:\/\/github\.com\//.test(to));
  assert.deepEqual([...new Set(linksOf(pages["index.html"]).filter((to) => !to.startsWith("shots/")))], ["/about", "films/ground-to-sky.html?embed", "films/ground-to-sky.html"]);
  assert.deepEqual([...new Set(linksOf(pages["about.html"]).filter((to) => !to.startsWith("shots/")))], ["films/whole-sky.html", "films/constellation.html", "/films#one-ticket", "/films#night-shift", "/films", "/"]);
  assert.deepEqual([...new Set(linksOf(pages["films.html"]).filter((to) => !to.startsWith("shots/") && !to.startsWith("films/")))], ["/about", "/"]);
  for (const html of [...Object.values(pages), page("parts.html")]) assert.doesNotMatch(html, /href="(?:index|landing|films|parts)\.html/, "no link names a file of docs/");
  assert.match(page("parts.html"), /<a data-to="tour" href="\/about">[^]*<a data-to="promo" href="\/">/);

  // Every address a page links, frames or shows on this site is answered with a staged file, from
  // each address the page has, and so is every font the pages and the films ask for.
  const at = { "index.html": "/", "about.html": "/about", "films.html": "/films" } as const;
  for (const [name, html] of Object.entries(pages)) {
    assert.equal(answered(at[name as keyof typeof at]), name);
    const asked = [...linksOf(html), ...[...html.matchAll(/url\((fonts\/[^)]*)\)/g)].map((m) => m[1])];
    assert.ok(asked.length > 6, name);
    for (const to of asked) {
      const url = new URL(to, `https://outpostmae.app${at[name as keyof typeof at]}`);
      assert.equal(url.origin, "https://outpostmae.app", `${name} links ${to}, on this site`);
      assert.ok(files.includes(answered(url.pathname)), `${name}: ${to} is answered with ${answered(url.pathname)}, which is staged`);
      if (url.hash) assert.ok(page(answered(url.pathname)).includes(` id="${url.hash.slice(1)}"`), `${to} lands on a place in the page`);
    }
  }
  for (const name of SITE_FILMS) for (const [, font] of page(`films/${name}`).matchAll(/url\("(\.\.\/fonts\/[^"]*)"\)/g)) assert.ok(files.includes(new URL(font, `https://outpostmae.app/films/${name}`).pathname.slice(1)), `${name}: ${font}`);
  // The picture a shared link unfolds to, by its whole address.
  assert.match(pages["index.html"], /<meta property="og:image" content="https:\/\/outpostmae\.app\/og\.png">/);

  // It won't write over a folder that has something in it.
  const again = spawnSync("bash", [SCRIPT, "stage", staged], { env: aws.env, encoding: "utf8" });
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /isn't empty/);
});

test("a file a page names that isn't there stops the staging, and so the deploy, saying which", (t) => {
  // A copy of the script in a small tree of its own, whose pages name one screenshot, one film and
  // one font that aren't there beside the ones that are.
  const root = mkdtempSync(join(tmpdir(), "site-deploy-missing-")), aws = noAws(t);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "infra", "docs/brand", "docs/shots", "docs/films", "ui/src/styles/fonts"]) mkdirSync(join(root, dir), { recursive: true });
  cpSync(SCRIPT, join(root, "scripts", "site.sh"));
  const put = (name: string, text = "x") => writeFileSync(join(root, name), text);
  put("docs/landing.html", '<a href="index.html">Tour</a><img src="shots/plan-light.webp"><iframe src="films/ground-to-sky.html?embed"></iframe>');
  put("docs/index.html", '<style>@font-face{src:url(fonts/outpost-sans-regular.woff2)}</style><img src="shots/gone-dark.webp"><a href="films.html">Films</a>');
  put("docs/films.html", '<a href="index.html">Tour</a><a href="films/lost.html">Play</a>');
  put("docs/parts.html"); put("docs/brand/favicon.svg"); put("docs/og.png");
  put("docs/shots/plan-light.webp"); put("docs/shots/unused-light.webp");
  put("docs/films/ground-to-sky.html", '<style>@font-face{src:url("../fonts/outpost-mono-regular.woff2")}</style>');
  put("ui/src/styles/fonts/outpost-sans-regular.woff2");
  const stage = (to: string) => spawnSync("bash", [join(root, "scripts", "site.sh"), "stage", join(root, to)], { env: aws.env, encoding: "utf8" });
  const missing = stage("out-1");
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /The pages name files that aren't there\. Nothing was uploaded\./);
  assert.deepEqual(missing.stderr.split("\n").filter((line) => line.startsWith("  ")).map((line) => line.trim()), ["docs/films/lost.html", "docs/shots/gone-dark.webp", "ui/src/styles/fonts/outpost-mono-regular.woff2"]);
  // With those there it stages: what's named, and not the screenshot no page names.
  put("docs/films/lost.html"); put("docs/shots/gone-dark.webp"); put("ui/src/styles/fonts/outpost-mono-regular.woff2");
  const whole = stage("out-2");
  assert.equal(whole.status, 0, whole.stderr);
  assert.deepEqual(under(join(root, "out-2")), ["about.html", "brand/favicon.svg", "films.html", "films/ground-to-sky.html", "films/lost.html", "fonts/outpost-mono-regular.woff2", "fonts/outpost-sans-regular.woff2", "index.html", "og.png", "parts.html", "robots.txt", "shots/gone-dark.webp", "shots/plan-light.webp"]);
  // A page that isn't there stops it too, before anything is written.
  rmSync(join(root, "docs/films.html"));
  const noPage = stage("out-3");
  assert.notEqual(noPage.status, 0);
  assert.match(noPage.stderr, /No file at .*docs\/films\.html/);
  assert.equal(existsSync(join(root, "out-3", "index.html")), false);
  assert.equal(aws.called(), false);
});

test("a deploy stages before it uploads, and uploads each staged file with its type", () => {
  const script = readFileSync(SCRIPT, "utf8");
  const deploy = script.slice(script.indexOf("cmd_deploy() {"), script.indexOf("cmd_status() {"));
  assert.ok(deploy.indexOf('stage "$out"') > 0 && deploy.indexOf('stage "$out"') < deploy.indexOf("aws s3 cp"), "the folder is whole, or the deploy has stopped, before the first upload");
  for (const [glob, type] of [["*.html", "$html"], ["*.woff2", "font/woff2"], ["*.webp", "image/webp"], ["*.svg", "image/svg+xml"], ["*.png", "image/png"], ["robots.txt", "text/plain; charset=utf-8"]]) {
    assert.ok(deploy.includes(`${glob}) put "$f" "${type}"`), `${glob} goes up as ${type}`);
  }
  // Only stage runs without the account; nothing in it, or in what it calls, names the AWS CLI.
  const staging = script.slice(script.indexOf("named() {"), script.indexOf("cmd_deploy() {"));
  assert.doesNotMatch(staging.replace(/^\s*#.*$/gm, ""), /\baws\b|signed_in|stack_exists/);
});

test("the edge answers each address with its file: a page without .html, a film as it is, www and a trailing slash sent on", () => {
  assert.equal(edge("https://outpostmae.app/"), "/");
  assert.equal(edge("https://outpostmae.app/about"), "/about.html");
  assert.equal(edge("https://outpostmae.app/films"), "/films.html");
  assert.equal(edge("https://outpostmae.app/parts"), "/parts.html");
  for (const path of ["/films/whole-sky.html", "/fonts/outpost-sans-regular.woff2", "/shots/plan-light.webp", "/og.png", "/robots.txt", "/brand/favicon.svg", "/index.html"]) assert.equal(edge(`https://outpostmae.app${path}`), path);
  assert.equal(edge("https://outpostmae.app/films/whole-sky.html?embed=reel"), "/films/whole-sky.html");
  // A page's relative links (fonts/…, shots/…, films/…) are right from /about and wrong from
  // /about/, so the slash is taken off by a redirect, never answered in place.
  assert.equal(edge("https://outpostmae.app/about/"), "301 https://outpostmae.app/about");
  assert.equal(edge("https://outpostmae.app/films/"), "301 https://outpostmae.app/films");
  assert.equal(edge("https://outpostmae.app/films//?x=1"), "301 https://outpostmae.app/films?x=1");
  assert.equal(edge("https://www.outpostmae.app/"), "301 https://outpostmae.app/");
  assert.equal(edge("https://www.outpostmae.app/about?from=mail"), "301 https://outpostmae.app/about?from=mail");
  assert.equal(edge("https://www.outpostmae.app/films/"), "301 https://outpostmae.app/films");
});

test("the stack answers a font so any origin may read it, as an outpost does, and everything else as before", () => {
  // One behaviour for /fonts/*, with a policy of its own: the security headers every answer has, and CORS open to all.
  const behaviour = /CacheBehaviors:\n\s+- PathPattern: "\/fonts\/\*"\n(?:\s+.*\n)*?\s+ResponseHeadersPolicyId: !Ref FontHeaders\n/.exec(template);
  assert.ok(behaviour, "the fonts have their own behaviour");
  assert.match(behaviour[0], /FunctionARN: !GetAtt WwwRedirect\.FunctionMetadata\.FunctionARN|ResponseHeadersPolicyId/);
  const policy = template.slice(template.indexOf("  FontHeaders:"), template.indexOf("  Distribution:"));
  assert.match(policy, /Type: AWS::CloudFront::ResponseHeadersPolicy/);
  assert.match(policy, /AccessControlAllowOrigins:\n\s+Items: \["\*"\]/);
  assert.match(policy, /AccessControlAllowCredentials: false/);
  assert.match(policy, /AccessControlAllowMethods:\n\s+Items: \[GET, HEAD\]/);
  assert.match(policy, /OriginOverride: true/);
  for (const header of ["ContentTypeOptions", "FrameOptions", "ReferrerPolicy", "StrictTransportSecurity", "XSSProtection"]) assert.match(policy, new RegExp(`\\n {10}${header}:\\n`), header);
  // Everything else keeps the managed security headers, and says nothing of other origins.
  assert.match(template, /DefaultCacheBehavior:\n(?:\s+.*\n)*?\s+ResponseHeadersPolicyId: 67f7725c-6f97-4210-82d7-5512b31e9d03/);
  assert.equal(template.match(/AccessControlAllowOrigins/g)?.length, 1);
});
