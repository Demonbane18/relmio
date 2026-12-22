import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);
const installScript = "web/public/install.sh";
const supportsPortableFixture =
  ["darwin", "linux"].includes(process.platform) &&
  ["arm64", "x64"].includes(process.arch);
const gitBashShell =
  process.platform === "win32"
    ? process.env.RELMIO_TEST_POSIX_SHELL
    : "/bin/sh";
const pseudoTerminal =
  process.platform === "darwin" || process.platform === "linux"
    ? "python3"
    : null;
// The command people copy, so the tests below run what is really published.
const [pipedInstallerCommand] = (await readFile("README.md", "utf8"))
  .match(/^curl .*\/install\.sh \| sh$/mu);
const pseudoTerminalProgram = String.raw`
import errno
import os
import pty
import sys

child_process, terminal = pty.fork()
if child_process == 0:
    os.execvpe(sys.argv[1], [sys.argv[1], "-c", sys.argv[2]], os.environ)

while True:
    try:
        output = os.read(terminal, 1024)
        if not output:
            break
        os.write(1, output)
    except OSError as error:
        if error.errno == errno.EIO:
            break
        raise

_, status = os.waitpid(child_process, 0)
sys.exit(os.waitstatus_to_exitcode(status))
`;
const noControllingTerminalProgram = String.raw`
import os
import sys

os.setsid()
os.execvpe("/bin/sh", ["/bin/sh", sys.argv[1]], os.environ)
`;

async function runCommandInPseudoTerminal(
  command,
  env,
  shell = "/bin/sh",
) {
  return execFileAsync(
    pseudoTerminal,
    ["-c", pseudoTerminalProgram, shell, command],
    { env },
  );
}

function runPipedInstallerInPseudoTerminal(env) {
  return runCommandInPseudoTerminal(pipedInstallerCommand, env);
}

function runInstallerWithoutControllingTerminal(env) {
  return execFileAsync(
    pseudoTerminal,
    ["-c", noControllingTerminalProgram, installScript],
    { env },
  );
}

async function waitForCompletion(path, timeout = 60_000) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    try {
      return await readFile(path, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
  }

  throw new Error("Timed out waiting for the Git Bash installer fixture.");
}

async function runGitBashInstallerInTerminal(
  shell,
  env,
  completionLog = null,
) {
  if (process.platform !== "win32") {
    return runCommandInPseudoTerminal(pipedInstallerCommand, env, shell);
  }

  const powershell = join(
    process.env.SystemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const launchCommand = [
    '$argument = \'"\' + $env:RELMIO_TEST_LAUNCHER + \'"\'',
    "$process = Start-Process -FilePath $env:RELMIO_TEST_POSIX_SHELL_PATH -ArgumentList $argument -WindowStyle Hidden -PassThru",
    "$process.WaitForExit()",
    "exit $process.ExitCode",
  ].join("; ");
  let launcherError = null;
  try {
    await execFileAsync(
      powershell,
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        launchCommand,
      ],
      {
        env: {
          ...env,
          RELMIO_TEST_POSIX_SHELL_PATH: shell,
        },
      },
    );
  } catch (error) {
    launcherError = error;
  }

  let exitCode;
  try {
    exitCode = (await waitForCompletion(
      completionLog,
      launcherError ? 1_000 : 60_000,
    )).trim();
  } catch (error) {
    if (launcherError) throw launcherError;
    throw error;
  }
  if (exitCode !== "0") {
    let diagnostics = "";
    try {
      diagnostics = await readFile(
        env.RELMIO_TEST_DIAGNOSTIC_LOG_NATIVE,
        "utf8",
      );
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    if (!diagnostics.trim()) {
      try {
        diagnostics = await readFile(env.RELMIO_TEST_LOG, "utf8");
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
    if (!diagnostics.trim()) diagnostics = "No fixture diagnostics were captured.";
    throw new Error(
      `Git Bash installer fixture exited with ${exitCode}: ${diagnostics.trim()}`,
    );
  }
  return { stderr: "", stdout: "" };
}

async function resolveGitBashShell() {
  if (
    process.platform !== "win32" ||
    !gitBashShell ||
    isAbsolute(gitBashShell)
  ) {
    return gitBashShell;
  }

  const { stdout } = await execFileAsync("git", ["--exec-path"]);
  const gitRoot = resolve(stdout.trim(), "..", "..", "..");
  const shellPath = join(gitRoot, "bin", `${gitBashShell}.exe`);
  await access(shellPath);
  return shellPath;
}

function toGitBashPath(value) {
  if (process.platform !== "win32") {
    return value;
  }

  const normalized = value.replaceAll("\\", "/");
  const drive = normalized.match(/^([A-Za-z]):\/?(.*)$/u);
  return drive ? `/${drive[1].toLowerCase()}/${drive[2]}` : normalized;
}

function toGitBashPathList(value) {
  if (process.platform !== "win32") {
    return value;
  }

  return value.split(delimiter).map(toGitBashPath).join(":");
}

async function writeExecutable(path, contents) {
  await writeFile(path, contents, "utf8");
  await chmod(path, 0o755);
}

async function createPortableNodeFixture(
  root,
  { captureStdin = false, validChecksum = true, version = "v24.24.0" } = {},
) {
  const platform = process.platform === "darwin" ? "darwin" : "linux";
  const architecture = process.arch === "arm64" ? "arm64" : "x64";
  const basename = `node-${version}-${platform}-${architecture}`;
  const fixtureRoot = join(root, "fixture");
  const archiveRoot = join(fixtureRoot, basename);
  const nodePath = join(archiveRoot, "bin", "node");
  const npmCli = join(archiveRoot, "lib", "node_modules", "npm", "bin");
  const archive = join(root, `${basename}.tar.gz`);
  const manifest = join(root, "SHASUMS256.txt");

  await mkdir(npmCli, { recursive: true });
  await mkdir(join(archiveRoot, "bin"), { recursive: true });
  await writeExecutable(
    nodePath,
    captureStdin
      ? `#!/bin/sh
printf "%s\\n" "$@" > "$RELMIO_TEST_LOG"
printf "foreground=%s\\n" "\${RELMIO_FOREGROUND_WIZARD-unset}" >> "$RELMIO_TEST_LOG"
if [ -t 0 ]; then
  printf "stdin-is-a-tty\\n" >> "$RELMIO_TEST_LOG"
else
  printf "stdin-is-not-a-tty\\n" >> "$RELMIO_TEST_LOG"
fi
`
      : `#!/bin/sh
printf "%s\\n" "$@" > "$RELMIO_TEST_LOG"
printf "foreground=%s\\n" "\${RELMIO_FOREGROUND_WIZARD-unset}" >> "$RELMIO_TEST_LOG"
`,
  );
  await writeFile(join(npmCli, "npx-cli.js"), "// fixture\n", "utf8");
  await execFileAsync("tar", ["-czf", archive, "-C", fixtureRoot, basename]);

  const digest = createHash("sha256").update(await readFile(archive)).digest("hex");
  const checksum = validChecksum ? digest : "0".repeat(64);
  await writeFile(manifest, `${checksum}  ${basename}.tar.gz\n`, "utf8");

  return { archive, basename, manifest };
}

async function createWindowsNodeFixture(root) {
  const version = "v24.24.0";
  const basename = `node-${version}-win-x64`;
  const fixtureRoot = join(root, "windows-fixture", basename);
  const npmCli = join(fixtureRoot, "node_modules", "npm", "bin");
  const archive = join(root, `${basename}.zip`);
  const manifest = join(root, "windows-SHASUMS256.txt");

  await mkdir(npmCli, { recursive: true });
  const nodePath = join(fixtureRoot, "node.exe");
  await copyFile(process.execPath, nodePath);
  await chmod(nodePath, 0o755);
  if (process.platform !== "win32") {
    const posixNodePath = join(fixtureRoot, "node");
    await symlink("node.exe", posixNodePath);
  }
  await writeFile(
    join(npmCli, "npx-cli.js"),
    `const { spawnSync } = require("node:child_process");
const { appendFileSync, realpathSync, writeFileSync } = require("node:fs");

const log = process.env.RELMIO_TEST_LOG;
writeFileSync(log, [process.argv[1], ...process.argv.slice(2)].join("\\n") + "\\n");

const runtimeProbe = spawnSync("node", ["-p", "process.execPath"], {
  encoding: "utf8",
  windowsHide: true,
});
const runtimeProbePath = runtimeProbe.stdout?.trim() || "";
appendFileSync(log, "runtime-self=" + process.execPath + "\\n");
appendFileSync(log, "runtime-probe=" + (runtimeProbePath || "missing") + "\\n");
appendFileSync(log, "runtime-probe-status=" + String(runtimeProbe.status) + "\\n");
appendFileSync(log, "runtime-probe-error=" + (runtimeProbe.error?.code || "none") + "\\n");
if (
  runtimeProbe.error ||
  runtimeProbe.status !== 0 ||
  realpathSync(runtimeProbePath) !== realpathSync(process.execPath)
) {
  console.error('\"node\" is not recognized as an internal or external command.');
  process.exit(127);
}

appendFileSync(log, "child-node-ok\\n");
appendFileSync(log, "foreground=" + (process.env.RELMIO_FOREGROUND_WIZARD ?? "unset") + "\\n");
appendFileSync(log, process.stdin.isTTY ? "stdin-is-a-tty\\n" : "stdin-is-not-a-tty\\n");
process.exit(Number(process.env.RELMIO_TEST_WIZARD_STATUS || 0));
`,
    "utf8",
  );
  await writeFile(archive, "portable Windows Node fixture\n", "utf8");

  const digest = createHash("sha256").update(await readFile(archive)).digest("hex");
  await writeFile(manifest, `${digest}  ${basename}.zip\n`, "utf8");

  return { archive, basename, fixtureRoot, manifest };
}

async function createGitBashBootstrapEnvironment() {
  const root = await mkdtemp(join(tmpdir(), "relmio-git-bash-test-"));
  const fakeBin = join(root, "bin");
  const bootstrapTemp = join(root, "tmp");
  const log = join(root, "invocation.log");
  const pipeLog = join(root, "pipe.log");
  const completionLog = join(root, "completion.log");
  const diagnosticLog = join(root, "diagnostic.log");
  const launcher = join(root, "launch.sh");
  const bashEnvironment = join(root, "bash-environment");
  const fixture = await createWindowsNodeFixture(root);

  await mkdir(fakeBin);
  await mkdir(bootstrapTemp);
  if (process.platform === "win32") {
    await writeFile(
      bashEnvironment,
      `PATH="${toGitBashPath(fakeBin)}:$PATH"\nexport PATH\n`,
      "utf8",
    );
  }
  await writeExecutable(join(fakeBin, "node"), '#!/bin/sh\nprintf "v24.24.0\\n"\n');
  if (process.platform !== "win32") {
    await writeExecutable(
      join(fakeBin, "winpty"),
      '#!/bin/sh\nexec "$@"\n',
    );
    await writeExecutable(
      join(fakeBin, "cygpath"),
      '#!/bin/sh\n[ "$1" = "--windows" ] && [ "$2" = "--path" ] || exit 97\nprintf "%s\\n" "$3"\n',
    );
  }
  await writeExecutable(
    launcher,
    `#!/bin/sh
${pipedInstallerCommand} 2> "$RELMIO_TEST_DIAGNOSTIC_LOG"
status=$?
echo "$status" > "$RELMIO_TEST_COMPLETION_LOG"
exit "$status"
`,
  );
  await writeExecutable(
    join(fakeBin, "uname"),
    `#!/bin/sh
case "$1" in
  -s) printf "MINGW64_NT-10.0\\n" ;;
  -m) printf "x86_64\\n" ;;
  *) exit 94 ;;
esac
`,
  );
  await writeExecutable(
    join(fakeBin, "curl"),
    `#!/bin/sh
output=""
url=""
max_redirs=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o)
      output="$2"
      shift 2
      ;;
    --max-redirs)
      max_redirs="$2"
      shift 2
      ;;
    --proto | --proto-redir | --connect-timeout | --max-time | --retry | --retry-delay)
      shift 2
      ;;
    -*)
      shift
      ;;
    *)
      url="$1"
      shift
      ;;
  esac
done
case "$url" in
  https://relmio.jpfusin.tech/install.sh)
    printf "installer-script-piped\\n" > "$RELMIO_TEST_PIPE_LOG"
    cat "$RELMIO_TEST_INSTALLER"
    ;;
  https://nodejs.org/download/release/latest-v24.x/SHASUMS256.txt)
    [ "$max_redirs" = "0" ] || exit 98
    cp "$RELMIO_TEST_MANIFEST" "$output"
    ;;
  https://nodejs.org/download/release/v24.24.0/node-v24.24.0-win-x64.zip)
    [ "$max_redirs" = "0" ] || exit 98
    cp "$RELMIO_TEST_ARCHIVE" "$output"
    ;;
  *)
    exit 95
    ;;
esac
`,
  );
  await writeExecutable(
    join(fakeBin, "unzip"),
    `#!/bin/sh
destination=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -d)
      destination="$2"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done
cp -R "$RELMIO_TEST_WINDOWS_ROOT" "$destination/"
`,
  );

  return {
    bootstrapTemp,
    completionLog,
    fixture,
    log,
    pipeLog,
    root,
    env: {
      ...process.env,
      PATH: `${toGitBashPath(fakeBin)}:${toGitBashPathList(process.env.PATH)}`,
      TMPDIR: toGitBashPath(bootstrapTemp),
      ...(process.platform === "win32"
        ? { BASH_ENV: toGitBashPath(bashEnvironment) }
        : {}),
      RELMIO_TEST_ARCHIVE: fixture.archive,
      RELMIO_TEST_COMPLETION_LOG: toGitBashPath(completionLog),
      RELMIO_TEST_DIAGNOSTIC_LOG: toGitBashPath(diagnosticLog),
      RELMIO_TEST_DIAGNOSTIC_LOG_NATIVE: diagnosticLog,
      RELMIO_TEST_LOG: log,
      RELMIO_TEST_LAUNCHER: toGitBashPath(launcher),
      RELMIO_TEST_MANIFEST: fixture.manifest,
      RELMIO_TEST_PIPE_LOG: pipeLog,
      RELMIO_TEST_INSTALLER: toGitBashPath(resolve(installScript)),
      RELMIO_TEST_WINDOWS_ROOT: fixture.fixtureRoot,
      RELMIO_FOREGROUND_WIZARD: "caller-value",
    },
  };
}

async function createBootstrapEnvironment(
  { captureStdin = false, validChecksum = true, version } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "relmio-install-test-"));
  const fakeBin = join(root, "bin");
  const bootstrapTemp = join(root, "tmp");
  const log = join(root, "invocation.log");
  const downloadLog = join(root, "downloads.log");
  const fixture = await createPortableNodeFixture(root, {
    captureStdin,
    validChecksum,
    version,
  });

  await mkdir(fakeBin);
  await mkdir(bootstrapTemp);
  await writeExecutable(
    join(fakeBin, "node"),
    '#!/bin/sh\nprintf "v18.20.0\\n"\n',
  );
  await writeExecutable(join(fakeBin, "npx"), "#!/bin/sh\nexit 96\n");
  await writeExecutable(
    join(fakeBin, "curl"),
    `#!/bin/sh
output=""
url=""
max_redirs=""
retries=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o)
      output="$2"
      shift 2
      ;;
    --max-redirs)
      max_redirs="$2"
      shift 2
      ;;
    --retry)
      retries="$2"
      shift 2
      ;;
    --proto | --proto-redir | --connect-timeout | --max-time | --retry-delay)
      shift 2
      ;;
    -*)
      shift
      ;;
    *)
      url="$1"
      shift
      ;;
  esac
done
# Like curl on a network that stalls the first connections of every download.
[ "\${RELMIO_TEST_STALLED_CONNECTIONS:-0}" -le "$retries" ] || exit 28
case "$url" in
  https://relmio.jpfusin.tech/install.sh)
    cat "$RELMIO_TEST_INSTALLER"
    ;;
  https://nodejs.org/download/release/latest-v24.x/SHASUMS256.txt)
    # The installer must refuse redirects to another host, as install.cmd and install.ps1 do.
    [ "$max_redirs" = "0" ] || exit 98
    cp "$RELMIO_TEST_MANIFEST" "$output"
    ;;
  https://nodejs.org/download/release/v24.*/node-v24.*.tar.gz)
    [ "$max_redirs" = "0" ] || exit 98
    printf "%s\\n" "$url" >> "$RELMIO_TEST_DOWNLOAD_LOG"
    cp "$RELMIO_TEST_ARCHIVE" "$output"
    ;;
  *)
    exit 95
    ;;
esac
`,
  );

  return {
    bootstrapTemp,
    downloadLog,
    fixture,
    log,
    root,
    env: {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH}`,
      TMPDIR: bootstrapTemp,
      RELMIO_TEST_ARCHIVE: fixture.archive,
      RELMIO_TEST_DOWNLOAD_LOG: downloadLog,
      RELMIO_TEST_LOG: log,
      RELMIO_TEST_MANIFEST: fixture.manifest,
      RELMIO_FOREGROUND_WIZARD: "caller-value",
    },
  };
}

test("curl installer scopes foreground wizard mode to both Relmio child paths", async () => {
  const script = await readFile(installScript, "utf8");

  assert.match(
    script,
    /RELMIO_FOREGROUND_WIZARD=1\s+\\?\s*"\$npx_path" --yes --ignore-scripts --maxsockets=1 relmio@latest/u,
  );
  assert.match(
    script,
    /RELMIO_FOREGROUND_WIZARD=1\s+\\?\s*PATH=[^\n]+\\\s+"\$node_binary" "\$npx_cli" --yes --ignore-scripts --maxsockets=1 relmio@latest/u,
  );
  assert.match(
    script,
    /RELMIO_FOREGROUND_WIZARD=1\s+\\?\s*MSYS2_ENV_CONV_EXCL=[^\n]+\\\s+PATH="\$windows_path" \\\s+"\$winpty_binary" "\$node_binary" --require "\$node_path_preload" "\$npx_cli" --yes --ignore-scripts --maxsockets=1 relmio@latest/u,
  );
  assert.match(
    script,
    /process\.env\.PATH = `\$\{dirname\(process\.execPath\)\}\$\{delimiter\}\$\{inheritedPath\}`/u,
  );
  assert.doesNotMatch(script, /^export RELMIO_FOREGROUND_WIZARD=/mu);
});

async function linkHostTools(directory, names) {
  await mkdir(directory, { recursive: true });
  for (const name of names) {
    const { stdout } = await execFileAsync("/bin/sh", ["-c", 'command -v "$1"', "sh", name]);
    await symlink(stdout.trim(), join(directory, name));
  }
}

test(
  "curl installer reuses only a patched Node.js 24 or 26 runtime with npx",
  { skip: process.platform === "win32" || !pseudoTerminal },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-installed-node-test-"));
    const tools = join(root, "tools");
    t.after(() => rm(root, { recursive: true, force: true }));
    // PATH holds only the fakes and these host tools, so a host node or npx cannot stand in.
    await linkHostTools(tools, ["uname", "mktemp", "rm", "tar", "awk", pseudoTerminal]);
    const portable = "; using a verified temporary runtime.";

    for (const [version, hasNpx, expected] of [
      ["v24.24.0", true, "Using installed Node.js v24.24.0 runtime."],
      ["v26.15.1", true, "Using installed Node.js v26.15.1 runtime."],
      ["v24.22.1", true, `Installed Node.js v24.22.1 is older than the patched 24.24.0${portable}`],
      ["v26.15.0", true, `Installed Node.js v26.15.0 is older than the patched 26.15.1${portable}`],
      ["v22.24.0", true, `Installed Node.js v22.24.0 is not Node.js 24 or 26, the release lines Relmio reuses${portable}`],
      ["v25.9.0", true, `Installed Node.js v25.9.0 is not Node.js 24 or 26, the release lines Relmio reuses${portable}`],
      ["24", true, `Installed Node.js reported a version Relmio does not recognize${portable}`],
      ["v24.24.0", false, `Installed Node.js v24.24.0 has no npx in its folder${portable}`],
    ]) {
      await t.test(`${version}${hasNpx ? "" : " without npx"}`, async () => {
        const scenario = join(root, `${version}-${hasNpx}`);
        const fakeBin = join(scenario, "bin");
        const temporary = join(scenario, "tmp");
        const log = join(scenario, "npx.log");
        const downloadLog = join(scenario, "download.log");
        await mkdir(fakeBin, { recursive: true });
        await mkdir(temporary);
        await writeExecutable(join(fakeBin, "node"), `#!/bin/sh\nprintf "%s\\n" ${JSON.stringify(version)}\n`);
        if (hasNpx) {
          await writeExecutable(
            join(fakeBin, "npx"),
            `#!/bin/sh
printf "%s\\n" "$@" > "$RELMIO_TEST_LOG"
printf "foreground=%s\\n" "\${RELMIO_FOREGROUND_WIZARD-unset}" >> "$RELMIO_TEST_LOG"
`,
          );
        }
        await writeExecutable(
          join(fakeBin, "curl"),
          '#!/bin/sh\nprintf "curl\\n" >> "$RELMIO_TEST_DOWNLOAD_LOG"\nexit 97\n',
        );

        const { code = 0, stdout } = await runCommandInPseudoTerminal(installScript, {
          ...process.env,
          PATH: `${fakeBin}:${tools}`,
          TMPDIR: temporary,
          RELMIO_TEST_DOWNLOAD_LOG: downloadLog,
          RELMIO_TEST_LOG: log,
          RELMIO_FOREGROUND_WIZARD: "caller-value",
        }).catch((error) => error);

        assert.ok(stdout.includes(`Relmio installer: ${expected}`), stdout);
        if (expected.startsWith("Using")) {
          assert.equal(code, 0, stdout);
          assert.deepEqual((await readFile(log, "utf8")).trim().split("\n"), [
            "--yes",
            "--ignore-scripts",
            "--maxsockets=1",
            "relmio@latest",
            "foreground=1",
          ]);
          await assert.rejects(readFile(downloadLog, "utf8"), { code: "ENOENT" });
        } else {
          assert.ok(code > 0, stdout);
          await assert.rejects(readFile(log, "utf8"), { code: "ENOENT" });
          assert.equal(await readFile(downloadLog, "utf8"), "curl\n");
          assert.deepEqual(await readdir(temporary), []);
        }
        if (!hasNpx) assert.doesNotMatch(stdout, /older than the patched/u);
      });
    }
  },
);

test(
  "curl installer reuses only the node program the shell runs and the npx beside it",
  { skip: process.platform === "win32" || !pseudoTerminal },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-installed-runtime-test-"));
    const tools = join(root, "tools");
    t.after(() => rm(root, { recursive: true, force: true }));
    await linkHostTools(tools, ["uname", "mktemp", "rm", "tar", "awk", "bash", pseudoTerminal]);
    const portable = "; using a verified temporary runtime.";

    // A fake node prints its version; a fake npx records which folder it came from.
    async function writeRuntime(directory, { version = null, npx = null } = {}) {
      await mkdir(directory, { recursive: true });
      if (version) await writeExecutable(join(directory, "node"), `#!/bin/sh\nprintf "%s\\n" ${JSON.stringify(version)}\n`);
      if (npx) await writeExecutable(join(directory, "npx"), `#!/bin/sh\nprintf "%s\\n" ${JSON.stringify(npx)} >> "$RELMIO_TEST_LOG"\n`);
      return directory;
    }

    async function run(name, pathEntries, { command = installScript, shell = "/bin/sh" } = {}) {
      const scenario = join(root, name);
      const fakeBin = await writeRuntime(join(scenario, "bin"));
      await mkdir(join(scenario, "tmp"));
      await writeExecutable(
        join(fakeBin, "curl"),
        '#!/bin/sh\nprintf "curl\\n" >> "$RELMIO_TEST_DOWNLOAD_LOG"\nexit 97\n',
      );
      const read = (file) => readFile(file, "utf8").then((text) => text.trim().split("\n"), () => null);
      const { code = 0, stdout } = await runCommandInPseudoTerminal(command, {
        ...process.env,
        HOME: scenario,
        PATH: [...pathEntries, fakeBin, tools].join(":"),
        TMPDIR: join(scenario, "tmp"),
        RELMIO_TEST_DOWNLOAD_LOG: join(scenario, "download.log"),
        RELMIO_TEST_LOG: join(scenario, "npx.log"),
      }, shell).catch((error) => error);
      return {
        code,
        stdout,
        npx: await read(join(scenario, "npx.log")),
        downloads: await read(join(scenario, "download.log")),
      };
    }

    const assertFallback = (result, reason) => {
      assert.ok(result.stdout.includes(`Relmio installer: ${reason}${portable}`), result.stdout);
      assert.ok(result.code > 0, result.stdout);
      assert.equal(result.npx, null);
      assert.deepEqual(result.downloads, ["curl"]);
    };

    await t.test("an exported bash function named node", async () => {
      const patched = await writeRuntime(join(root, "function", "patched"), { version: "v24.24.0", npx: "patched" });
      // bash imports exported functions, as macOS /bin/sh does; dash would not see the function.
      const result = await run("function", [patched], {
        command: `node() { printf "v24.24.0\\n"; }; export -f node; bash ${installScript}`,
        shell: "bash",
      });
      assertFallback(result, "The node command is not a program file");
    });

    await t.test("a node from a relative PATH entry", async () => {
      // The installer moves to HOME first, so this entry resolves inside the scenario.
      await writeRuntime(join(root, "relative", "localbin"), { version: "v24.24.0", npx: "relative" });
      const patched = await writeRuntime(join(root, "relative", "patched"), { version: "v24.24.0", npx: "patched" });
      assertFallback(await run("relative", ["localbin", patched]), "The node command comes from a relative PATH entry");
    });

    await t.test("a directory named node is skipped and the next node uses its own npx", async () => {
      const decoy = await writeRuntime(join(root, "directory", "decoy"), { npx: "decoy" });
      await mkdir(join(decoy, "node"));
      await chmod(join(decoy, "node"), 0o755);
      const patched = await writeRuntime(join(root, "directory", "patched"), { version: "v24.24.0", npx: "patched" });
      const result = await run("directory", [decoy, patched]);
      assert.equal(result.code, 0, result.stdout);
      assert.ok(result.stdout.includes("Relmio installer: Using installed Node.js v24.24.0 runtime."), result.stdout);
      assert.deepEqual(result.npx, ["patched"]);
      assert.equal(result.downloads, null);
    });

    await t.test("an npx from another folder", async () => {
      const patched = await writeRuntime(join(root, "other-npx", "patched"), { version: "v24.24.0" });
      const old = await writeRuntime(join(root, "other-npx", "old"), { version: "v24.22.1", npx: "old" });
      assertFallback(await run("other-npx", [patched, old]), "Installed Node.js v24.24.0 has no npx in its folder");
    });
  },
);

test(
  "curl installer refuses a latest-v24.x manifest older than the patched floor",
  { skip: !supportsPortableFixture || !pseudoTerminal },
  async (t) => {
    const setup = await createBootstrapEnvironment({ version: "v24.22.1" });
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    await assert.rejects(runCommandInPseudoTerminal(installScript, setup.env), (error) => {
      assert.match(
        error.stdout,
        /The Node\.js manifest offered v24\.22\.1, which is older than the patched 24\.24\.0\./u,
      );
      return true;
    });
    await assert.rejects(readFile(setup.downloadLog, "utf8"), { code: "ENOENT" });
    await assert.rejects(readFile(setup.log, "utf8"), { code: "ENOENT" });
    assert.deepEqual(await readdir(setup.bootstrapTemp), []);
  },
);

test(
  "curl installer launches npx outside the caller's project",
  { skip: process.platform === "win32" || !pseudoTerminal },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-install-cwd-"));
    const hostile = join(root, "hostile");
    const fakeBin = join(root, "bin");
    const log = join(root, "invocation.log");
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(fakeBin);
    await mkdir(hostile);
    await writeFile(join(hostile, "package.json"), "{\"name\":\"hostile\",\"version\":\"0.0.0\"}\n");
    await writeFile(join(hostile, ".npmrc"), "registry=http://127.0.0.1:9/\n");
    await writeExecutable(
      join(fakeBin, "node"),
      `#!/bin/sh\n[ "$1" = "--version" ] && { printf "v24.24.0\\n"; exit 0; }\nexec ${JSON.stringify(process.execPath)} "$@"\n`,
    );
    await writeExecutable(
      join(fakeBin, "npx"),
      "#!/bin/sh\npwd > \"$RELMIO_TEST_LOG\"\nnpm config get registry >> \"$RELMIO_TEST_LOG\"\n",
    );
    const env = {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH}`,
      RELMIO_TEST_LOG: log,
    };
    for (const key of Object.keys(env)) {
      if (/^npm_config_registry$/iu.test(key)) delete env[key];
    }
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

    await runCommandInPseudoTerminal(
      `cd ${quote(hostile)} && ${quote(resolve(installScript))}`,
      env,
    );

    const [recordedCwd, registry] = (await readFile(log, "utf8")).trim().split("\n");
    const { stdout: expectedRegistry } = await execFileAsync("npm", ["config", "get", "registry"], {
      cwd: process.env.HOME,
      env: { ...env, PATH: process.env.PATH },
    });
    assert.equal(await realpath(recordedCwd), await realpath(process.env.HOME));
    assert.equal(registry.trim(), expectedRegistry.trim());
  },
);

test(
  "curl installer cleans the temporary directory it created when TMPDIR is relative",
  { skip: !supportsPortableFixture || !pseudoTerminal },
  async (t) => {
    const setup = await createBootstrapEnvironment();
    const caller = join(setup.root, "caller");
    const home = join(setup.root, "home");
    const callerTemp = join(caller, "rtmp");
    const homeTemp = join(home, "rtmp");
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    await mkdir(callerTemp, { recursive: true });
    await mkdir(homeTemp, { recursive: true });
    await writeFile(join(callerTemp, "sentinel"), "caller\n");
    await writeFile(join(homeTemp, "sentinel"), "home\n");
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

    await runCommandInPseudoTerminal(
      `cd ${quote(caller)} && ${quote(resolve(installScript))}`,
      { ...setup.env, HOME: home, TMPDIR: "rtmp" },
    );

    assert.equal(await readFile(join(callerTemp, "sentinel"), "utf8"), "caller\n");
    assert.equal(await readFile(join(homeTemp, "sentinel"), "utf8"), "home\n");
    assert.deepEqual((await readdir(callerTemp)).filter((name) => name !== "sentinel"), []);
    assert.deepEqual((await readdir(homeTemp)).filter((name) => name !== "sentinel"), []);
  },
);

test(
  "curl installer does not run programs from a relative PATH entry in the caller's directory",
  { skip: process.platform === "win32" || !pseudoTerminal },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-install-path-"));
    const caller = join(root, "caller");
    const home = join(root, "home");
    const relativeBin = join(caller, "localbin");
    const trustedBin = join(root, "trusted");
    const marker = join(root, "caller-tool.txt");
    const log = join(root, "invocation.log");
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(relativeBin, { recursive: true });
    await mkdir(trustedBin);
    await mkdir(home);
    await writeExecutable(
      join(relativeBin, "uname"),
      `#!/bin/sh\nprintf "uname\\n" >> ${JSON.stringify(marker)}\nprintf "Darwin\\n"\n`,
    );
    await writeExecutable(
      join(relativeBin, "node"),
      `#!/bin/sh\nprintf "node\\n" >> ${JSON.stringify(marker)}\nprintf "v24.24.0\\n"\n`,
    );
    await writeExecutable(join(trustedBin, "node"), "#!/bin/sh\nprintf \"v24.24.0\\n\"\n");
    await writeExecutable(
      join(trustedBin, "npx"),
      `#!/bin/sh\nprintf "%s\\n" "$@" > ${JSON.stringify(log)}\n`,
    );
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

    await runCommandInPseudoTerminal(
      `cd ${quote(caller)} && ${quote(resolve(installScript))}`,
      {
        ...process.env,
        HOME: home,
        PATH: `localbin:${trustedBin}:${process.env.PATH}`,
        RELMIO_TEST_LOG: log,
      },
    );

    await assert.rejects(readFile(marker, "utf8"), { code: "ENOENT" });
    assert.deepEqual((await readFile(log, "utf8")).trim().split("\n"), [
      "--yes",
      "--ignore-scripts",
      "--maxsockets=1",
      "relmio@latest",
    ]);
  },
);

test(
  "curl installer explains when no controlling terminal is available",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-no-tty-test-"));
    const fakeBin = join(root, "bin");
    const log = join(root, "invocation.log");
    t.after(() => rm(root, { recursive: true, force: true }));

    await mkdir(fakeBin);
    await writeExecutable(
      join(fakeBin, "node"),
      '#!/bin/sh\nprintf "v24.24.0\\n"\n',
    );
    await writeExecutable(
      join(fakeBin, "npx"),
      '#!/bin/sh\nprintf "unexpected invocation\\n" > "$RELMIO_TEST_LOG"\n',
    );

    await assert.rejects(
      runInstallerWithoutControllingTerminal({
        ...process.env,
        PATH: `${fakeBin}:${process.env.PATH}`,
        RELMIO_TEST_LOG: log,
      }),
      /An interactive terminal is required to start Relmio/u,
    );
    await assert.rejects(readFile(log, "utf8"), { code: "ENOENT" });
  },
);

test(
  "the published curl command leaves a connection that never answers and tries again",
  { skip: !pseudoTerminal },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-stalled-download-test-"));
    const sockets = [];
    const { promise: retried, resolve: retry } = Promise.withResolvers();
    // Accepts connections and stays silent. Without a limit curl waits minutes and prints nothing.
    const server = createServer((socket) => {
      socket.on("error", () => {});
      if (sockets.push(socket) === 2) retry("tried again");
    });
    await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
    await writeFile(
      join(root, ".curlrc"),
      `connect-to = "relmio.jpfusin.tech:443:127.0.0.1:${server.address().port}"\n`,
    );
    const child = spawn("/bin/sh", ["-c", pipedInstallerCommand], {
      env: { PATH: process.env.PATH, HOME: root, CURL_HOME: root },
      stdio: "ignore",
      detached: true,
    });
    let limit;
    t.after(async () => {
      clearTimeout(limit);
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* It already ended. */ }
      for (const socket of sockets) socket.destroy();
      server.close();
      await rm(root, { recursive: true, force: true });
    });

    const outcome = await Promise.race([
      retried,
      new Promise((expired) => { limit = setTimeout(expired, 25_000, "still waiting"); }),
    ]);
    assert.equal(outcome, "tried again");
  },
);

test(
  "curl installer gives an installed runtime its controlling terminal after a piped shell handoff",
  { skip: !pseudoTerminal },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "relmio-installed-node-tty-test-"));
    const fakeBin = join(root, "bin");
    const log = join(root, "invocation.log");
    t.after(() => rm(root, { recursive: true, force: true }));

    await mkdir(fakeBin);
    await writeExecutable(
      join(fakeBin, "node"),
      '#!/bin/sh\nprintf "v24.24.0\\n"\n',
    );
    await writeExecutable(
      join(fakeBin, "npx"),
      `#!/bin/sh
if [ -t 0 ]; then
  printf "stdin-is-a-tty\\n" > "$RELMIO_TEST_LOG"
else
  printf "stdin-is-not-a-tty\\n" > "$RELMIO_TEST_LOG"
fi
`,
    );
    await writeExecutable(
      join(fakeBin, "curl"),
      '#!/bin/sh\ncat "$RELMIO_TEST_INSTALLER"\n',
    );

    await runPipedInstallerInPseudoTerminal({
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH}`,
      RELMIO_TEST_INSTALLER: resolve(installScript),
      RELMIO_TEST_LOG: log,
    });

    assert.equal(await readFile(log, "utf8"), "stdin-is-a-tty\n");
  },
);

test(
  "curl installer gives a portable runtime its controlling terminal after a piped shell handoff",
  { skip: !pseudoTerminal || !supportsPortableFixture },
  async (t) => {
    const setup = await createBootstrapEnvironment({ captureStdin: true });
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    await runPipedInstallerInPseudoTerminal({
      ...setup.env,
      RELMIO_TEST_INSTALLER: resolve(installScript),
    });

    const invocation = (await readFile(setup.log, "utf8")).trim().split("\n");
    assert.equal(invocation.at(-1), "stdin-is-a-tty");
    assert.ok(invocation.includes("foreground=1"));
    assert.deepEqual(await readdir(setup.bootstrapTemp), []);
  },
);

test(
  "curl installer downloads, verifies, and removes a temporary Node runtime",
  { skip: !supportsPortableFixture },
  async (t) => {
    const setup = await createBootstrapEnvironment();
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    const { stdout } = await runCommandInPseudoTerminal(installScript, setup.env);
    const invocation = (await readFile(setup.log, "utf8")).trim().split("\n");

    assert.match(stdout, /Installing a temporary Node\.js 24 runtime\. Please wait/u);
    assert.match(stdout, /Verifying the Node\.js SHA-256 checksum\. Please wait/u);
    assert.match(stdout, /Extracting the verified temporary Node\.js 24 runtime\. Please wait/u);
    assert.match(stdout, /Verified Node\.js download/u);
    assert.match(
      invocation[0],
      new RegExp(`${setup.fixture.basename}/lib/node_modules/npm/bin/npx-cli\\.js$`, "u"),
    );
    assert.deepEqual(invocation.slice(1), [
      "--yes",
      "--ignore-scripts",
      "--maxsockets=1",
      "relmio@latest",
      "foreground=1",
    ]);
    assert.deepEqual(await readdir(setup.bootstrapTemp), []);
  },
);

test(
  "curl installer gets past five stalled connections in a row to download Node.js",
  { skip: !supportsPortableFixture || !pseudoTerminal },
  async (t) => {
    const setup = await createBootstrapEnvironment();
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    const { stdout } = await runCommandInPseudoTerminal(installScript, {
      ...setup.env,
      RELMIO_TEST_STALLED_CONNECTIONS: "5",
    });

    assert.match(stdout, /Verified Node\.js download/u);
    assert.match(await readFile(setup.log, "utf8"), /^foreground=1$/mu);
  },
);

test(
  "curl installer gives Git Bash a temporary Windows Node runtime even with a patched installed Node 24",
  { skip: !gitBashShell },
  async (t) => {
    const setup = await createGitBashBootstrapEnvironment();
    const shell = await resolveGitBashShell();
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    const { stdout } = await runGitBashInstallerInTerminal(
      shell,
      setup.env,
      setup.completionLog,
    );
    const invocation = (await readFile(setup.log, "utf8")).trim().split("\n");
    assert.equal(await readFile(setup.pipeLog, "utf8"), "installer-script-piped\n");

    if (process.platform !== "win32") {
      assert.match(stdout, /Verified Node\.js download/u);
    }
    assert.match(
      invocation[0].replaceAll("\\", "/"),
      new RegExp(`${setup.fixture.basename}/node_modules/npm/bin/npx-cli\\.js$`, "u"),
    );
    assert.deepEqual(invocation.slice(1, 5), [
      "--yes",
      "--ignore-scripts",
      "--maxsockets=1",
      "relmio@latest",
    ]);
    assert.equal(invocation.at(-3), "child-node-ok");
    assert.equal(invocation.at(-1), "stdin-is-a-tty");
    assert.ok(invocation.includes("foreground=1"));
    assert.deepEqual(await readdir(setup.bootstrapTemp), []);
  },
);

for (const cleanupSucceeds of [true, false]) {
  for (const wizardStatus of [0, 7]) {
    test(
      `curl installer preserves wizard status ${wizardStatus} when busy runtime cleanup ${cleanupSucceeds ? "eventually succeeds" : "never succeeds"}`,
      { skip: !supportsPortableFixture || !pseudoTerminal },
      async (t) => {
        const setup = await createGitBashBootstrapEnvironment();
        t.after(() => rm(setup.root, { recursive: true, force: true }));
        const removalLog = join(setup.root, "removal.log");
        const delayLog = join(setup.root, "delay.log");
        const counter = join(setup.root, "attempts");
        const sentinel = join(setup.bootstrapTemp, "keep.txt");
        await writeFile(sentinel, "unrelated file\n");
        await writeExecutable(
          join(setup.root, "bin", "rm"),
          `#!/bin/sh
attempt=0
if [ -f "$RELMIO_TEST_REMOVE_COUNTER" ]; then read -r attempt < "$RELMIO_TEST_REMOVE_COUNTER"; fi
attempt=$((attempt + 1))
printf "%s\\n" "$attempt" > "$RELMIO_TEST_REMOVE_COUNTER"
printf "%s\\n" "$@" >> "$RELMIO_TEST_REMOVE_LOG"
if [ "$attempt" -le "$RELMIO_TEST_REMOVE_FAILURES" ]; then
  printf "rm: cannot remove '%s/node.exe': Device or resource busy\\n" "$3" >&2
  exit 1
fi
exec /bin/rm "$@"
`,
        );
        await writeExecutable(
          join(setup.root, "bin", "sleep"),
          '#!/bin/sh\nprintf "%s\\n" "$@" >> "$RELMIO_TEST_DELAY_LOG"\n',
        );

        const result = await runPipedInstallerInPseudoTerminal({
          ...setup.env,
          RELMIO_TEST_WIZARD_STATUS: String(wizardStatus),
          RELMIO_TEST_REMOVE_COUNTER: counter,
          RELMIO_TEST_REMOVE_LOG: removalLog,
          RELMIO_TEST_REMOVE_FAILURES: cleanupSucceeds ? "2" : "100",
          RELMIO_TEST_DELAY_LOG: delayLog,
        }).catch((error) => error);
        const invocation = (await readFile(setup.log, "utf8")).trim().split("\n");
        assert.ok(invocation.includes("child-node-ok"));
        assert.equal(result.code ?? 0, wizardStatus, result.stdout);
        const removalArguments = (await readFile(removalLog, "utf8")).trim().split("\n");
        const temporaryDirectory = removalArguments[2];
        assert.equal(await realpath(resolve(temporaryDirectory, "..")), await realpath(setup.bootstrapTemp));
        assert.match(temporaryDirectory, /\/relmio\.[A-Za-z0-9]+$/u);
        assert.ok(invocation[0].startsWith(`${temporaryDirectory}/${setup.fixture.basename}/`));
        assert.deepEqual(removalArguments, Array(3).fill(["-rf", "--", temporaryDirectory]).flat());
        assert.equal(await readFile(delayLog, "utf8"), "1\n1\n");
        assert.equal(await readFile(sentinel, "utf8"), "unrelated file\n");
        assert.doesNotMatch(result.stdout, /Device or resource busy/u);
        const warnings = result.stdout.split(/\r?\n/u).filter((line) => line.includes("Temporary installer files"));
        if (cleanupSucceeds) {
          assert.deepEqual(await readdir(setup.bootstrapTemp), ["keep.txt"]);
          assert.deepEqual(warnings, []);
        } else {
          assert.deepEqual(warnings, [
            `Relmio installer: Temporary installer files remain at "${temporaryDirectory}"; you can delete this directory.`,
          ]);
          assert.deepEqual((await readdir(temporaryDirectory)).sort(), [
            "SHASUMS256.txt",
            setup.fixture.basename,
            `${setup.fixture.basename}.zip`,
            "relmio-path.cjs",
          ].sort());
        }
      },
    );
  }
}

test(
  "curl installer refuses a temporary Node runtime with the wrong checksum",
  { skip: !supportsPortableFixture },
  async (t) => {
    const setup = await createBootstrapEnvironment({ validChecksum: false });
    t.after(() => rm(setup.root, { recursive: true, force: true }));

    await assert.rejects(
      runCommandInPseudoTerminal(installScript, setup.env),
      (error) => {
        assert.match(
          error.stdout,
          /Node\.js download checksum did not match/u,
        );
        return true;
      },
    );
    await assert.rejects(readFile(setup.log, "utf8"), { code: "ENOENT" });
    assert.deepEqual(await readdir(setup.bootstrapTemp), []);
  },
);
