import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { main, nodeVersions, readPlaces, strayVersions, trackedFiles } from "../scripts/update-node.mjs";
import { directoryLinkType } from "./helpers/symlink-fixture.js";

const read = (root, path) => readFile(join(root, path), "utf8");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

test("every place names the same Node.js versions", async () => {
  const files = await readPlaces(".", trackedFiles("."));
  assert.deepEqual(strayVersions(files), [], "run npm run node:update, or write a date on a line that is a record");
  const { 24: line24, 26: line26 } = nodeVersions(files);
  for (const path of ["src/cli.js", "web/public/install.sh", "web/public/install.ps1", "web/public/install.cmd"]) {
    assert.ok(files.get(path).includes(line24) && files.get(path).includes(line26), path);
  }
});

// What nodejs.org and Docker Hub answer after a fix for each line. An urgent one is only in an advisory's title.
function published({ releases, advisories, platforms = ["amd64", "arm64"] }) {
  const manifest = (tag) => JSON.stringify({ tag, manifests: platforms.map((architecture) => ({ platform: { os: "linux", architecture } })) });
  const sums = (version) => ["win-x64", "win-arm64", "linux-x64"].map((name) => `${sha256(version + name)}  node-${version}-${name}.zip`).join("\n");
  const calls = [];
  const fetchImpl = async (address) => {
    const url = new URL(address);
    calls.push(url.pathname);
    if (url.pathname === "/dist/index.json") return Response.json(releases);
    if (url.pathname === "/en/feed/vulnerability.xml") {
      return new Response(`<rss><channel>${advisories.map(([slug, title]) => `<item xmlns:dc="x"><title><![CDATA[${title}]]></title><link>https://nodejs.org/en/blog/vulnerability/${slug}</link></item>`).join("")}</channel></rss>`);
    }
    if (url.pathname.endsWith("/SHASUMS256.txt")) return new Response(sums(url.pathname.split("/").at(-2)));
    if (url.hostname === "auth.docker.io") return Response.json({ token: "anonymous" });
    const body = manifest(url.pathname.split("/").at(-1));
    return new Response(body, { headers: { "docker-content-digest": `sha256:${sha256(body)}` } });
  };
  return { calls, fetchImpl, digest: (tag) => `sha256:${sha256(manifest(tag))}`, sum: (version, name) => sha256(version + name) };
}

const release = (version, security = false) => ({ version: `v${version}`, date: "2027-01-13", security });
const known = async () => {
  const files = await readPlaces(".", trackedFiles("."));
  const current = nodeVersions(files);
  const slug = /nodejs\.org\/en\/blog\/vulnerability\/([a-z0-9-]+)/u.exec(files.get("docs/maintenance.md"))[1];
  return { current, releases: Object.values(current).map((version) => release(version, true)), advisories: [[slug, "Known"]] };
};
const run = async (argv, options) => {
  const lines = [];
  const code = await main(argv, { log: (line) => lines.push(line), pause: async () => {}, ...options });
  return { code, text: lines.join("\n") };
};

test("the check is quiet until Node.js publishes a fix, and a lost connection is not an answer", async () => {
  const { releases, advisories } = await known();
  const ordinary = published({ releases: [release("24.98.0"), ...releases], advisories });
  assert.equal((await run(["--check"], { fetchImpl: ordinary.fetchImpl })).code, 0, "a release without a security fix");

  const flagged = published({ releases: [release("24.98.0", true), ...releases], advisories });
  const found = await run(["--check"], { fetchImpl: flagged.fetchImpl });
  assert.equal(found.code, 1);
  for (const text of ["Node.js 24: 24.98.0", "npm run node:update"]) assert.ok(found.text.includes(text), found.text);

  const announced = published({ releases, advisories: [["january-2027-security-releases", "January 2027 Security Releases"], ...advisories] });
  const early = await run(["--check"], { fetchImpl: announced.fetchImpl });
  assert.equal(early.code, 1);
  assert.match(early.text, /blog\/vulnerability\/january-2027-security-releases/u);

  let tries = 0;
  const offline = async () => { tries += 1; throw new TypeError("fetch failed"); };
  await assert.rejects(run(["--check"], { fetchImpl: offline }), /fetch failed/u);
  assert.ok(tries > 1, "a lost connection is tried again");
});

test("one command raises every place, and keeps what earlier releases were built on", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "relmio-node-update-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = trackedFiles(".");
  for (const path of paths) await cp(path, join(root, path));
  await symlink(resolve("node_modules"), join(root, "node_modules"), directoryLinkType);

  const { current, releases, advisories } = await known();
  const next = { 22: "22.98.1", 24: "24.98.0", 26: "26.97.3" };
  const node = published({
    releases: [release("26.99.0"), release(next[26]), release(next[24], true), release(next[22], true), ...releases],
    advisories: [["january-2027-urgent-fix", `Node.js ${next[26]} fixes a critical vulnerability`], ...advisories],
  });
  const { code, text } = await run([], { root, paths, fetchImpl: node.fetchImpl });
  assert.equal(code, 0, text);

  const files = await readPlaces(root, paths);
  assert.deepEqual(nodeVersions(files), next, "a newer release without a fix is not required");
  assert.deepEqual(strayVersions(files), []);
  assert.equal(JSON.parse(files.get("package.json")).engines.node, `^${next[24]} || ^${next[26]}`);
  const { isPatchedNodeRuntime } = await import(pathToFileURL(join(root, "src/cli.js")));
  assert.deepEqual([current[24], next[24], current[26], next[26], next[22]].map(isPatchedNodeRuntime), [false, true, false, true, false]);

  const cmd = files.get("web/public/install.cmd");
  for (const name of ["win-x64", "win-arm64"]) assert.ok(cmd.includes(node.sum(`v${next[24]}`, name)), name);
  const { NODE_22_IMAGE, NODE_24_IMAGE, PREVIOUS_RELEASES } = await import(pathToFileURL(join(root, "src/domain/local-endpoints.js")));
  assert.equal(NODE_24_IMAGE, `node:${next[24]}-bookworm-slim@${node.digest(`${next[24]}-bookworm-slim`)}`);
  assert.equal(NODE_22_IMAGE, `node:${next[22]}-bookworm-slim@${node.digest(`${next[22]}-bookworm-slim`)}`);
  assert.ok(files.get("src/templates/claude-companion/Dockerfile").includes(`FROM ${NODE_24_IMAGE}\n`));

  // Installed connections keep the base they were built on and are offered a security update.
  const { PREVIOUS_RELEASES: before } = await import("../src/domain/local-endpoints.js");
  assert.deepEqual(PREVIOUS_RELEASES.map((entry) => entry.grokBaseImage), before.map((entry) => entry.grokBaseImage));
  assert.ok(PREVIOUS_RELEASES.every((entry) => entry.securityRebuild.includes("node-base")));
  assert.equal(await read(root, "CHANGELOG.md"), await read(".", "CHANGELOG.md"));
  // The query loads the file again, as the command left it.
  const { GENERATED_FILE_SHA256, generatedFileDigests } = await import(`${pathToFileURL(join(root, "test/fixtures/generated-files.mjs"))}?updated`);
  assert.deepEqual(await generatedFileDigests(), GENERATED_FILE_SHA256);

  assert.equal((await run(["--check"], { root, paths, fetchImpl: node.fetchImpl })).code, 0, "nothing is left to do");
});

test("nothing changes before Docker has the new image for both kinds of computer, or for a version that does not exist", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "relmio-node-update-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = trackedFiles(".").filter((path) => ["package.json", "docs/maintenance.md", "src/domain/local-endpoints.js", "web/public/install.cmd"].includes(path));
  for (const path of paths) await cp(path, join(root, path));
  const { releases, advisories } = await known();
  const early = published({ releases: [release("24.98.0", true), ...releases], advisories, platforms: ["amd64"] });
  await assert.rejects(run([], { root, paths, fetchImpl: early.fetchImpl }), ({ message }) => message.includes("not published node:24.98.0-bookworm-slim"));
  const ready = published({ releases: [release("24.98.0"), ...releases], advisories });
  await assert.rejects(run(["24.97.0"], { root, paths, fetchImpl: ready.fetchImpl }), ({ message }) => message.startsWith("24.97.0 is not"));
  for (const path of paths) assert.equal(await read(root, path), await read(".", path), path);

  // An advisory without a release yet: it counts as read, and the release is asked for once it is out.
  const link = ["january-2027-security-releases", "January 2027 Security Releases"];
  const announced = published({ releases, advisories: [link, ...advisories] });
  const unreleased = await run([], { root, paths, fetchImpl: announced.fetchImpl });
  assert.ok(unreleased.code === 0 && unreleased.text.includes("No version was raised"), unreleased.text);
  assert.equal((await run(["--check"], { root, paths, fetchImpl: announced.fetchImpl })).code, 0);
  const out = published({ releases: [release("24.98.0", true), ...releases], advisories: [link, ...advisories] });
  assert.equal((await run(["--check"], { root, paths, fetchImpl: out.fetchImpl })).code, 1);

  // An urgent fix that neither list marks: the person names it.
  assert.equal((await run(["24.98.0"], { root, paths, fetchImpl: ready.fetchImpl })).code, 0);
  assert.equal(nodeVersions(await readPlaces(root, paths))[24], "24.98.0");
});
