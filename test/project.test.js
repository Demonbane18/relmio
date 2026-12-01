import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const maximumReadmeImageDimension = 10_000;

function assertMetadataFreeReadmePng(image, name) {
  assert.ok(image.length >= 33, `${name} is too short to be a PNG`);
  assert.deepEqual([...image.subarray(0, 8)], pngSignature, `${name} signature`);
  assert.equal(image.readUInt32BE(8), 13, `${name} IHDR length`);
  assert.equal(image.toString("ascii", 12, 16), "IHDR", `${name} IHDR type`);

  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  assert.ok(
    width >= 1 && width <= maximumReadmeImageDimension,
    `${name} has an unreasonable width: ${width}`,
  );
  assert.ok(
    height >= 1 && height <= maximumReadmeImageDimension,
    `${name} has an unreasonable height: ${height}`,
  );

  const chunkTypes = [];
  let offset = 8;
  while (offset < image.length) {
    assert.ok(offset + 12 <= image.length, `${name} has a truncated PNG chunk`);
    const length = image.readUInt32BE(offset);
    const chunkEnd = offset + 12 + length;
    assert.ok(chunkEnd <= image.length, `${name} has an oversized PNG chunk`);
    chunkTypes.push(image.toString("ascii", offset + 4, offset + 8));
    offset = chunkEnd;
  }

  assert.equal(offset, image.length, `${name} PNG length`);
  assert.equal(chunkTypes[0], "IHDR", `${name} first PNG chunk`);
  assert.equal(chunkTypes.at(-1), "IEND", `${name} final PNG chunk`);
  assert.ok(
    chunkTypes.every((type) => ["IHDR", "IDAT", "IEND"].includes(type)),
    `${name} has unexpected PNG metadata chunks: ${chunkTypes.join(", ")}`,
  );
}

test("project pins the reviewed SSH dependency and Node runtime", async () => {
  const [packageContents, license, notice] = await Promise.all([
    readFile("package.json", "utf8"),
    readFile("LICENSE", "utf8"),
    readFile("NOTICE", "utf8"),
  ]);
  const packageJson = JSON.parse(packageContents);

  assert.equal(packageJson.engines.node, ">=24");
  assert.equal(packageJson.packageManager, "npm@10.9.8");
  assert.equal(packageJson.dependencies.ssh2, "1.17.0");
  assert.equal(packageJson.name, "relmio");
  assert.equal(packageJson.bin.relmio, "src/cli.js");
  assert.equal(packageJson.bin.planrelay, "src/legacy-vps-cli.js");
  assert.equal(
    packageJson.bin["n8n-openai-oauth-setup"],
    "src/legacy-vps-cli.js",
  );
  assert.equal(packageJson.private, undefined);
  assert.equal(packageJson.license, "Apache-2.0");
  assert.match(license, /Apache License/u);
  assert.doesNotMatch(license, /^MIT License$/mu);
  assert.match(license, /3\. Grant of Patent License\./u);
  assert.match(notice, /Evan Zhou and OpenAI OAuth contributors/u);
  assert.match(notice, /github\.com\/EvanZhouDev\/openai-oauth/u);
  assert.equal(
    packageJson.repository.url,
    "git+https://github.com/Demonbane18/relmio.git",
  );
  assert.equal(
    packageJson.bugs.url,
    "https://github.com/Demonbane18/relmio/issues",
  );
  assert.equal(packageJson.homepage, "https://relmio.jpfusin.tech/");
});

test("hosted web keeps the former Vercel hostname as a permanent redirect", async () => {
  const vercelConfig = JSON.parse(await readFile("web/vercel.json", "utf8"));

  assert.deepEqual(vercelConfig.redirects, [
    {
      source: "/",
      has: [{ type: "host", value: "relmio.vercel.app" }],
      destination: "https://relmio.jpfusin.tech/",
      permanent: true,
    },
    {
      source: "/:path*",
      has: [{ type: "host", value: "relmio.vercel.app" }],
      destination: "https://relmio.jpfusin.tech/:path*",
      permanent: true,
    },
  ]);
});

test("double-click launchers only install local dependencies and start the wizard", async () => {
  const launchers = await Promise.all([
    readFile("Start Wizard.command", "utf8"),
    readFile("Start Wizard.bat", "utf8"),
  ]);

  for (const launcher of launchers) {
    assert.match(launcher, /versions\.node|node -p/);
    assert.match(launcher, />= 24|GEQ 24/);
    assert.match(launcher, /npm ci --ignore-scripts/);
    assert.match(launcher, /npm start/);
    assert.doesNotMatch(launcher, /node_modules[\\/]ssh2/u);
    assert.doesNotMatch(
      launcher,
      /\bdocker\b|\bssh\b|\bn8n\b.*(?:restart|stop|rm|up|build)/i,
    );
  }
});

test("Windows launcher leaves the caller's directory only after a successful open", async () => {
  const launcher = await readFile("Start Wizard.bat", "utf8");
  const finish = launcher.indexOf(":finish");

  assert.match(launcher, /pushd "%~dp0"/u);
  assert.doesNotMatch(launcher, /cd \/d "%~dp0"/u);
  assert.match(launcher, /Could not open the wizard folder\./u);
  assert.ok(finish > launcher.indexOf('pushd "%~dp0"'));
  assert.ok(launcher.indexOf("popd", finish) > finish);
  assert.equal(launcher.slice(0, finish).match(/exit \/b/gu)?.length, 1);
  assert.equal(launcher.slice(finish).match(/exit \/b/gu)?.length, 1);
});

test("launcher dependency check rejects a missing or different direct dependency", async (t) => {
  const [command, bat, packageText] = await Promise.all([
    readFile("Start Wizard.command", "utf8"),
    readFile("Start Wizard.bat", "utf8"),
    readFile("package.json", "utf8"),
  ]);
  const script = command.match(/node -e "([^"]+)"/u)?.[1];
  assert.equal(bat.match(/node -e "([^"]+)"/u)?.[1], script);
  const root = await mkdtemp(join(tmpdir(), "relmio-launcher-deps-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dependencies = JSON.parse(packageText).dependencies;
  await writeFile(join(root, "package.json"), JSON.stringify({ dependencies }));
  const run = () => execFileAsync(process.execPath, ["-e", script], { cwd: root });

  await assert.rejects(run());
  for (const name of Object.keys(dependencies)) {
    const directory = join(root, "node_modules", name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "package.json"), JSON.stringify({ version: "0.0.0" }));
  }
  await assert.rejects(run());
  for (const [name, version] of Object.entries(dependencies)) {
    await writeFile(
      join(root, "node_modules", name, "package.json"),
      JSON.stringify({ version }),
    );
  }
  await run();
});

test("shared ignore policy excludes local maintainer artifacts", async () => {
  const gitignore = await readFile(".gitignore", "utf8");

  assert.match(gitignore, /^\.codex-local-context\.md$/mu);
  assert.match(gitignore, /^graphify-out\/$/mu);
  assert.match(gitignore, /^\.release\/$/mu);
});


test("CI pins reviewed actions and the repository npm version", async () => {
  const workflow = await readFile(".github/workflows/ci.yml", "utf8");

  assert.match(
    workflow,
    /actions\/checkout@d23441a48e516b6c34aea4fa41551a30e30af803/u,
  );
  assert.match(workflow, /persist-credentials: false/u);
  assert.match(
    workflow,
    /actions\/setup-node@820762786026740c76f36085b0efc47a31fe5020/u,
  );
  assert.match(workflow, /npm install --global --ignore-scripts npm@10\.9\.8/u);
  assert.match(workflow, /test "\$\(npm --version\)" = "10\.9\.8"/u);
  const setupNodeSteps = workflow.match(/uses: actions\/setup-node@/gu) ?? [];
  assert.ok(setupNodeSteps.length > 0);
  assert.equal((workflow.match(/node-version: "24"/gu) ?? []).length, setupNodeSteps.length);
  const actionReferences = [...workflow.matchAll(/uses:\s+[^\s@]+@([^\s#]+)/gu)];
  for (const [, reference] of actionReferences) {
    assert.match(reference, /^[a-f0-9]{40}$/u);
  }
});

test("trusted publishing uses short-lived GitHub OIDC credentials", async () => {
  const [workflow, maintainerGuide] = await Promise.all([
    readFile(".github/workflows/publish.yml", "utf8"),
    readFile("docs/npm-publish.md", "utf8"),
  ]);

  assert.match(workflow, /release:\s*\n\s+types:\s*\n\s+- published/u);
  assert.match(workflow, /contents: read/u);
  assert.match(workflow, /id-token: write/u);
  assert.match(workflow, /environment: npm/u);
  assert.match(workflow, /node-version: "24\.21\.0"/u);
  assert.match(workflow, /npm@11\.13\.0/u);
  assert.match(workflow, /npm run package:build -- \.release/u);
  assert.match(workflow, /npm publish/u);
  assert.match(workflow, /package-managers:[\s\S]*needs:[\s\S]*- publish/u);
  assert.match(workflow, /uses: \.\/\.github\/workflows\/package-manager-candidates\.yml/u);
  assert.doesNotMatch(workflow, /NODE_AUTH_TOKEN|NPM_TOKEN|_authToken/u);
  assert.match(maintainerGuide, /GitHub OIDC/u);
  assert.match(maintainerGuide, /Never run `npm publish` locally/u);
  assert.doesNotMatch(
    maintainerGuide,
    /NPM_CREATE_ACCESS_TOKEN|NODE_AUTH_TOKEN|NPM_TOKEN|_authToken|^npm (?:login|whoami|publish)\b/mu,
  );
});

test("release workflows reject npm bytes that differ from the reviewed tarball", {
  skip: process.platform === "win32" && "The integrity steps use Bash on Ubuntu.",
}, async (t) => {
  const [publish, packageManagers] = await Promise.all([
    readFile(".github/workflows/publish.yml", "utf8"),
    readFile(".github/workflows/package-manager-candidates.yml", "utf8"),
  ]);
  const bashBody = (workflow, marker) => {
    const step = workflow.split(/^      - /mu).find((part) => part.includes(marker));
    const body = step?.match(/^        run: \|\r?\n((?: {10}[^\r\n]*\r?\n)+)/mu)?.[1];
    assert.ok(body);
    return body;
  };
  const registry = bashBody(publish, "id: registry");
  const homebrew = bashBody(packageManagers, "EXPECTED_INTEGRITY:");
  const root = await mkdtemp(join(tmpdir(), "relmio-release-integrity-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, ".release"));
  const built = join(root, ".release", "relmio-1.2.3.tgz");
  const reviewed = "reviewed package bytes";
  const integrityOf = (bytes) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  const env = {
    ...process.env,
    BASH_ENV: "",
    GITHUB_OUTPUT: join(root, "outputs"),
    EXPECTED_INTEGRITY: integrityOf(reviewed),
  };
  await writeFile(join(root, "package.json"), '{"version":"1.2.3"}');
  await writeFile(built, reviewed);
  const run = (script, extra) => execFileAsync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    cwd: root, env: { ...env, ...extra }, timeout: 10_000,
  });
  const checkRegistry = (bytes) => run(`
    npm() {
      case "$3" in
        version) printf '1.2.3\\n';;
        dist.integrity) printf '%s\\n' "$REGISTRY_INTEGRITY";;
        *) return 64;;
      esac
    }
    ${registry}`, { REGISTRY_INTEGRITY: integrityOf(bytes) });
  const checkHomebrew = (bytes) => run(`
    curl() { while [ "$#" -gt 1 ]; do shift; done; printf '%s' "$REGISTRY_BYTES" > "$1"; }
    node() {
      case "$1" in
        -p) command node "$@";;
        scripts/generate-package-manager-manifests.js) printf 'formula generated\\n';;
        *) return 64;;
      esac
    }
    ${homebrew}`, { REGISTRY_BYTES: bytes });

  const mismatched = "different package bytes";
  await assert.rejects(checkRegistry(mismatched), { code: 1 });
  await assert.rejects(checkHomebrew(mismatched), { code: 1 });
  await checkRegistry(reviewed);
  assert.match(await readFile(env.GITHUB_OUTPUT, "utf8"), /^published=true$/mu);
  assert.equal((await checkHomebrew(reviewed)).stdout.trim(), "formula generated");
});

test("hosted CMD installer is checked out with Windows line endings", async () => {
  const attributes = await readFile(".gitattributes", "utf8");
  assert.match(attributes, /^web\/public\/install\.cmd text eol=crlf$/mu);
});

test("package-manager workflow builds review artifacts before release publication", async () => {
  const workflow = await readFile(
    ".github/workflows/package-manager-candidates.yml",
    "utf8",
  );

  assert.match(workflow, /pull_request:/u);
  assert.match(workflow, /workflow_call:[\s\S]*release_tag:/u);
  assert.match(workflow, /permissions:\s*\n\s+contents: read/u);
  const wingetValidation = workflow.match(/^\s*winget validate [^\r\n]+$/mu);
  assert.ok(wingetValidation, "expected WinGet validation command");
  assert.equal(
    wingetValidation[0].trim(),
    String.raw`winget validate --disable-interactivity --ignore-warnings ".package-manager\candidates\winget-pkgs\manifests\d\Demonbane18\Relmio\$version"`,
  );
  assert.match(workflow, /relmio\.exe"\) --version/u);
  assert.match(workflow, /RedirectStandardOutput = \$true[\s\S]*?needs an interactive terminal/u);
  assert.match(workflow, /RequiredVersion \$moduleVersion/u);
  assert.match(workflow, /moduleVersion = "1\.12\.440"/u);
  const checksumMatchInvocation = workflow.match(
    /\[regex\]::Match\(([\s\S]*?)\n\s*\)/u,
  );
  assert.ok(checksumMatchInvocation, "expected checksum regex invocation");
  assert.doesNotMatch(
    checksumMatchInvocation[1],
    /,\s*$/u,
    "PowerShell multiline calls must not have a trailing comma",
  );
  const windowsArtifactUpload = workflow.match(
    /name: Seal reviewed package-manager candidates[\s\S]*?(?=\n\s+- name: Validate generated WinGet manifests)/u,
  );
  assert.ok(windowsArtifactUpload, "expected Windows artifact upload block");
  assert.match(
    windowsArtifactUpload[0],
    /path:\s*\|[\s\S]*?\.package-manager\/candidates\/[\s\S]*?include-hidden-files:\s*true/u,
  );
  const homebrewArtifactUpload = workflow.match(
    /name: Upload the registry-derived formula candidate[\s\S]*?(?=\n\s+publish-release-assets:)/u,
  );
  assert.ok(homebrewArtifactUpload, "expected Homebrew artifact upload block");
  assert.match(
    homebrewArtifactUpload[0],
    /path:\s+\.homebrew-release-candidate\/homebrew-tap\/Formula\/relmio\.rb[\s\S]*?include-hidden-files:\s*true/u,
  );
  assert.ok(
    workflow.indexOf("Seal reviewed package-manager candidates") <
      workflow.indexOf("Install-Module -Name Microsoft.WinGet.Client"),
  );
  assert.match(workflow, /registry\.npmjs\.org\/relmio\/-\/\$\{tarball\}/u);
  assert.match(workflow, /publish-release-assets:[\s\S]*contents: write/u);
  assert.match(workflow, /gh release upload/u);
  assert.doesNotMatch(workflow, /pull_request_target/u);

  const actionReferences = [...workflow.matchAll(/uses:\s+[^\s@]+@([^\s#]+)/gu)];
  assert.ok(actionReferences.length >= 4);
  for (const [, reference] of actionReferences) {
    assert.match(reference, /^[a-f0-9]{40}$/u);
  }
});

test("public README is a concise entry point to hosted canonical docs", async () => {
  const [readme, gettingStarted, reference] = await Promise.all([
    readFile("README.md", "utf8"),
    readFile("docs/getting-started.md", "utf8"),
    readFile("docs/reference.md", "utf8"),
  ]);

  assert.match(readme, /npx --yes --ignore-scripts relmio@latest/u);
  assert.match(readme, /## Pick a path/u);
  assert.match(readme, /## Legal/u);
  assert.match(readme, /https:\/\/relmio\.jpfusin\.tech\/docs\/getting-started/u);
  assert.match(readme, /https:\/\/relmio\.jpfusin\.tech\/docs\/reference/u);
  assert.doesNotMatch(readme, /```mermaid|relmio\.vercel\.app/u);
  assert.match(reference, /--remote-auth-token-env/u);
  assert.match(reference, /conversationId/u);
});

test("README walkthrough and proof images are metadata-free PNG files", async () => {
  const paths = [
    "docs/images/setup/00-install-methods.png",
    "docs/images/setup/01-local-sign-in-ready.png",
    "docs/images/setup/02-vps-identity-confirmed.png",
    "docs/images/setup/03-n8n-detected.png",
    "docs/images/setup/04-install-plan.png",
    "docs/images/setup/05-bridge-ready.png",
    "docs/images/examples/gpt-56-ai-agent-luna-run.png",
    "docs/images/examples/gpt-56-ai-agent-sol-run.png",
    "docs/images/examples/gpt-56-ai-agent-workflow.png",
    "docs/images/examples/gpt-56-luna-chat-model-run.png",
    "docs/images/examples/gpt-56-sol-chat-model-run.png",
    "docs/images/examples/hosted-chat-connected.png",
    "docs/images/examples/sidecar-docker-containers-running.png",
    "docs/images/examples/telegram-model-results.png",
    "docs/images/examples/telegram-n8n-workflow-execution.png",
    "docs/images/examples/gpt-56-model-selector.png",
    "docs/images/examples/n8n-openai-credential-connected.png",
  ];
  const images = await Promise.all(paths.map((path) => readFile(path)));

  for (const [index, image] of images.entries()) {
    assertMetadataFreeReadmePng(image, paths[index]);
  }
});

test("README relative links resolve to repository files", async () => {
  const readme = await readFile("README.md", "utf8");
  const targets = [...readme.matchAll(/\]\(([^)]+)\)/gu)].map(
    ([, target]) => target,
  );

  for (const target of targets) {
    const path = target.split("#", 1)[0];
    if (!path || /^https?:/u.test(path)) {
      continue;
    }
    await access(path);
  }
});

test("public-facing project files do not describe the repository as private", async () => {
  const files = await Promise.all(
    [
      "README.md",
      "docs/security.md",
      "docs/npm-publish.md",
      "tasks/plan.md",
      "tasks/todo.md",
      "src/ui/index.html",
    ].map(async (file) => [file, await readFile(file, "utf8")]),
  );

  for (const [file, contents] of files) {
    assert.doesNotMatch(
      contents,
      /\b(?:this|the) (?:GitHub )?repository is private\b|\bprivate MVP\b/u,
      file,
    );
  }
});
