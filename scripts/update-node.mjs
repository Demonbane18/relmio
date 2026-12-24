#!/usr/bin/env node
// Keeps the Node.js versions that Relmio accepts, installs and builds on at the newest security fix.
//   npm run node:check                  exits with 1 when Node.js published a fix that Relmio lacks
//   npm run node:update                 changes every place that names a version
//   npm run node:update -- <version>    the same, for a fix that nodejs.org does not mark as one
// docs/maintenance.md describes the whole update.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const GUIDE = "docs/maintenance.md";
const IMAGES = "src/domain/local-endpoints.js";
const INSTALLER = "web/public/install.cmd";
const DIGESTS = "test/fixtures/generated-files.mjs";
const ADVISORY = /https:\/\/nodejs\.org\/en\/blog\/vulnerability\/[a-z0-9-]+/u;
// Node.js 22 is only the base of the Grok images. Ubuntu's 24.04.1 has a zero that Node.js never writes.
const VERSION = /(?<![\d.])(22|24|26)\.(?:0|[1-9]\d*)\.\d+(?!\.?\d)/gu;

// A record keeps the version it was written with: a file or a line with a date, the changelog, and
// what an earlier release was built on. The website's docs are generated, its packages count differently.
const RECORD_LINE = /\b\d{4}-\d{2}-\d{2}\b|^\s*\["\d+\.\d+\.\d+", "node:/u;
const isPlace = (path) => !/\d{4}-\d{2}-\d{2}/u.test(path) && !path.startsWith("test/fixtures/claude-v") &&
  !path.startsWith("web/app/docs/generated-") &&
  !["CHANGELOG.md", "MAC-HANDOFF.md", "web/package.json", "web/package-lock.json"].includes(path);

export const trackedFiles = (root) =>
  execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);

export async function readPlaces(root, paths) {
  const files = new Map();
  for (const path of paths.filter(isPlace)) {
    const text = await readFile(join(root, path), "utf8");
    if (!text.includes("\0")) files.set(path, text);
  }
  return files;
}

export function nodeVersions(files) {
  const [, line24, line26] = /"node": "\^(24\.\d+\.\d+) \|\| \^(26\.\d+\.\d+)"/u.exec(files.get("package.json"));
  const [, line22] = /NODE_22_IMAGE = "node:(22\.\d+\.\d+)-/u.exec(files.get(IMAGES));
  return { 22: line22, 24: line24, 26: line26 };
}

// What the update would leave behind: another version, or the current one with the dots escaped for a
// regular expression. Tests name older versions on purpose.
export function strayVersions(files) {
  const current = nodeVersions(files);
  const escaped = Object.values(current).map((version) => version.replaceAll(".", "\\."));
  return [...files].flatMap(([path, text]) => text.split("\n").flatMap((line, index) => [
    ...(RECORD_LINE.test(line) || path.startsWith("test/") ? []
      : [...line.matchAll(VERSION)].filter(([version, major]) => version !== current[major]).map(([version]) => version)),
    ...escaped.filter((version) => line.includes(version)),
  ].map((version) => `${path}:${index + 1} names ${version}`)));
}

const newer = (a, b) => a.split(".").map(Number).map((part, index) => part - Number(b.split(".")[index])).find(Boolean) > 0;
const majorOf = (version) => version.split(".")[0];

// The newest fix of each line: a release that is marked as a security release, or that an advisory names
// in its title. The list of releases does not mark every urgent fix, such as the one of December 17, 2026.
function newestFixes(current, releases, advisories) {
  const named = advisories.flatMap(({ title }) => title.match(VERSION) ?? []);
  const fixes = { ...current };
  for (const { version, security } of releases) {
    const release = version.slice(1);
    if ((security || named.includes(release)) && fixes[majorOf(release)] && newer(release, fixes[majorOf(release)])) {
      fixes[majorOf(release)] = release;
    }
  }
  return fixes;
}

// Change only complete strings on lines that are not records.
function raise(files, current, next, swaps, [read, newest]) {
  const changed = new Map();
  for (const [path, text] of files) {
    let result = text.split("\n").map((line) => RECORD_LINE.test(line) ? line
      : swaps.reduce((value, [from, to]) => value.replaceAll(from, to),
        line.replace(VERSION, (version, major) => version === current[major] ? next[major] : version))).join("\n");
    if (path === GUIDE) result = result.replaceAll(read, newest);
    // What earlier releases built on Node.js 24 needs a rebuild once that image has a new base. Status reads
    // these reasons for Codex only; a Grok image is compared with its own Dockerfile.
    if (path === IMAGES && current[24] !== next[24]) {
      result = result.replace(/^(\s*\["\d+\.\d+\.\d+", "node:[^"]+", \[)(?!"node-base")([^\]]*)/gmu,
        (_line, start, reasons) => `${start}"node-base"${reasons && ", "}${reasons}`);
    }
    if (result !== text) changed.set(path, result);
  }
  return changed;
}

export async function main(argv, { root = fileURLToPath(new URL("..", import.meta.url)), paths = trackedFiles(root),
  fetchImpl = fetch, log = console.log, pause = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  // Some networks lose part of all new connections.
  const get = async (url, { headers, optional = false } = {}) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20_000) });
        const body = await response.text();
        if (response.ok) return { body, headers: response.headers };
        if (optional && response.status === 404) return null;
        throw new Error(`${url} answered ${response.status}.`);
      } catch (error) {
        if (attempt === 8) throw error;
        await pause(500 * attempt);
      }
    }
  };
  const files = await readPlaces(root, paths);
  const strays = strayVersions(files);
  if (strays.length > 0) throw new Error(`These places name another Node.js version than package.json. Undo an unfinished update or correct them first:\n${strays.join("\n")}`);
  const current = nodeVersions(files);
  // These strings end up in installers and workflows, so nothing but a plain version is taken.
  const releases = JSON.parse((await get("https://nodejs.org/dist/index.json")).body)
    .filter(({ version }) => /^v\d+\.\d+\.\d+$/u.test(version));
  if (!Object.values(current).every((version) => releases.some((release) => release.version === `v${version}`))) {
    throw new Error("The list of releases on nodejs.org could not be read.");
  }
  const advisories = (await get("https://nodejs.org/en/feed/vulnerability.xml")).body.split("<item").slice(1)
    .map((item) => ({ title: /<title><!\[CDATA\[(.*?)\]\]>/u.exec(item)[1], link: ADVISORY.exec(item)[0] }));
  const [newest] = advisories;
  const next = newestFixes(current, releases, advisories);
  for (const version of argv.filter((argument) => argument !== "--check")) {
    if (!releases.some((release) => release.version === `v${version}`) || !current[majorOf(version)] ||
        newer(current[majorOf(version)], version)) {
      throw new Error(`${version} is not a Node.js 22, 24 or 26 release that is newer than Relmio's.`);
    }
    if (newer(version, next[majorOf(version)])) next[majorOf(version)] = version;
  }
  const raised = Object.keys(next).filter((major) => next[major] !== current[major]);
  const [read] = ADVISORY.exec(files.get(GUIDE));

  if (raised.length === 0 && newest.link === read) {
    log(`Relmio has the newest Node.js security fixes: ${Object.values(current).join(", ")}.`);
    return 0;
  }
  const facts = [...raised.map((major) => `- Node.js ${major}: ${next[major]} (Relmio has ${current[major]})`),
    `- Newest advisory: ${newest.link}`].join("\n");
  if (argv.includes("--check")) {
    // The first line is the title of the issue that the workflow opens.
    log(raised.length > 0 ? `Node.js security fix: ${raised.map((major) => next[major]).join(", ")}`
      : `Node.js announced a security fix: ${newest.link.split("/").at(-1)}`);
    log(`\n${facts}\n\nRead the advisory, then run \`npm run node:update\`. ${GUIDE} describes the next steps.`);
    return 1;
  }

  // Everything is fetched and checked before the first file changes.
  const swaps = [];
  for (const major of raised.filter((line) => line !== "26")) {
    const tag = `${next[major]}-bookworm-slim`;
    const { token } = JSON.parse((await get("https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull")).body);
    const image = await get(`https://registry-1.docker.io/v2/library/node/manifests/${tag}`,
      { optional: true, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.oci.image.index.v1+json" } });
    const platforms = image ? JSON.parse(image.body).manifests?.map(({ platform }) => `${platform.os}/${platform.architecture}`) ?? [] : [];
    if (!["linux/amd64", "linux/arm64"].every((platform) => platforms.includes(platform))) {
      throw new Error(`Docker Hub has not published node:${tag} for Intel and Arm yet. Nothing was changed. Try again later.`);
    }
    const digest = `sha256:${createHash("sha256").update(image.body).digest("hex")}`;
    if (image.headers.get("docker-content-digest") !== digest) throw new Error(`The digest of node:${tag} does not match. Nothing was changed.`);
    swaps.push([new RegExp(`NODE_${major}_IMAGE = "node:[^@]+@(sha256:[a-f0-9]{64})"`, "u").exec(files.get(IMAGES))[1], digest]);
  }
  if (raised.includes("24")) {
    const { body } = await get(`https://nodejs.org/dist/v${next[24]}/SHASUMS256.txt`);
    for (const architecture of ["x64", "arm64"]) {
      const sum = new RegExp(`^([a-f0-9]{64})  node-v${next[24].replaceAll(".", "\\.")}-win-${architecture}\\.zip$`, "mu").exec(body);
      if (!sum) throw new Error(`nodejs.org lists no checksum for the Windows ${architecture} archive. Nothing was changed.`);
      swaps.push([new RegExp(`"${architecture}" set "RELMIO_EXPECTED_CHECKSUM=([a-f0-9]{64})"`, "u").exec(files.get(INSTALLER))[1], sum[1]]);
    }
  }

  const changed = raise(files, current, next, swaps, [read, newest.link]);
  for (const [path, text] of changed) await writeFile(join(root, path), text);
  if (paths.includes(DIGESTS)) {
    const { GENERATED_FILE_SHA256, generatedFileDigests } = await import(pathToFileURL(join(root, DIGESTS)));
    let text = await readFile(join(root, DIGESTS), "utf8");
    // Only a Dockerfile names Node.js. Any other difference still needs its own review.
    for (const [name, digest] of Object.entries(await generatedFileDigests())) {
      if (name.includes("Dockerfile")) text = text.replaceAll(GENERATED_FILE_SHA256[name], digest);
    }
    await writeFile(join(root, DIGESTS), text);
  }
  const docs = existsSync(join(root, "web/node_modules")) &&
    spawnSync(process.execPath, ["scripts/generate-docs.mjs"], { cwd: join(root, "web") }).status === 0;
  log(`${facts}\n\nChanged ${changed.size} files.${docs ? "" : " Now run `npm ci --ignore-scripts` and `npm run docs:generate` in web."}`);
  log(raised.length > 0
    ? `Next: read ${newest.link}, add a line to CHANGELOG.md, run \`npm run check\` and publish a release.`
    : "No version was raised: nodejs.org marks no newer release of these lines as a security fix. If the advisory names one, run `npm run node:update -- <version>`.");
  return 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
