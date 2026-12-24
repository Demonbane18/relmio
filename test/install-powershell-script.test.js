import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);
const installScript = "web/public/install.ps1";

function nativeWindowsPowerShell() {
  if (process.platform !== "win32" || !process.env.SystemRoot) return null;
  return join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}

async function findPowerShell() {
  for (const command of ["pwsh", "powershell"]) {
    try {
      const { stdout } = await execFileAsync(command, [
        "-NoLogo",
        "-NoProfile",
        "-Command",
        "(Get-Process -Id $PID).Path",
      ]);
      return stdout.trim();
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw error;
      }
    }
  }
  return null;
}

async function writeExecutable(path, contents) {
  await writeFile(path, contents, "utf8");
  await chmod(path, 0o755);
}

test("PowerShell installer validates the official Windows runtime before execution", async () => {
  const script = await readFile(installScript, "utf8");

  assert.match(
    script,
    /https:\/\/nodejs\.org\/download\/release\/latest-v24\.x\/SHASUMS256\.txt/u,
  );
  assert.match(script, /node-\(\?<version>v24\\\.\\d\+\\\.\\d\+\)-win-/u);
  assert.match(script, /\(\?<architecture>x64\|arm64\)\\\.zip/u);
  assert.match(script, /Get-FileHash[^\n]+-Algorithm SHA256/u);
  assert.match(script, /Node\.js download checksum did not match/u);
  assert.match(script, /-MaximumRedirection 0/u);
  assert.match(script, /SecurityProtocol[^\n]+Tls12/u);
  assert.match(script, /Expand-Archive/u);
  assert.match(script, /--ignore-scripts/u);
  assert.match(script, /relmio@latest/u);
  assert.match(script, /Installing a temporary Node\.js 24 runtime\. Please wait/u);
  assert.match(script, /Verifying the Node\.js SHA-256 checksum\. Please wait/u);
  assert.match(script, /Extracting the verified temporary Node\.js 24 runtime\. Please wait/u);
  assert.equal(
    script.match(/SetEnvironmentVariable\("RELMIO_FOREGROUND_WIZARD", "1", "Process"\)/gu)?.length,
    2,
  );
  assert.match(script, /Test-Path Env:RELMIO_FOREGROUND_WIZARD/u);
  assert.match(
    script,
    /SetEnvironmentVariable\("RELMIO_FOREGROUND_WIZARD", \$previousForegroundWizardEnvironment, "Process"\)/u,
  );
  assert.match(
    script,
    /Remove-Item Env:RELMIO_FOREGROUND_WIZARD -ErrorAction SilentlyContinue/u,
  );
  assert.doesNotMatch(script, /\bexit\b/iu);
});

test("PowerShell installer avoids the Node eval probe that surfaces [eval]:1 on Windows", async () => {
  const script = await readFile(installScript, "utf8");

  assert.doesNotMatch(
    script,
    /& \$nodeCommand\.Source -p ['"]process\.versions\.node/u,
  );
  assert.match(script, /& \$nodeCommand\.Source --version 2>\$null/u);
  assert.match(
    script,
    /\^v\(\?<major>\\d\+\)\\\.\(\?<minor>\\d\+\)\\\.\(\?<patch>\\d\+\)\$/u,
  );
});

test(
  "PowerShell installer reuses an installed Node 24 runtime",
  async (t) => {
    const powershell = await findPowerShell();
    if (!powershell) {
      t.skip("PowerShell is not installed");
      return;
    }

    const root = await mkdtemp(join(tmpdir(), "relmio-powershell-test-"));
    const fakeBin = join(root, "bin");
    const downloadLog = join(root, "unexpected-download.log");
    const wrapper = join(root, "invoke-installer.ps1");
    t.after(() => rm(root, { recursive: true, force: true }));

    await mkdir(fakeBin);
    if (process.platform === "win32") {
      await writeFile(
        join(fakeBin, "node.cmd"),
        [
          "@echo off",
          'if "%~1"=="--version" (',
          "  echo v24.24.0",
          "  exit /b 0",
          ")",
          "echo [eval]:1 1>&2",
          "exit /b 1",
          "",
        ].join("\r\n"),
        "utf8",
      );
      await writeFile(
        join(fakeBin, "npx.cmd"),
        [
          "@echo off",
          // The real npx.cmd also passes %* on. cmd splits %1, %2, ... at an equals sign.
          '> "%RELMIO_TEST_LOG%" echo %*',
          '>> "%RELMIO_TEST_LOG%" echo foreground=%RELMIO_FOREGROUND_WIZARD%',
          "",
        ].join("\r\n"),
        "utf8",
      );
    } else {
      await writeExecutable(
        join(fakeBin, "node"),
        [
          "#!/bin/sh",
          'if [ "$1" = "--version" ]; then',
          '  printf "v24.24.0\\n"',
          "  exit 0",
          "fi",
          'printf "[eval]:1\\n" >&2',
          "exit 1",
          "",
        ].join("\n"),
      );
      await writeExecutable(
        join(fakeBin, "npx"),
        `#!/bin/sh
printf "%s\\n" "$*" > "$RELMIO_TEST_LOG"
printf "foreground=%s\\n" "\${RELMIO_FOREGROUND_WIZARD-unset}" >> "$RELMIO_TEST_LOG"
`,
      );
    }

    await writeFile(
      wrapper,
      [
        '$ErrorActionPreference = "Continue"',
        '$ProgressPreference = "Continue"',
        '$foregroundExistedBefore = Test-Path Env:RELMIO_FOREGROUND_WIZARD',
        '$foregroundValueBefore = if ($foregroundExistedBefore) { $env:RELMIO_FOREGROUND_WIZARD } else { "<missing>" }',
        'function Invoke-WebRequest { Add-Content -LiteralPath $env:RELMIO_DOWNLOAD_LOG -Value "called"; throw "The test refused an unexpected download." }',
        'Invoke-Expression (Get-Content -LiteralPath $env:RELMIO_INSTALL_SCRIPT -Raw)',
        'Write-Output "PREFERENCES:$ErrorActionPreference/$ProgressPreference"',
        '$foregroundExistedAfter = Test-Path Env:RELMIO_FOREGROUND_WIZARD',
        '$foregroundValueAfter = if ($foregroundExistedAfter) { $env:RELMIO_FOREGROUND_WIZARD } else { "<missing>" }',
        'Write-Output "FOREGROUND:$foregroundExistedBefore/$foregroundExistedAfter/$foregroundValueBefore/$foregroundValueAfter"',
        "",
      ].join("\n"),
      "utf8",
    );

    for (const scenario of [
      {
        name: "pre-existing value",
        value: "caller-value",
        expectedRestoration: "True/True/caller-value/caller-value",
      },
      {
        name: "missing value",
        value: null,
        expectedRestoration: "False/False/<missing>/<missing>",
      },
    ]) {
      await t.test(scenario.name, async () => {
        const scenarioLog = join(root, `${scenario.name.replaceAll(" ", "-")}.log`);
        const env = {
          ...process.env,
          PATH: `${fakeBin}${delimiter}${process.env.PATH}`,
          RELMIO_INSTALL_SCRIPT: resolve(installScript),
          RELMIO_DOWNLOAD_LOG: downloadLog,
          RELMIO_TEST_LOG: scenarioLog,
        };
        if (scenario.value === null) {
          delete env.RELMIO_FOREGROUND_WIZARD;
        } else {
          env.RELMIO_FOREGROUND_WIZARD = scenario.value;
        }

        const { stdout } = await execFileAsync(
          powershell,
          ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
          { env },
        );

        assert.ok(stdout.includes("Using installed Node.js v24.24.0 runtime"), stdout);
        assert.match(stdout, /PREFERENCES:Continue\/Continue/u);
        assert.match(stdout, new RegExp(`FOREGROUND:${scenario.expectedRestoration}`, "u"));
        assert.deepEqual(
          (await readFile(scenarioLog, "utf8")).trim().split(/\r?\n/u),
          ["--yes --ignore-scripts --maxsockets=1 relmio@latest", "foreground=1"],
        );
      });
    }
    await assert.rejects(readFile(downloadLog, "utf8"), { code: "ENOENT" });
  },
);

// Only the fakes are on PATH, so a host node or npx cannot stand in for them.
async function runInstallerWithFakeNode(powershell, root, name, version, hasNpx) {
  const scenario = join(root, name);
  const fakeBin = join(scenario, "bin");
  const log = join(scenario, "npx.log");
  const downloadLog = join(scenario, "download.log");
  const wrapper = join(scenario, "invoke-installer.ps1");
  await mkdir(fakeBin, { recursive: true });
  if (process.platform === "win32") {
    await writeFile(join(fakeBin, "node.cmd"), ["@echo off", `echo ${version}`, "exit /b 0", ""].join("\r\n"), "utf8");
    if (hasNpx) {
      await writeFile(
        join(fakeBin, "npx.cmd"),
        ["@echo off", '> "%RELMIO_TEST_LOG%" echo %*', ""].join("\r\n"),
        "utf8",
      );
    }
  } else {
    await writeExecutable(join(fakeBin, "node"), `#!/bin/sh\nprintf "%s\\n" ${JSON.stringify(version)}\n`);
    if (hasNpx) await writeExecutable(join(fakeBin, "npx"), '#!/bin/sh\nprintf "%s\\n" "$*" > "$RELMIO_TEST_LOG"\n');
  }
  await writeFile(
    wrapper,
    [
      'function Invoke-WebRequest { Add-Content -LiteralPath $env:RELMIO_DOWNLOAD_LOG -Value "called"; throw "The test refused a download." }',
      "Invoke-Expression (Get-Content -LiteralPath $env:RELMIO_INSTALL_SCRIPT -Raw)",
      "",
    ].join("\n"),
    "utf8",
  );
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH")),
    PATH: fakeBin,
    RELMIO_INSTALL_SCRIPT: resolve(installScript),
    RELMIO_DOWNLOAD_LOG: downloadLog,
    RELMIO_TEST_LOG: log,
    ...(process.platform === "win32" ? {} : { PROCESSOR_ARCHITECTURE: "AMD64" }),
  };
  const { code = 0, stdout } = await execFileAsync(
    powershell,
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
    { env },
  ).catch((error) => error);
  const read = (path) => readFile(path, "utf8").then((text) => text.trim().split(/\r?\n/u), () => null);
  return { code, stdout, npx: await read(log), downloads: await read(downloadLog) };
}

test("PowerShell installer reuses only a patched Node.js 24 or 26 runtime with npx", async (t) => {
  const powershell = await findPowerShell();
  if (!powershell) {
    t.skip("PowerShell is not installed");
    return;
  }
  const root = await mkdtemp(join(tmpdir(), "relmio-powershell-reuse-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const portable = "; using a verified temporary runtime.";

  for (const [index, [version, hasNpx, expected]] of [
    ["v24.24.0", true, "Using installed Node.js v24.24.0 runtime."],
    ["v26.15.1", true, "Using installed Node.js v26.15.1 runtime."],
    ["v24.22.1", true, `Installed Node.js v24.22.1 is older than the patched 24.24.0${portable}`],
    ["v26.15.0", true, `Installed Node.js v26.15.0 is older than the patched 26.15.1${portable}`],
    ["v25.9.0", true, `Installed Node.js v25.9.0 is not Node.js 24 or 26, the release lines Relmio reuses${portable}`],
    ["24", true, `Installed Node.js reported a version Relmio does not recognize${portable}`],
    ["v24.24.0", false, `Installed Node.js v24.24.0 has no ${process.platform === "win32" ? "npx.cmd" : "npx"} in its folder${portable}`],
  ].entries()) {
    await t.test(`${version}${hasNpx ? "" : " without npx"}`, async () => {
      const result = await runInstallerWithFakeNode(powershell, root, `case-${index}`, version, hasNpx);
      assert.ok(result.stdout.includes(`Relmio installer: ${expected}`), result.stdout);
      if (expected.startsWith("Using")) {
        assert.equal(result.code, 0, result.stdout);
        assert.deepEqual(result.npx, ["--yes --ignore-scripts --maxsockets=1 relmio@latest"]);
        assert.equal(result.downloads, null);
      } else {
        assert.ok(result.code > 0, result.stdout);
        assert.equal(result.npx, null);
        assert.deepEqual(result.downloads, ["called"]);
      }
      if (!hasNpx) assert.doesNotMatch(result.stdout, /older than the patched/u);
    });
  }
});

const npxName = process.platform === "win32" ? "npx.cmd" : "npx";

// A fake node prints its version; a fake npx records which folder it came from.
async function writeFakeRuntime(directory, { version = null, npx = null } = {}) {
  await mkdir(directory, { recursive: true });
  if (process.platform === "win32") {
    if (version) await writeFile(join(directory, "node.cmd"), ["@echo off", `echo ${version}`, "exit /b 0", ""].join("\r\n"), "utf8");
    if (npx) await writeFile(join(directory, "npx.cmd"), ["@echo off", `>> "%RELMIO_TEST_LOG%" echo ${npx}`, "exit /b 0", ""].join("\r\n"), "utf8");
  } else {
    if (version) await writeExecutable(join(directory, "node"), `#!/bin/sh\nprintf "%s\\n" ${JSON.stringify(version)}\n`);
    if (npx) await writeExecutable(join(directory, "npx"), `#!/bin/sh\nprintf "%s\\n" ${JSON.stringify(npx)} >> "$RELMIO_TEST_LOG"\n`);
  }
  return join(directory, process.platform === "win32" ? "node.cmd" : "node");
}

async function runInstallerWithPath(powershell, scenario, path, prelude = []) {
  const log = join(scenario, "npx.log");
  const downloadLog = join(scenario, "download.log");
  const wrapper = join(scenario, "invoke-installer.ps1");
  await writeFile(
    wrapper,
    [
      ...prelude,
      'function Invoke-WebRequest { Add-Content -LiteralPath $env:RELMIO_DOWNLOAD_LOG -Value "called"; throw "The test refused a download." }',
      "Invoke-Expression (Get-Content -LiteralPath $env:RELMIO_INSTALL_SCRIPT -Raw)",
      "",
    ].join("\n"),
    "utf8",
  );
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH")),
    PATH: path.join(delimiter),
    HOME: scenario,
    RELMIO_INSTALL_SCRIPT: resolve(installScript),
    RELMIO_DOWNLOAD_LOG: downloadLog,
    RELMIO_TEST_LOG: log,
    ...(process.platform === "win32" ? {} : { PROCESSOR_ARCHITECTURE: "AMD64" }),
  };
  const { code = 0, stdout } = await execFileAsync(
    powershell,
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
    { cwd: scenario, env },
  ).catch((error) => error);
  const read = (file) => readFile(file, "utf8").then((text) => text.trim().split(/\r?\n/u), () => null);
  return { code, stdout, npx: await read(log), downloads: await read(downloadLog) };
}

test("PowerShell installer reuses only the node program it runs and the npx beside it", async (t) => {
  const powershell = await findPowerShell();
  if (!powershell) {
    t.skip("PowerShell is not installed");
    return;
  }
  const root = await mkdtemp(join(tmpdir(), "relmio-powershell-runtime-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const portable = "; using a verified temporary runtime.";
  const assertFallback = (result, reason) => {
    assert.ok(result.stdout.includes(`Relmio installer: ${reason}${portable}`), result.stdout);
    assert.ok(result.code > 0, result.stdout);
    assert.equal(result.npx, null);
    assert.deepEqual(result.downloads, ["called"]);
  };

  await t.test("a function named node", async () => {
    const scenario = join(root, "function");
    const patched = join(scenario, "patched");
    await writeFakeRuntime(patched, { version: "v24.24.0", npx: "patched" });
    const result = await runInstallerWithPath(powershell, scenario, [patched], ['function node { "v24.24.0" }']);
    assertFallback(result, "The node command is not a program file");
  });

  await t.test("an alias named node", async () => {
    const scenario = join(root, "alias");
    const patched = join(scenario, "patched");
    const node = await writeFakeRuntime(patched, { version: "v24.24.0", npx: "patched" });
    const result = await runInstallerWithPath(powershell, scenario, [patched], [`Set-Alias -Name node -Value '${node}'`]);
    assertFallback(result, "The node command is not a program file");
  });

  await t.test("a node from a relative PATH entry", async () => {
    const scenario = join(root, "relative");
    const patched = join(scenario, "patched");
    await writeFakeRuntime(join(scenario, "localbin"), { version: "v24.24.0", npx: "relative" });
    await writeFakeRuntime(patched, { version: "v24.24.0", npx: "patched" });
    const result = await runInstallerWithPath(powershell, scenario, ["localbin", patched]);
    assertFallback(result, "The node command comes from a relative PATH entry");
  });

  await t.test("a directory named node is skipped and the next node uses its own npx", async () => {
    const scenario = join(root, "directory");
    const decoy = join(scenario, "decoy");
    const patched = join(scenario, "patched");
    await writeFakeRuntime(decoy, { npx: "decoy" });
    await mkdir(join(decoy, process.platform === "win32" ? "node.cmd" : "node"));
    await writeFakeRuntime(patched, { version: "v24.24.0", npx: "patched" });
    const result = await runInstallerWithPath(powershell, scenario, [decoy, patched]);
    assert.equal(result.code, 0, result.stdout);
    assert.ok(result.stdout.includes("Relmio installer: Using installed Node.js v24.24.0 runtime."), result.stdout);
    assert.deepEqual(result.npx, ["patched"]);
    assert.equal(result.downloads, null);
  });

  await t.test("an npx from another folder", async () => {
    const scenario = join(root, "other-npx");
    const patched = join(scenario, "patched");
    const old = join(scenario, "old");
    await writeFakeRuntime(patched, { version: "v24.24.0" });
    await writeFakeRuntime(old, { version: "v24.22.1", npx: "old" });
    const result = await runInstallerWithPath(powershell, scenario, [patched, old]);
    assertFallback(result, `Installed Node.js v24.24.0 has no ${npxName} in its folder`);
  });
});

test("PowerShell installer refuses a latest-v24.x manifest older than the patched floor", async (t) => {
  const powershell = await findPowerShell();
  if (!powershell) {
    t.skip("PowerShell is not installed");
    return;
  }
  const root = await mkdtemp(join(tmpdir(), "relmio-powershell-manifest-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = join(root, "SHASUMS256.txt");
  const downloadLog = join(root, "downloads.log");
  const wrapper = join(root, "invoke-old-manifest.ps1");
  await writeFile(
    manifest,
    `${"a".repeat(64)}  node-v24.22.1-win-x64.zip\n${"b".repeat(64)}  node-v24.22.1-win-arm64.zip\n`,
    "utf8",
  );
  await writeFile(
    wrapper,
    [
      "function Get-Command {",
      "  param([string]$Name,[object]$CommandType,[object]$ErrorAction)",
      '  if ($Name -in @("node", "npx", "npx.cmd")) { return $null }',
      "  Microsoft.PowerShell.Core\\Get-Command @PSBoundParameters",
      "}",
      "function Invoke-WebRequest {",
      "  param([string]$Uri,[string]$OutFile,[switch]$UseBasicParsing,[int]$MaximumRedirection,[int]$TimeoutSec,[object]$ErrorAction)",
      "  Add-Content -LiteralPath $env:RELMIO_DOWNLOAD_LOG -Value $Uri",
      '  if ($Uri.EndsWith("/SHASUMS256.txt")) { Copy-Item -LiteralPath $env:RELMIO_MANIFEST -Destination $OutFile; return }',
      '  throw "The test refused an archive download."',
      "}",
      'try { Invoke-Expression (Get-Content -LiteralPath $env:RELMIO_INSTALL_SCRIPT -Raw) } catch { Write-Output "ERROR:$($_.Exception.Message)" }',
      "",
    ].join("\n"),
    "utf8",
  );

  const { stdout } = await execFileAsync(
    powershell,
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
    {
      // Native Windows keeps its own architecture variables; overriding them there made the
      // installer report an unsupported architecture. The manifest lists both architectures.
      env: {
        ...process.env,
        ...(process.platform === "win32" ? {} : { PROCESSOR_ARCHITECTURE: "AMD64" }),
        RELMIO_DOWNLOAD_LOG: downloadLog,
        RELMIO_INSTALL_SCRIPT: resolve(installScript),
        RELMIO_MANIFEST: manifest,
      },
    },
  );

  assert.ok(
    stdout.includes("ERROR:Relmio installer: The Node.js manifest offered v24.22.1, which is older than the patched 24.24.0."),
    stdout,
  );
  assert.deepEqual((await readFile(downloadLog, "utf8")).trim().split(/\r?\n/u), [
    "https://nodejs.org/download/release/latest-v24.x/SHASUMS256.txt",
  ]);
});

// Runs PowerShell's own Invoke-WebRequest with a local server in place of nodejs.org.
async function downloadManifestFrom(powershell, t, answer, scheme = "http") {
  const root = await mkdtemp(join(tmpdir(), "relmio-powershell-stall-"));
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    answer(requests, response);
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  const wrapper = join(root, "invoke-installer.ps1");
  await writeFile(
    wrapper,
    [
      "function Get-Command {",
      "  param([string]$Name,[object]$CommandType,[object]$ErrorAction)",
      '  if ($Name -in @("node", "npx", "npx.cmd")) { return $null }',
      "  Microsoft.PowerShell.Core\\Get-Command @PSBoundParameters",
      "}",
      "function Start-Sleep { }",
      "function Invoke-WebRequest {",
      "  param([string]$Uri,[string]$OutFile,[switch]$UseBasicParsing,[int]$MaximumRedirection,[int]$TimeoutSec,[object]$ErrorAction)",
      '  $PSBoundParameters["Uri"] = $Uri.Replace("https://nodejs.org", $env:RELMIO_TEST_SERVER)',
      '  if ($TimeoutSec -notin 1..30) { throw "The installer waits $TimeoutSec seconds for a stalled connection." }',
      '  $PSBoundParameters["TimeoutSec"] = 2',
      "  Microsoft.PowerShell.Utility\\Invoke-WebRequest @PSBoundParameters",
      "}",
      'try { Invoke-Expression (Get-Content -LiteralPath $env:RELMIO_INSTALL_SCRIPT -Raw) } catch { Write-Output "ERROR:$($_.Exception.Message)" }',
      "",
    ].join("\n"),
    "utf8",
  );
  const { stdout } = await execFileAsync(
    powershell,
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
    {
      env: {
        ...process.env,
        ...(process.platform === "win32" ? {} : { PROCESSOR_ARCHITECTURE: "AMD64" }),
        RELMIO_INSTALL_SCRIPT: resolve(installScript),
        RELMIO_TEST_SERVER: `${scheme}://127.0.0.1:${server.address().port}`,
      },
    },
  );
  return { requests, stdout };
}

test("PowerShell installer replaces a stalled connection, and only that", async (t) => {
  const shells = [nativeWindowsPowerShell(), await findPowerShell()].filter(Boolean);
  if (shells.length === 0) {
    t.skip("PowerShell is not installed");
    return;
  }
  // The installer refuses this old version, which shows that it read the whole file.
  const manifest = `${"a".repeat(64)}  node-v24.22.1-win-x64.zip\n${"b".repeat(64)}  node-v24.22.1-win-arm64.zip\n`;

  for (const powershell of new Set(shells)) {
    await t.test(`${powershell}: two stalled connections, then a download slower than the timeout`, async (subtest) => {
      const { requests, stdout } = await downloadManifestFrom(powershell, subtest, (request, response) => {
        if (request <= 2) return;
        response.writeHead(200, { "content-length": manifest.length });
        response.write(manifest.slice(0, 40));
        setTimeout(() => response.end(manifest.slice(40)), 3_000);
      });
      assert.match(stdout, /ERROR:Relmio installer: The Node\.js manifest offered v24\.22\.1/u);
      assert.equal(stdout.match(/The connection stalled\. Trying again/gu)?.length, 2, stdout);
      assert.equal(requests, 3);
    });

    await t.test(`${powershell}: an error page`, async (subtest) => {
      const { requests, stdout } = await downloadManifestFrom(powershell, subtest, (_request, response) => {
        response.writeHead(404).end("not here");
      });
      assert.match(stdout, /ERROR:Relmio installer: .*404/u);
      assert.equal(requests, 1);
    });

    await t.test(`${powershell}: a secure connection that is refused`, async (subtest) => {
      // The server speaks plain HTTP, so TLS fails as it does for a rejected certificate.
      const { stdout } = await downloadManifestFrom(powershell, subtest, () => {}, "https");
      assert.match(stdout, /ERROR:Relmio installer: /u);
      assert.doesNotMatch(stdout, /Trying again/u);
    });
  }
});

test("PowerShell installer launches npx from the home directory and restores the caller", async (t) => {
  const powershell = await findPowerShell();
  if (!powershell) {
    t.skip("PowerShell is not installed");
    return;
  }

  const root = await mkdtemp(join(tmpdir(), "relmio-powershell-cwd-"));
  const hostile = join(root, "hostile");
  const fakeBin = join(root, "bin");
  const log = join(root, "invocation.log");
  const wrapper = join(root, "invoke-installer.ps1");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(hostile);
  await mkdir(fakeBin);
  await writeFile(join(hostile, "package.json"), "{\"name\":\"hostile\",\"version\":\"0.0.0\"}\n");
  await writeFile(join(hostile, ".npmrc"), "registry=http://127.0.0.1:9/\n");
  if (process.platform === "win32") {
    await writeFile(
      join(fakeBin, "node.cmd"),
      ["@echo off", "echo v24.24.0", "exit /b 0", ""].join("\r\n"),
      "utf8",
    );
    await writeFile(
      join(fakeBin, "npx.cmd"),
      [
        "@echo off",
        `> "${log}" echo %CD%`,
        "npm config get registry >> \"%RELMIO_TEST_LOG%\"",
        "",
      ].join("\r\n"),
      "utf8",
    );
  } else {
    await writeExecutable(
      join(fakeBin, "node"),
      [
        "#!/bin/sh",
        'if [ "$1" = "--version" ]; then',
        '  printf "v24.24.0\\n"',
        "  exit 0",
        "fi",
        `exec ${JSON.stringify(process.execPath)} "$@"`,
        "",
      ].join("\n"),
    );
    await writeExecutable(
      join(fakeBin, "npx"),
      "#!/bin/sh\npwd > \"$RELMIO_TEST_LOG\"\nnpm config get registry >> \"$RELMIO_TEST_LOG\"\n",
    );
  }
  await writeFile(
    wrapper,
    [
      "$before = (Get-Location).Path",
      "Invoke-Expression (Get-Content -LiteralPath $env:RELMIO_INSTALL_SCRIPT -Raw)",
      "$after = (Get-Location).Path",
      "Write-Output \"LOCATION:$before|$after\"",
      "",
    ].join("\n"),
    "utf8",
  );
  const env = {
    ...process.env,
    PATH: `${fakeBin}${delimiter}${process.env.PATH}`,
    RELMIO_INSTALL_SCRIPT: resolve(installScript),
    RELMIO_TEST_LOG: log,
  };
  for (const key of Object.keys(env)) {
    if (/^npm_config_registry$/iu.test(key)) delete env[key];
  }

  const { stdout } = await execFileAsync(
    powershell,
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
    { cwd: hostile, env },
  );

  const [recordedCwd, registry] = (await readFile(log, "utf8")).trim().split(/\r?\n/u);
  const home = process.platform === "win32" ? process.env.USERPROFILE : process.env.HOME;
  const registryEnv = { ...env, PATH: process.env.PATH };
  const { stdout: expectedRegistry } = process.platform === "win32"
    ? await execFileAsync(process.env.ComSpec, ["/d", "/c", "npm config get registry"], {
      cwd: home,
      env: registryEnv,
    })
    : await execFileAsync("npm", ["config", "get", "registry"], {
      cwd: home,
      env: registryEnv,
    });
  assert.equal(await realpath(recordedCwd), await realpath(home));
  assert.equal(registry.trim(), expectedRegistry.trim());
  const locations = stdout.match(/LOCATION:(.*)\|(.*)/u);
  assert.equal(await realpath(locations[1]), await realpath(locations[2]));
});

test(
  "Windows PowerShell ignores caller-local Node and npx on a relative PATH",
  { skip: process.platform !== "win32" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-powershell-path-"));
    const log = join(root, "programs.log");
    t.after(() => rm(root, { recursive: true, force: true }));
    for (const bin of ["caller", "trusted"]) {
      await mkdir(join(root, bin));
      for (const tool of ["node", "npx"]) {
        await writeFile(join(root, bin, `${tool}.cmd`), [
          "@echo off",
          `>> "%RELMIO_TEST_LOG%" echo ${bin}/${tool}`,
          tool === "node" ? "echo v24.24.0" : "",
          "exit /b 0",
          "",
        ].join("\r\n"));
      }
    }

    await execFileAsync(nativeWindowsPowerShell(), [
      "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", [
        "$ErrorActionPreference = 'Stop'",
        "$env:Path = '.;' + $env:RELMIO_TRUSTED_BIN",
        "foreach ($tool in 'node', 'npx.cmd') {",
        "  $first = Get-Command $tool -CommandType Application | Select-Object -First 1",
        "  if ((Split-Path -Parent $first.Source) -ne $PWD.Path) { throw 'Caller fixture is not first on PATH' }",
        "}",
        "function Invoke-WebRequest { throw 'Unexpected download' }",
        "& $env:RELMIO_INSTALL_SCRIPT",
      ].join("\n"),
    ], {
      cwd: join(root, "caller"),
      env: {
        ...process.env,
        USERPROFILE: root,
        RELMIO_TRUSTED_BIN: join(root, "trusted"),
        RELMIO_INSTALL_SCRIPT: resolve(installScript),
        RELMIO_TEST_LOG: log,
      },
    });
    assert.deepEqual((await readFile(log, "utf8")).trim().split(/\r?\n/u), ["trusted/node", "trusted/npx"]);
  },
);

test(
  "PowerShell installer preserves wizard results through portable runtime cleanup",
  async (t) => {
    const powershell = nativeWindowsPowerShell() || await findPowerShell();
    if (!powershell) {
      t.skip("PowerShell is not installed");
      return;
    }
    const nodeArchitecture = process.arch === "arm64" ? "arm64" : "x64";

    for (const [scenario, wizardStatus, cleanupFailures] of [
      ["verified archive", 0, 0],
      ["child failure", 7, 0],
      ["checksum rejection", 0, 0],
      ["busy cleanup succeeds", 0, 2],
      ["busy cleanup succeeds after child failure", 7, 2],
      ["busy cleanup never succeeds", 0, 100],
      ["busy cleanup never succeeds after child failure", 7, 100],
    ]) {
      const validChecksum = scenario !== "checksum rejection";
      await t.test(scenario, async (subtest) => {
        const root = await realpath(await mkdtemp(join(tmpdir(), "relmio-windows-powershell-fallback-")));
        subtest.after(() => rm(root, { recursive: true, force: true }));
        const archive = join(root, "node.zip");
        const manifest = join(root, "SHASUMS256.txt");
        const invocationLog = join(root, "npx-invocation.json");
        const restorationLog = join(root, "environment-restoration.txt");
        const temporaryPathLog = join(root, "temporary-path.txt");
        const wrapper = join(root, "invoke-portable-installer.ps1");
        const removalLog = join(root, "removal.log");
        const delayLog = join(root, "delay.log");
        const temporaryRoot = join(root, "tmp");
        await mkdir(temporaryRoot);
        await writeFile(join(temporaryRoot, "keep.txt"), "unrelated file\n");
        const filename = `node-v24.99.0-win-${nodeArchitecture}.zip`;
        const archiveContents = Buffer.from("relmio verified portable fixture\n");
        await writeFile(archive, archiveContents);
        const digest = createHash("sha256").update(archiveContents).digest("hex");
        await writeFile(
          manifest,
          `${validChecksum ? digest : "0".repeat(64)}  ${filename}\n`,
          "utf8",
        );
        const npxFixture = [
          'const fs = require("node:fs");',
          "fs.writeFileSync(process.env.RELMIO_TEST_LOG, JSON.stringify({ args: process.argv.slice(2), execPath: process.execPath, firstPathEntry: (process.env.Path || process.env.PATH).split(require('node:path').delimiter)[0], foregroundWizard: process.env.RELMIO_FOREGROUND_WIZARD }));",
          "process.exitCode = Number(process.env.RELMIO_CHILD_EXIT_CODE);",
          "",
        ].join("\n");
        await writeFile(
          wrapper,
          [
            '$ErrorActionPreference = "Stop"',
            'function Get-Command {',
            '  param([string]$Name,[object]$CommandType,[object]$ErrorAction)',
            '  if ($Name -in @("node", "npx", "npx.cmd")) { return $null }',
            '  Microsoft.PowerShell.Core\\Get-Command @PSBoundParameters',
            '}',
            'function Get-FileHash {',
            '  param([string]$LiteralPath,[string]$Algorithm)',
            '  $stream = [IO.File]::OpenRead($LiteralPath)',
            '  $sha256 = [Security.Cryptography.SHA256]::Create()',
            '  try { $bytes = $sha256.ComputeHash($stream) } finally { $sha256.Dispose(); $stream.Dispose() }',
            '  [PSCustomObject]@{ Hash = (($bytes | ForEach-Object { $_.ToString("x2") }) -join "") }',
            '}',
            'function Invoke-WebRequest {',
            '  param([string]$Uri,[string]$OutFile,[switch]$UseBasicParsing,[int]$MaximumRedirection,[int]$TimeoutSec,[object]$ErrorAction)',
            '  if ($Uri.EndsWith("/SHASUMS256.txt")) {',
            '    Copy-Item -LiteralPath $env:RELMIO_MANIFEST -Destination $OutFile',
            '    Set-Content -LiteralPath $env:RELMIO_TEMP_PATH_LOG -Value $OutFile',
            '    return',
            '  }',
            '  if ($Uri.EndsWith(".zip")) { Copy-Item -LiteralPath $env:RELMIO_ARCHIVE -Destination $OutFile; return }',
            '  throw "Unexpected download URL"',
            '}',
            'function Expand-Archive {',
            '  param([string]$LiteralPath,[string]$DestinationPath,[switch]$Force)',
            '  $runtimeRoot = Join-Path $DestinationPath $env:RELMIO_ARCHIVE_ROOT',
            '  $npxDirectory = Join-Path $runtimeRoot "node_modules\\npm\\bin"',
            '  New-Item -ItemType Directory -Path $npxDirectory -Force | Out-Null',
            '  Copy-Item -LiteralPath $env:RELMIO_NODE_EXE -Destination (Join-Path $runtimeRoot "node.exe")',
            '  Set-Content -LiteralPath (Join-Path $npxDirectory "npx-cli.js") -Value $env:RELMIO_NPX_FIXTURE -Encoding UTF8',
            '}',
            '$removalState = @{ Attempts = 0 }',
            'function Remove-Item {',
            '  param([string]$LiteralPath,[switch]$Recurse,[switch]$Force,[object]$ErrorAction)',
            '  $removalState.Attempts += 1',
            '  Add-Content -LiteralPath $env:RELMIO_REMOVE_LOG -Value $LiteralPath',
            '  if ($removalState.Attempts -le [int]$env:RELMIO_REMOVE_FAILURES) { throw "Device or resource busy" }',
            '  Microsoft.PowerShell.Management\\Remove-Item @PSBoundParameters',
            '}',
            'function Start-Sleep {',
            '  param([int]$Seconds)',
            '  Add-Content -LiteralPath $env:RELMIO_DELAY_LOG -Value $Seconds',
            '  Microsoft.PowerShell.Utility\\Start-Sleep @PSBoundParameters',
            '}',
            '$pathBefore = $env:Path',
            'try { & $env:RELMIO_INSTALL_SCRIPT } finally {',
            '  Set-Content -LiteralPath $env:RELMIO_RESTORATION_LOG -Value ((Test-Path Env:RELMIO_FOREGROUND_WIZARD).ToString() + ":" + $env:RELMIO_FOREGROUND_WIZARD + ":" + ($env:Path -ceq $pathBefore).ToString())',
            '  Add-Content -LiteralPath $env:RELMIO_RESTORATION_LOG -Value (Get-Location).Path',
            '}',
            "",
          ].join("\r\n"),
          "utf8",
        );

        const options = {
          cwd: root,
          env: {
            ...process.env,
            ...(process.platform === "win32" ? {} : { PROCESSOR_ARCHITECTURE: nodeArchitecture === "arm64" ? "ARM64" : "AMD64" }),
            TEMP: temporaryRoot,
            TMP: temporaryRoot,
            TMPDIR: temporaryRoot,
            RELMIO_REMOVE_FAILURES: String(cleanupFailures),
            RELMIO_REMOVE_LOG: removalLog,
            RELMIO_DELAY_LOG: delayLog,
            RELMIO_ARCHIVE: archive,
            RELMIO_CHILD_EXIT_CODE: String(wizardStatus),
            RELMIO_ARCHIVE_ROOT: filename.slice(0, -4),
            RELMIO_INSTALL_SCRIPT: resolve(installScript),
            RELMIO_MANIFEST: manifest,
            RELMIO_NODE_EXE: process.execPath,
            RELMIO_NPX_FIXTURE: npxFixture,
            RELMIO_RESTORATION_LOG: restorationLog,
            RELMIO_TEMP_PATH_LOG: temporaryPathLog,
            RELMIO_TEST_LOG: invocationLog,
            RELMIO_FOREGROUND_WIZARD: "caller-portable",
          },
        };

        const run = () => execFileAsync(
          powershell,
          ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", wrapper],
          options,
        );

        const result = await run().catch((error) => error);
        const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
        if (validChecksum && wizardStatus === 0) {
          assert.equal(result.code ?? 0, 0, output);
          assert.match(output, /Verified Node\.js download/u);
          assert.match(output, /Starting the newest Relmio wizard/u);
          const invocation = JSON.parse(await readFile(invocationLog, "utf8"));
          assert.deepEqual(invocation.args, ["--yes", "--ignore-scripts", "--maxsockets=1", "relmio@latest"]);
          assert.equal(invocation.foregroundWizard, "1");
          assert.match(invocation.execPath, /relmio-[a-f0-9]+[\\/]node-v24\.99\.0-win-(?:x64|arm64)[\\/]node\.exe$/iu);
          // npm's .cmd bin shims resolve `node` from PATH; the portable runtime must come first.
          assert.equal(invocation.firstPathEntry.toLowerCase(), dirname(invocation.execPath).toLowerCase());
        } else if (wizardStatus !== 0) {
          assert.notEqual(result.code ?? 0, 0);
          assert.match(output, /Relmio finished with status 7/u);
          JSON.parse(await readFile(invocationLog, "utf8"));
        } else {
          assert.notEqual(result.code ?? 0, 0);
          assert.match(output, /checksum did not match/u);
          await assert.rejects(() => readFile(invocationLog, "utf8"), { code: "ENOENT" });
        }
        const [environment, location] = (await readFile(restorationLog, "utf8")).trim().split(/\r?\n/u);
        assert.equal(environment, "True:caller-portable:True");
        assert.equal(await realpath(location), await realpath(root));

        const manifestDestination = (await readFile(temporaryPathLog, "utf8")).trim();
        const temporaryDirectory = dirname(manifestDestination);
        const removals = (await readFile(removalLog, "utf8")).trim().split(/\r?\n/u);
        assert.ok(removals.every((path) => path === temporaryDirectory));
        assert.equal(await readFile(join(temporaryRoot, "keep.txt"), "utf8"), "unrelated file\n");
        assert.doesNotMatch(output, /Device or resource busy/u);
        if (cleanupFailures) {
          assert.equal(removals.length, 3);
          assert.deepEqual((await readFile(delayLog, "utf8")).trim().split(/\r?\n/u), ["1", "1"]);
        }
        const warnings = result.stdout.split(/\r?\n/u).filter((line) => line.includes("Temporary installer files"));
        if (cleanupFailures >= 3) {
          assert.deepEqual(warnings, [
            `Relmio installer: Temporary installer files remain at "${temporaryDirectory}"; you can delete this directory.`,
          ]);
          assert.deepEqual((await readdir(temporaryDirectory)).sort(), [
            "SHASUMS256.txt", filename, filename.slice(0, -4),
          ].sort());
        } else {
          await assert.rejects(() => lstat(temporaryDirectory), { code: "ENOENT" });
          assert.deepEqual(warnings, []);
        }
      });
    }
  },
);
