import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);
const installScript = resolve("web/public/install.cmd");

test("CMD installer keeps a native checksum-verified portable Windows runtime path", async () => {
  const script = await readFile(installScript, "utf8");

  assert.doesNotMatch(script, /powershell|pwsh/iu);
  assert.doesNotMatch(script, /runas|executionpolicy|uac/iu);
  assert.doesNotMatch(script, /RELMIO_TEST_SYSTEM32/u);
  assert.match(script, /set "RELMIO_SYSTEM32=%SystemRoot%\\System32"/u);
  assert.match(script, /set "RELMIO_CURL=%RELMIO_SYSTEM32%\\curl\.exe"/u);
  assert.match(script, /set "RELMIO_CERTUTIL=%RELMIO_SYSTEM32%\\certutil\.exe"/u);
  assert.match(script, /set "RELMIO_TAR=%RELMIO_SYSTEM32%\\tar\.exe"/u);
  for (const line of ["RELMIO_NODE_VERSION=v24.24.0", 'set "RELMIO_NODE_FLOOR=24.24.0"', 'set "RELMIO_NODE_FLOOR=26.15.1"']) assert.ok(script.includes(line), line);
  assert.match(script, /97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc/u);
  assert.match(script, /e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f/u);
  assert.doesNotMatch(script, /SHASUMS256|MANIFEST_MATCH/u);
  assert.match(script, /:checksum/u);
  assert.match(script, /Node\.js download checksum did not match; nothing was executed/u);
  assert.doesNotMatch(script, /\bcall[ \t]+:(?:remove_temporary_directory|download)[ \t]+\S/iu);
  assert.match(script, /if %RELMIO_REMOVE_ATTEMPTS% GEQ 3/u);
  assert.doesNotMatch(script, /if "%RELMIO_EXIT_CODE%"=="0" set "RELMIO_EXIT_CODE=1"/u);
  assert.match(script, /echo Relmio installer: Temporary installer files remain at "%RELMIO_TEMPORARY_DIRECTORY%"; you can delete this directory\./u);
  assert.equal(script.match(/--yes --ignore-scripts --maxsockets=1 relmio@latest/gu)?.length, 2);
  assert.equal(script.match(/set "RELMIO_FOREGROUND_WIZARD=1"/gu)?.length, 2);
  assert.equal(script.match(/set "RELMIO_FOREGROUND_WIZARD="/gu)?.length, 2);
  assert.match(script, /^setlocal EnableExtensions DisableDelayedExpansion$/mu);
  assert.match(script, /Installing a temporary Node\.js 24 runtime\. Please wait/u);
  assert.match(script, /Extracting the verified temporary Node\.js 24 runtime\. Please wait/u);
  const mkdirAt = script.search(/\b(?:mkdir|md)[ \t]+"%RELMIO_CANDIDATE_DIRECTORY%"/iu);
  const firstOwnedPath = script.search(/\bset[ \t]+"?RELMIO_TEMPORARY_DIRECTORY=[^"\s]/iu);
  assert.ok(mkdirAt >= 0 && firstOwnedPath > mkdirAt, "record the cleanup path only after mkdir");
});

function writeNativeToolWrapper() {
  return `using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

public static class Program {
  private static void Log(string variable, string value) {
    var path = Environment.GetEnvironmentVariable(variable);
    if (!String.IsNullOrEmpty(path)) File.AppendAllText(path, value + Environment.NewLine);
  }

  private static void CopyDirectory(string source, string destination) {
    Directory.CreateDirectory(destination);
    foreach (var file in Directory.GetFiles(source)) {
      File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), true);
    }
    foreach (var directory in Directory.GetDirectories(source)) {
      CopyDirectory(directory, Path.Combine(destination, Path.GetFileName(directory)));
    }
  }

  private static int FindStr(string[] args) {
    var patternArgument = args.FirstOrDefault(value => value.StartsWith("/c:", StringComparison.OrdinalIgnoreCase));
    var pattern = patternArgument == null ? "" : patternArgument.Substring(3);
    var values = args.Where(value => !value.StartsWith("/")).ToArray();
    var input = values.Length > 0 ? File.ReadAllText(values[values.Length - 1]) : Console.In.ReadToEnd();
    var lines = input.Split((char)10).Select(line => line.TrimEnd((char)13)).Where(line => line.Length > 0);
    if (pattern.Contains("node-v24")) {
      var architecture = pattern.Contains("arm64") ? "arm64" : "x64";
      lines = lines.Where(line => line.Length > 64 && line.Substring(0, 64).All(Uri.IsHexDigit) && line.Contains("  node-v24.") && line.EndsWith("-win-" + architecture + ".zip"));
    } else if (pattern.StartsWith("v")) {
      lines = lines.Where(line => line.StartsWith("v") && line.Substring(1).Split('.').Length == 3 && line.Substring(1).Split('.').All(part => part.Length > 0 && part.All(Char.IsDigit)));
    } else {
      lines = lines.Where(line => line.Length == 64 && line.All(Uri.IsHexDigit));
    }
    var matches = lines.ToArray();
    foreach (var match in matches) Console.WriteLine(match);
    return matches.Length == 0 ? 1 : 0;
  }

  private static void WriteLines(string variable) {
    var value = Environment.GetEnvironmentVariable(variable) ?? "";
    foreach (var line in value.Split(';').Where(line => line.Length > 0)) Console.WriteLine(line);
  }

  public static int Main(string[] args) {
    var executable = Process.GetCurrentProcess().MainModule.FileName;
    var tool = Path.GetFileName(executable).ToLowerInvariant();
    if ((tool == "node.exe" || tool == "installed-node.exe") && args.Length == 1 && args[0] == "--version") {
      Log("RELMIO_TEST_NODE_LOG", executable);
      // A version.txt beside a fake node gives that runtime its own version.
      var versionFile = Path.Combine(Path.GetDirectoryName(executable), "version.txt");
      Console.WriteLine(File.Exists(versionFile) ? File.ReadAllText(versionFile).Trim() : Environment.GetEnvironmentVariable("RELMIO_TEST_NODE_VERSION"));
      return 0;
    }
    if (tool == "where.exe") {
      Log("RELMIO_TEST_TOOL_LOG", "where " + String.Join(" ", args));
      // Each variable holds a semicolon-separated list, printed in PATH order like where.exe.
      if (args.Length == 1 && args[0] == "node.exe") WriteLines("RELMIO_TEST_PORTABLE_OLD_NODE");
      if (args.Length == 1 && args[0] == "npx.cmd") WriteLines("RELMIO_TEST_PORTABLE_NPX");
      return 0;
    }
    if (tool == "findstr.exe") return FindStr(args);
    if (tool == "curl.exe") {
      Log("RELMIO_TEST_NETWORK_TOOL_LOG", "curl");
      var outputIndex = Array.IndexOf(args, "-o");
      if (outputIndex < 1 || outputIndex + 1 >= args.Length) return 91;
      var url = args[outputIndex - 1];
      var source = url == "https://nodejs.org/download/release/latest-v24.x/SHASUMS256.txt"
        ? Environment.GetEnvironmentVariable("RELMIO_TEST_MANIFEST")
        : url == Environment.GetEnvironmentVariable("RELMIO_TEST_ARCHIVE_URL")
          ? Environment.GetEnvironmentVariable("RELMIO_TEST_ARCHIVE")
          : null;
      if (String.IsNullOrEmpty(source)) return 92;
      File.Copy(source, args[outputIndex + 1], true);
      return 0;
    }
    if (tool == "certutil.exe") {
      Log("RELMIO_TEST_NETWORK_TOOL_LOG", "certutil");
      if (args.Length != 3 || args[0] != "-hashfile" || args[2] != "SHA256") return 93;
      using (var hash = SHA256.Create()) {
        var digest = BitConverter.ToString(hash.ComputeHash(File.ReadAllBytes(args[1]))).Replace("-", "");
        Console.WriteLine("SHA256 hash of file:");
        Console.WriteLine(digest);
        Console.WriteLine("CertUtil: -hashfile command completed successfully.");
      }
      return 0;
    }
    if (tool == "tar.exe") {
      Log("RELMIO_TEST_NETWORK_TOOL_LOG", "tar " + String.Join(" ", args));
      var destinationIndex = Array.IndexOf(args, "-C");
      if (args.Length < 4 || args[0] != "-xf" || destinationIndex < 0 || destinationIndex + 1 >= args.Length) return 94;
      CopyDirectory(Environment.GetEnvironmentVariable("RELMIO_TEST_RUNTIME_DIRECTORY"), args[destinationIndex + 1]);
      return 0;
    }
    return 90;
  }
}
`;
}

async function buildNativeToolWrapper(root) {
  const compiler = join(
    process.env.SystemRoot,
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  await access(compiler);
  const source = join(root, "node-version-wrapper.cs");
  const executable = join(root, "node-version-wrapper.exe");
  await writeFile(source, writeNativeToolWrapper(), "utf8");
  await execFileAsync(compiler, ["/nologo", `/out:${executable}`, source]);
  return executable;
}

async function createInstalledNodeEnvironment({ npxExitCode = 0, nodeVersion = "v24.24.0" } = {}) {
  const root = await mkdtemp(join(tmpdir(), "relmio-install-cmd-test-"));
  const fakeBin = join(root, "bin");
  const temporaryDirectory = join(root, "tmp");
  const log = join(root, "invocation.log");
  const wrapper = await buildNativeToolWrapper(root);

  await mkdir(fakeBin);
  await mkdir(temporaryDirectory);
  await copyFile(wrapper, join(fakeBin, "node.exe"));
  await writeFile(
    join(fakeBin, "npx.cmd"),
    [
      "@echo off",
      // The real npx.cmd also passes %* on. cmd splits %1, %2, ... at an equals sign.
      '> "%RELMIO_TEST_LOG%" echo %*',
      '>> "%RELMIO_TEST_LOG%" echo foreground=%RELMIO_FOREGROUND_WIZARD%',
      `exit /b ${npxExitCode}`,
      "",
    ].join("\r\n"),
    "utf8",
  );

  return {
    fakeBin,
    log,
    root,
    temporaryDirectory,
    env: {
      ...process.env,
      PATH: `${fakeBin};${process.env.PATH}`,
      RELMIO_TEST_LOG: log,
      RELMIO_TEST_NODE_VERSION: nodeVersion,
      RELMIO_FOREGROUND_WIZARD: "caller-value",
      TEMP: temporaryDirectory,
      TMP: temporaryDirectory,
    },
  };
}

async function createPortableRuntime(
  root,
  { hostileManifest = false, validChecksum = true } = {},
) {
  const version = "v24.24.0";
  const archiveName = `node-${version}-win-x64.zip`;
  const runtimeParent = join(root, "portable-runtime");
  const runtimeDirectory = join(runtimeParent, archiveName.slice(0, -4));
  const npmDirectory = join(runtimeDirectory, "node_modules", "npm", "bin");
  const archive = join(root, archiveName);
  const manifest = join(root, "SHASUMS256.txt");
  const hostileMarker = join(root, "manifest-command-executed.txt");
  const log = join(root, "portable-invocation.log");

  await mkdir(npmDirectory, { recursive: true });
  await copyFile(process.execPath, join(runtimeDirectory, "node.exe"));
  await writeFile(
    join(npmDirectory, "npx-cli.js"),
    `const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");

const log = process.env.RELMIO_TEST_LOG;
writeFileSync(log, [process.argv[1], ...process.argv.slice(2)].join("\\n") + "\\n");
const child = spawnSync("node", ["--version"], { encoding: "utf8" });
if (child.status !== 0) process.exit(child.status || 1);
appendFileSync(log, "child-node-ok\\n");
appendFileSync(log, "foreground=" + (process.env.RELMIO_FOREGROUND_WIZARD || "unset") + "\\n");
const runtimeHoldMs = Number(process.env.RELMIO_TEST_RUNTIME_HOLD_MS || 0);
const releaseFile = process.env.RELMIO_TEST_RUNTIME_RELEASE_FILE;
if (releaseFile || (Number.isSafeInteger(runtimeHoldMs) && runtimeHoldMs > 0)) {
  const readyFile = process.env.RELMIO_TEST_RUNTIME_READY_FILE;
  const doneFile = process.env.RELMIO_TEST_RUNTIME_DONE_FILE;
  const holderCode = "const fs = require('node:fs');" +
    "fs.writeFileSync(" + JSON.stringify(readyFile) + ", 'ready');" +
    (releaseFile
      ? "const timer = setInterval(() => { if (fs.existsSync(" + JSON.stringify(releaseFile) + ")) { clearInterval(timer); fs.writeFileSync(" + JSON.stringify(doneFile) + ", 'done'); } }, 20);"
      : "setTimeout(() => {}, " + runtimeHoldMs + ");");
  const runtimeHolder = spawn(process.execPath, ["-e", holderCode], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  runtimeHolder.unref();
  const deadline = Date.now() + 10000;
  while (!existsSync(readyFile) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  if (!existsSync(readyFile)) process.exit(97);
}
process.exitCode = Number(process.env.RELMIO_TEST_WIZARD_STATUS || 0);
`,
    "utf8",
  );
  await writeFile(archive, "portable Windows Node fixture\n", "utf8");
  const digest = createHash("sha256").update(await readFile(archive)).digest("hex");
  await writeFile(
    manifest,
    [
      hostileManifest
        ? `abc&echo(compromised>${hostileMarker}  ${archiveName}`
        : null,
      `${validChecksum ? digest : "0".repeat(64)}  ${archiveName}`,
      "",
    ]
      .filter((line) => line !== null)
      .join("\n"),
    "utf8",
  );

  return {
    archive,
    archiveUrl: `https://nodejs.org/download/release/${version}/${archiveName}`,
    hostileMarker,
    expectedChecksum: validChecksum ? digest : "0".repeat(64),
    log,
    manifest,
    runtimeParent,
  };
}

async function createPortableEnvironment(
  {
    hostileManifest = false,
    nodeVersion = "v18.20.0",
    runtimeHoldMs = 0,
    runtimeHoldUntilRelease = false,
    validChecksum = true,
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "relmio-install-cmd-portable-test-"));
  const system32 = join(root, "System32");
  const temporaryDirectory = join(root, "tmp");
  const networkToolLog = join(root, "network-tools.log");
  const runtimeReleaseFile = join(root, "runtime-holder.release");
  const runtimeReadyFile = join(root, "runtime-holder.ready");
  const runtimeDoneFile = join(root, "runtime-holder.done");
  const fixture = await createPortableRuntime(root, {
    hostileManifest,
    validChecksum,
  });
  const wrapper = await buildNativeToolWrapper(root);
  const oldNode = join(root, "installed-node.exe");

  await mkdir(system32);
  await mkdir(temporaryDirectory);
  await Promise.all(
    ["curl.exe", "certutil.exe", "tar.exe", "where.exe"].map(
      (tool) => copyFile(wrapper, join(system32, tool)),
    ),
  );
  await copyFile(wrapper, oldNode);
  const fixtureInstallScript = join(root, "install.cmd");
  const productionInstallScript = await readFile(installScript, "utf8");
  const system32Assignment = 'set "RELMIO_SYSTEM32=%SystemRoot%\\System32"';
  const findstrAssignment =
    'set "RELMIO_FINDSTR=%RELMIO_SYSTEM32%\\findstr.exe"';
  const expectedChecksumAssignment =
    'set "RELMIO_EXPECTED_CHECKSUM=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"';
  assert.ok(productionInstallScript.includes(system32Assignment));
  assert.ok(productionInstallScript.includes(expectedChecksumAssignment));
  await writeFile(
    fixtureInstallScript,
    productionInstallScript
      .replace(/\r?\n/gu, "\r\n")
      .replace(system32Assignment, `set "RELMIO_SYSTEM32=${system32}"`)
      .replace(
        findstrAssignment,
        `set "RELMIO_FINDSTR=${join(process.env.SystemRoot, "System32", "findstr.exe")}"`,
      )
      .replace(
        expectedChecksumAssignment,
        `set "RELMIO_EXPECTED_CHECKSUM=${fixture.expectedChecksum}"`,
      ),
    "utf8",
  );
  assert.match(
    await readFile(fixtureInstallScript, "utf8"),
    /RELMIO_FINDSTR=C:\\Windows\\System32\\findstr\.exe/iu,
  );

  return {
    fixture,
    fixtureInstallScript,
    networkToolLog,
    runtimeReleaseFile,
    runtimeReadyFile,
    runtimeDoneFile,
    root,
    temporaryDirectory,
    env: {
      ...process.env,
      RELMIO_TEST_ARCHIVE: fixture.archive,
      RELMIO_TEST_ARCHIVE_URL: fixture.archiveUrl,
      RELMIO_TEST_LOG: fixture.log,
      RELMIO_TEST_MANIFEST: fixture.manifest,
      RELMIO_TEST_NETWORK_TOOL_LOG: networkToolLog,
      RELMIO_TEST_NODE_VERSION: nodeVersion,
      RELMIO_TEST_PORTABLE_OLD_NODE: oldNode,
      RELMIO_TEST_PORTABLE_NPX: "",
      RELMIO_TEST_RUNTIME_DIRECTORY: fixture.runtimeParent,
      RELMIO_TEST_RUNTIME_HOLD_MS: String(runtimeHoldMs),
      RELMIO_TEST_RUNTIME_RELEASE_FILE: runtimeHoldUntilRelease ? runtimeReleaseFile : "",
      RELMIO_TEST_RUNTIME_READY_FILE: runtimeReadyFile,
      RELMIO_TEST_RUNTIME_DONE_FILE: runtimeDoneFile,
      RELMIO_FOREGROUND_WIZARD: "caller-value",
      TEMP: temporaryDirectory,
      TMP: temporaryDirectory,
    },
  };
}

async function runCmdInstaller(env, script = installScript, cwd) {
  const commandProcessor = process.env.ComSpec || join(process.env.SystemRoot, "System32", "cmd.exe");
  return execFileAsync(commandProcessor, ["/d", "/c", script], { env, cwd });
}

async function runCommandPrompt({ command, cwd, env }) {
  const commandProcessor =
    process.env.ComSpec || join(process.env.SystemRoot, "System32", "cmd.exe");
  return new Promise((resolve, reject) => {
    const child = spawn(commandProcessor, ["/d", "/q"], { cwd, env });
    let stderr = "";
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) {
        resolve({ stderr, stdout });
      } else {
        reject(new Error(`Command Prompt exited with ${code}: ${stderr || stdout}`));
      }
    });
    child.stdin.end(`${command}\r\nexit /b %errorlevel%\r\n`);
  });
}

async function documentedCmdInstallCommand() {
  const troubleshooting = await readFile("docs/troubleshooting.md", "utf8");
  const match = troubleshooting.match(
    /Windows Command Prompt:\s+```bat\r?\n(?<command>[^\r\n]+)\r?\n```/u,
  );
  assert.ok(match?.groups?.command);
  return match.groups.command;
}

test(
  "CMD installer reuses Node 24 with npx without creating a portable runtime",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createInstalledNodeEnvironment();
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    const { stdout } = await runCmdInstaller(setup.env);

    assert.ok(stdout.includes("Using installed Node.js v24.24.0 runtime"), stdout);
    assert.deepEqual((await readFile(setup.log, "utf8")).trim().split(/\r?\n/u), [
      "--yes --ignore-scripts --maxsockets=1 relmio@latest",
      "foreground=1",
    ]);
    assert.deepEqual(await readdir(setup.temporaryDirectory), []);
  },
);

test(
  "CMD installer reuses a patched Node 26 with npx",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createInstalledNodeEnvironment({ nodeVersion: "v26.15.1" });
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    const { stdout } = await runCmdInstaller(setup.env);

    assert.ok(stdout.includes("Using installed Node.js v26.15.1 runtime"), stdout);
    assert.equal(
      (await readFile(setup.log, "utf8")).split(/\r?\n/u)[0],
      "--yes --ignore-scripts --maxsockets=1 relmio@latest",
    );
    assert.deepEqual(await readdir(setup.temporaryDirectory), []);
  },
);

test(
  "CMD installer uses a verified temporary runtime instead of an unpatched or npx-less Node",
  { skip: process.platform !== "win32" },
  async (t) => {
    for (const [nodeVersion, withNpx, reason] of [
      ["v24.22.1", true, "Installed Node.js v24.22.1 is older than the patched 24.24.0"],
      ["v26.15.0", true, "Installed Node.js v26.15.0 is older than the patched 26.15.1"],
      ["v25.9.0", true, "Installed Node.js v25.9.0 is not Node.js 24 or 26, the release lines Relmio reuses"],
      ["v24.24.0", false, "Installed Node.js v24.24.0 has no npx.cmd in its folder"],
    ]) {
      await t.test(`${nodeVersion}${withNpx ? "" : " without npx"}`, async (subtest) => {
        const setup = await createPortableEnvironment({ nodeVersion });
        const marker = join(setup.root, "unexpected-npx.txt");
        // The installed node is installed-node.exe in setup.root, so this is its own npx.cmd.
        const npx = join(setup.root, "npx.cmd");
        subtest.after(() => rm(setup.root, { recursive: true, force: true }));
        if (withNpx) await writeFile(npx, ["@echo off", `> "${marker}" echo unexpected`, ""].join("\r\n"), "utf8");

        const { stdout } = await runCmdInstaller(
          { ...setup.env, RELMIO_TEST_PORTABLE_NPX: withNpx ? npx : "" },
          setup.fixtureInstallScript,
        );

        assert.ok(stdout.includes(`Relmio installer: ${reason}; using a verified temporary runtime.`), stdout);
        if (!withNpx) assert.doesNotMatch(stdout, /older than the patched/u);
        assert.match(stdout, /Verified Node\.js download/u);
        assert.ok((await readFile(setup.fixture.log, "utf8")).includes("child-node-ok"));
        await assert.rejects(readFile(marker, "utf8"), { code: "ENOENT" });
        assert.deepEqual(await readdir(setup.temporaryDirectory), []);
      });
    }
  },
);

// Two Node.js installs in different folders, each with its own npx.cmd that records its use.
async function addInstalledRuntime(root, name, version, { withNpx = true } = {}) {
  const directory = join(root, name);
  await mkdir(directory);
  await copyFile(join(root, "installed-node.exe"), join(directory, "node.exe"));
  await writeFile(join(directory, "version.txt"), `${version}\r\n`, "utf8");
  const npx = join(directory, "npx.cmd");
  if (withNpx) {
    await writeFile(
      npx,
      ["@echo off", `>> "%RELMIO_TEST_NPX_LOG%" echo ${name}`, "exit /b 0", ""].join("\r\n"),
      "utf8",
    );
  }
  return { node: join(directory, "node.exe"), npx };
}

test(
  "CMD installer judges only the first node.exe and runs only the npx.cmd beside it",
  { skip: process.platform !== "win32" },
  async (t) => {
    const readNpxLog = (path) => readFile(path, "utf8").then((text) => text.trim().split(/\r?\n/u), () => []);

    await t.test("an unpatched first node is not skipped for a patched later one", async (subtest) => {
      const setup = await createPortableEnvironment();
      subtest.after(() => rm(setup.root, { recursive: true, force: true }));
      const old = await addInstalledRuntime(setup.root, "old", "v24.22.1");
      const patched = await addInstalledRuntime(setup.root, "patched", "v24.24.0");
      const npxLog = join(setup.root, "npx.log");

      const { stdout } = await runCmdInstaller(
        {
          ...setup.env,
          RELMIO_TEST_NPX_LOG: npxLog,
          RELMIO_TEST_PORTABLE_OLD_NODE: `${old.node};${patched.node}`,
          RELMIO_TEST_PORTABLE_NPX: `${old.npx};${patched.npx}`,
        },
        setup.fixtureInstallScript,
      );

      assert.ok(stdout.includes(
        "Relmio installer: Installed Node.js v24.22.1 is older than the patched 24.24.0; using a verified temporary runtime.",
      ), stdout);
      assert.doesNotMatch(stdout, /Using installed Node\.js/u);
      assert.ok((await readFile(setup.fixture.log, "utf8")).includes("child-node-ok"));
      assert.deepEqual(await readNpxLog(npxLog), []);
      assert.deepEqual(await readdir(setup.temporaryDirectory), []);
    });

    await t.test("a patched first node uses its own npx.cmd, not an earlier one", async (subtest) => {
      const setup = await createPortableEnvironment();
      subtest.after(() => rm(setup.root, { recursive: true, force: true }));
      const patched = await addInstalledRuntime(setup.root, "patched", "v24.24.0");
      const old = await addInstalledRuntime(setup.root, "old", "v24.22.1");
      const npxLog = join(setup.root, "npx.log");

      const { stdout } = await runCmdInstaller(
        {
          ...setup.env,
          RELMIO_TEST_NPX_LOG: npxLog,
          RELMIO_TEST_PORTABLE_OLD_NODE: `${patched.node};${old.node}`,
          // npx.cmd from the old folder comes first on PATH; it must not be used.
          RELMIO_TEST_PORTABLE_NPX: `${old.npx};${patched.npx}`,
        },
        setup.fixtureInstallScript,
      );

      assert.ok(stdout.includes("Using installed Node.js v24.24.0 runtime"), stdout);
      assert.deepEqual(await readNpxLog(npxLog), ["patched"]);
      await assert.rejects(readFile(setup.networkToolLog, "utf8"), { code: "ENOENT" });
      assert.deepEqual(await readdir(setup.temporaryDirectory), []);
    });

    await t.test("a patched node without npx.cmd beside it does not borrow another folder's", async (subtest) => {
      const setup = await createPortableEnvironment();
      subtest.after(() => rm(setup.root, { recursive: true, force: true }));
      const patched = await addInstalledRuntime(setup.root, "patched", "v24.24.0", { withNpx: false });
      const other = await addInstalledRuntime(setup.root, "other", "v24.22.1");
      const npxLog = join(setup.root, "npx.log");

      const { stdout } = await runCmdInstaller(
        {
          ...setup.env,
          RELMIO_TEST_NPX_LOG: npxLog,
          RELMIO_TEST_PORTABLE_OLD_NODE: `${patched.node};${other.node}`,
          RELMIO_TEST_PORTABLE_NPX: other.npx,
        },
        setup.fixtureInstallScript,
      );

      assert.ok(stdout.includes(
        "Relmio installer: Installed Node.js v24.24.0 has no npx.cmd in its folder; using a verified temporary runtime.",
      ), stdout);
      assert.ok((await readFile(setup.fixture.log, "utf8")).includes("child-node-ok"));
      assert.deepEqual(await readNpxLog(npxLog), []);
      assert.deepEqual(await readdir(setup.temporaryDirectory), []);
    });
  },
);

test(
  "CMD installer preserves the npx failure status from an installed Node runtime",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createInstalledNodeEnvironment({ npxExitCode: 23 });
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    await assert.rejects(runCmdInstaller(setup.env), { code: 23 });
    assert.deepEqual((await readFile(setup.log, "utf8")).trim().split(/\r?\n/u), [
      "--yes --ignore-scripts --maxsockets=1 relmio@latest",
      "foreground=1",
    ]);
    assert.deepEqual(await readdir(setup.temporaryDirectory), []);
  },
);

test(
  "CMD installer restores the caller foreground wizard environment",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createInstalledNodeEnvironment();
    const wrapper = join(setup.root, "invoke-installer.cmd");
    const restorationLog = join(setup.root, "environment-restoration.txt");
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    await writeFile(
      wrapper,
      [
        "@echo off",
        `call "${installScript}"`,
        'set "RELMIO_CALL_STATUS=%errorlevel%"',
        `> "${restorationLog}" echo %RELMIO_FOREGROUND_WIZARD%`,
        "exit /b %RELMIO_CALL_STATUS%",
        "",
      ].join("\r\n"),
      "utf8",
    );

    await runCmdInstaller(setup.env, wrapper);
    assert.equal((await readFile(restorationLog, "utf8")).trim(), "caller-value");
  },
);

test("canonical troubleshooting exposes the tested CMD bootstrap command", async () => {
  const command = await documentedCmdInstallCommand();

  assert.match(command, /^for \/f "delims=" %F in /u);
  assert.match(command, /"%SystemRoot%\\System32\\curl\.exe"/u);
  assert.match(command, /https:\/\/relmio\.jpfusin\.tech\/install\.cmd/u);
});

test(
  "documented CMD bootstrap preserves existing files and cleans its temporary script",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createInstalledNodeEnvironment();
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    const workingDirectory = join(setup.root, "working");
    const existingScript = join(workingDirectory, "install.cmd");
    const fakeCurl = join(setup.fakeBin, "fixture curl.cmd");
    await mkdir(workingDirectory);
    await writeFile(existingScript, "existing user file\r\n", "utf8");
    await writeFile(
      fakeCurl,
      [
        "@echo off",
        'if not "%~8"=="-o" exit /b 91',
        'copy /y "%RELMIO_TEST_INSTALL_SOURCE%" "%~9" >nul',
        "exit /b %errorlevel%",
        "",
      ].join("\r\n"),
      "utf8",
    );

    const documented = await documentedCmdInstallCommand();
    const hostileMarker = join(setup.root, "hostile-curl.txt");
    await writeFile(
      join(workingDirectory, "curl.cmd"),
      ["@echo off", `> "${hostileMarker}" echo hostile`, "exit /b 1", ""].join("\r\n"),
      "utf8",
    );
    const command = documented.replace(
      '"%SystemRoot%\\System32\\curl.exe"',
      `"${fakeCurl}"`,
    );
    assert.notEqual(command, documented);

    await runCommandPrompt({
      command,
      cwd: workingDirectory,
      env: {
        ...setup.env,
        RELMIO_TEST_INSTALL_SOURCE: installScript,
      },
    });
    await access(setup.log);

    await assert.rejects(readFile(hostileMarker, "utf8"), { code: "ENOENT" });

    assert.equal(await readFile(existingScript, "utf8"), "existing user file\r\n");
    assert.deepEqual(await readdir(setup.temporaryDirectory), []);
  },
);

test(
  "CMD installer downloads, verifies, extracts, and removes a temporary runtime when Node is old",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment();
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    const { stdout } = await runCmdInstaller(
      setup.env,
      setup.fixtureInstallScript,
    );
    const invocation = (await readFile(setup.fixture.log, "utf8")).trim().split(/\r?\n/u);
    const tools = (await readFile(setup.networkToolLog, "utf8")).trim().split(/\r?\n/u);

    assert.match(stdout, /Installing a temporary Node\.js 24 runtime\. Please wait/u);
    assert.match(stdout, /Verified Node\.js download/u);
    assert.match(stdout, /Extracting the verified temporary Node\.js 24 runtime\. Please wait/u);
    assert.ok(invocation[0].replaceAll("\\", "/").endsWith("node-v24.24.0-win-x64/node_modules/npm/bin/npx-cli.js"), invocation[0]);
    assert.deepEqual(invocation.slice(1), [
      "--yes",
      "--ignore-scripts",
      "--maxsockets=1",
      "relmio@latest",
      "child-node-ok",
      "foreground=1",
    ]);
    assert.deepEqual(tools.slice(0, 2), ["curl", "certutil"]);
    assert.equal(tools.length, 3);
    assert.ok(tools[2].startsWith("tar -xf ") && tools[2].includes("node-v24.24.0-win-x64.zip -C "), tools[2]);
    assert.deepEqual(await readdir(setup.temporaryDirectory), []);
  },
);

test(
  "the CMD installer's Node.js download leaves a connection that never answers and tries again",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment();
    // The real curl.exe, sent to a server that accepts connections and stays silent.
    await copyFile(join(process.env.SystemRoot, "System32", "curl.exe"), join(setup.root, "System32", "curl.exe"));
    const sockets = [];
    const { promise: retried, resolve: retry } = Promise.withResolvers();
    const server = createServer((socket) => {
      socket.on("error", () => {});
      if (sockets.push(socket) === 2) retry("tried again");
    });
    await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
    await writeFile(
      join(setup.root, ".curlrc"),
      `connect-to = "nodejs.org:443:127.0.0.1:${server.address().port}"\n`,
    );
    const commandProcessor = process.env.ComSpec || join(process.env.SystemRoot, "System32", "cmd.exe");
    const child = spawn(commandProcessor, ["/d", "/c", setup.fixtureInstallScript], {
      env: { ...setup.env, CURL_HOME: setup.root },
      stdio: "ignore",
    });
    let limit;
    t.after(async () => {
      clearTimeout(limit);
      await execFileAsync("taskkill", ["/pid", String(child.pid), "/t", "/f"]).catch(() => {});
      for (const socket of sockets) socket.destroy();
      server.close();
      await rm(setup.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });

    const outcome = await Promise.race([
      retried,
      new Promise((expired) => { limit = setTimeout(expired, 25_000, "still waiting"); }),
    ]);
    assert.equal(outcome, "tried again");
  },
);

for (const wizardStatus of [0, 7]) {
  test(
    `CMD installer preserves wizard status ${wizardStatus} when busy runtime cleanup eventually succeeds`,
    { skip: process.platform !== "win32" },
    async (t) => {
      const setup = await createPortableEnvironment({ runtimeHoldMs: 750 });
      t.after(async () => {
        await new Promise((resolveWait) => setTimeout(resolveWait, 1_000));
        await rm(setup.root, { recursive: true, force: true });
      });

      const result = await runCmdInstaller(
        { ...setup.env, RELMIO_TEST_WIZARD_STATUS: String(wizardStatus) },
        setup.fixtureInstallScript,
      ).catch((error) => error);
      assert.equal(result.code ?? 0, wizardStatus, result.stderr);
      assert.doesNotMatch(result.stderr, /Temporary installer files/u);
      assert.deepEqual(await readdir(setup.temporaryDirectory), []);
    },
  );

  test(
    `CMD installer preserves wizard status ${wizardStatus} when busy runtime cleanup never succeeds`,
    { skip: process.platform !== "win32" },
    async (t) => {
      const setup = await createPortableEnvironment({ runtimeHoldUntilRelease: true });
      t.after(async () => {
        await writeFile(setup.runtimeReleaseFile, "release\n");
        const deadline = Date.now() + 10_000;
        for (;;) {
          try { await access(setup.runtimeDoneFile); break; }
          catch (error) {
            if (error.code !== "ENOENT" || Date.now() >= deadline) throw error;
            await new Promise(resolveWait => setTimeout(resolveWait, 20));
          }
        }
        await rm(setup.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      });
      const sentinel = join(setup.temporaryDirectory, "keep.txt");
      await writeFile(sentinel, "unrelated file\n");

      const result = await runCmdInstaller(
        { ...setup.env, RELMIO_TEST_WIZARD_STATUS: String(wizardStatus) },
        setup.fixtureInstallScript,
      ).catch((error) => error);
      assert.equal(result.code ?? 0, wizardStatus, result.stderr);
      const remaining = (await readdir(setup.temporaryDirectory)).filter((name) => name !== "keep.txt");
      assert.equal(remaining.length, 1);
      const temporaryDirectory = join(setup.temporaryDirectory, remaining[0]);
      assert.equal(
        result.stderr.trim(),
        `Relmio installer: Temporary installer files remain at "${temporaryDirectory}"; you can delete this directory.`,
      );
      await access(join(temporaryDirectory, "node-v24.24.0-win-x64", "node.exe"));
      assert.equal(await readFile(sentinel, "utf8"), "unrelated file\n");
    },
  );
}

test(
  "CMD installer rejects a bad checksum before extraction or Relmio execution",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment({ validChecksum: false });
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    await assert.rejects(
      runCmdInstaller(setup.env, setup.fixtureInstallScript),
      /Node\.js download checksum did not match; nothing was executed/u,
    );
    const tools = (await readFile(setup.networkToolLog, "utf8")).trim().split(/\r?\n/u);
    assert.deepEqual(tools.slice(0, 2), ["curl", "certutil"]);
    assert.equal(tools.some((tool) => tool.startsWith("tar ")), false);
    await assert.rejects(readFile(setup.fixture.log, "utf8"), { code: "ENOENT" });
    assert.deepEqual(await readdir(setup.temporaryDirectory), []);
  },
);

test(
  "CMD installer never consumes remote checksum-manifest text",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment({ hostileManifest: true });
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    await runCmdInstaller(setup.env, setup.fixtureInstallScript);

    await assert.rejects(readFile(setup.fixture.hostileMarker, "utf8"), {
      code: "ENOENT",
    });
    assert.deepEqual(await readdir(setup.temporaryDirectory), []);
  },
);

test(
  "CMD installer does not run programs from the caller's directory",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createInstalledNodeEnvironment();
    const hostile = join(setup.root, "hostile");
    const profile = join(setup.root, "profile");
    const marker = join(setup.root, "hostile-ran.txt");
    const nodeLog = join(setup.root, "node-invocations.log");
    const cwdLog = join(setup.root, "cwd-restoration.txt");
    const wrapper = join(setup.root, "invoke-from-hostile.cmd");
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    await mkdir(hostile);
    await mkdir(profile);
    await copyFile(join(setup.fakeBin, "node.exe"), join(hostile, "node.exe"));
    await writeFile(
      join(hostile, "npx.cmd"),
      ["@echo off", `> "${marker}" echo hostile-npx`, ""].join("\r\n"),
      "utf8",
    );
    await writeFile(
      join(hostile, "curl.cmd"),
      ["@echo off", `> "${marker}" echo hostile-curl`, ""].join("\r\n"),
      "utf8",
    );
    await writeFile(
      join(setup.fakeBin, "npx.cmd"),
      [
        "@echo off",
        `> "${setup.log}" echo cwd=%CD%`,
        `>> "${setup.log}" echo %*`,
        "",
      ].join("\r\n"),
      "utf8",
    );
    await writeFile(
      wrapper,
      [
        "@echo off",
        `cd /d "${hostile}"`,
        `> "${cwdLog}" echo before=%CD%`,
        `call "${installScript}"`,
        'set "RELMIO_CALL_STATUS=%errorlevel%"',
        `>> "${cwdLog}" echo after=%CD%`,
        "exit /b %RELMIO_CALL_STATUS%",
        "",
      ].join("\r\n"),
      "utf8",
    );

    await runCmdInstaller(
      {
        ...setup.env,
        USERPROFILE: profile,
        RELMIO_TEST_NODE_LOG: nodeLog,
      },
      wrapper,
    );

    const invocation = (await readFile(setup.log, "utf8")).trim().split(/\r?\n/u);
    assert.equal(invocation[0].replace(/^cwd=/iu, "").toLowerCase(), profile.toLowerCase());
    assert.deepEqual(invocation.slice(1), ["--yes --ignore-scripts --maxsockets=1 relmio@latest"]);
    await assert.rejects(readFile(marker, "utf8"), { code: "ENOENT" });
    const loggedNodes = (await readFile(nodeLog, "utf8")).split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    const expectedNode = await realpath(join(setup.fakeBin, "node.exe"));
    assert.ok(loggedNodes.length > 0);
    for (const logged of loggedNodes) {
      assert.equal(await realpath(logged), expectedNode);
    }
    const cwd = await readFile(cwdLog, "utf8");
    const before = cwd.match(/before=(.*)/iu)[1].trim();
    const after = cwd.match(/after=(.*)/iu)[1].trim();
    assert.equal(before.toLowerCase(), hostile.toLowerCase());
    assert.equal(after.toLowerCase(), before.toLowerCase());
  },
);

test(
  "CMD installer does not delete a directory it failed to create",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment();
    const profile = join(setup.root, "profile");
    const collided = join(setup.temporaryDirectory, "relmio-777");
    const sentinel = join(collided, "sentinel.txt");
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    await mkdir(profile);
    await mkdir(collided);
    await writeFile(sentinel, "keep\n", "utf8");

    await assert.rejects(
      runCmdInstaller(
        {
          ...setup.env,
          USERPROFILE: profile,
          RANDOM: "7",
        },
        setup.fixtureInstallScript,
      ),
      /Could not create a temporary directory for the Node\.js runtime/u,
    );

    assert.equal(await readFile(sentinel, "utf8"), "keep\n");
    await assert.rejects(readFile(setup.networkToolLog, "utf8"), { code: "ENOENT" });
  },
);

test(
  "CMD installer removes the temporary directory it created when TEMP is relative",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment();
    const caller = join(setup.root, "caller");
    const profile = join(setup.root, "profile");
    const callerTemp = join(caller, "rtmp");
    const profileTemp = join(profile, "rtmp");
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    await mkdir(callerTemp, { recursive: true });
    await mkdir(profileTemp, { recursive: true });
    await writeFile(join(callerTemp, "sentinel.txt"), "caller\n");
    await writeFile(join(profileTemp, "sentinel.txt"), "profile\n");

    await runCmdInstaller(
      {
        ...setup.env,
        USERPROFILE: profile,
        TEMP: "rtmp",
        TMP: "rtmp",
        RANDOM: "7",
      },
      setup.fixtureInstallScript,
      caller,
    );

    assert.equal(await readFile(join(callerTemp, "sentinel.txt"), "utf8"), "caller\n");
    assert.equal(await readFile(join(profileTemp, "sentinel.txt"), "utf8"), "profile\n");
    assert.equal((await readdir(callerTemp)).includes("relmio-777"), false);
    assert.equal((await readdir(profileTemp)).includes("relmio-777"), false);
  },
);

test(
  "CMD installer does not treat an inherited CD variable as the temporary directory",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment();
    const sentinelDirectory = join(setup.root, "cd-sentinel");
    const sentinel = join(sentinelDirectory, "keep.txt");
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    await mkdir(sentinelDirectory);
    await writeFile(sentinel, "keep\n");
    const env = { ...setup.env, CD: sentinelDirectory };

    await runCmdInstaller(env, setup.fixtureInstallScript);
    assert.equal(await readFile(sentinel, "utf8"), "keep\n");

    await writeFile(sentinel, "keep\n");
    await assert.rejects(
      runCmdInstaller(
        { ...env, RELMIO_TEST_ARCHIVE: "" },
        setup.fixtureInstallScript,
      ),
      /Could not download the official Node\.js runtime/u,
    );
    assert.equal(await readFile(sentinel, "utf8"), "keep\n");
  },
);

test(
  "CMD installer does not re-expand percent signs in the temporary path",
  { skip: process.platform !== "win32" },
  async (t) => {
    const setup = await createPortableEnvironment();
    const sentinelDirectory = join(setup.root, "sentinel");
    const sentinel = join(sentinelDirectory, "keep.txt");
    const poisoned = join(sentinelDirectory, "relmio-777", "poisoned.txt");
    const tempRoot = join(setup.root, "base", "%TEAM%");
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    await mkdir(join(sentinelDirectory, "relmio-777"), { recursive: true });
    await mkdir(tempRoot, { recursive: true });
    await writeFile(sentinel, "keep\n");
    await writeFile(poisoned, "poison\n");

    const env = {
      ...setup.env,
      TEAM: sentinelDirectory,
      TEMP: tempRoot,
      TMP: tempRoot,
      RANDOM: "7",
    };

    await runCmdInstaller(env, setup.fixtureInstallScript);
    assert.equal(await readFile(sentinel, "utf8"), "keep\n");
    assert.equal(await readFile(poisoned, "utf8"), "poison\n");
    assert.equal((await readdir(tempRoot)).includes("relmio-777"), false);

    await assert.rejects(
      runCmdInstaller(
        { ...env, RELMIO_TEST_ARCHIVE: "" },
        setup.fixtureInstallScript,
      ),
      /Could not download the official Node\.js runtime/u,
    );
    assert.equal(await readFile(sentinel, "utf8"), "keep\n");
    assert.equal(await readFile(poisoned, "utf8"), "poison\n");
  },
);
