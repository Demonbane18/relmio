import * as fs from "node:fs/promises";

export const noOpLocalPathLockDown = async () => {};

// Fault only the acceptance helper, after the installer has provisioned the destination host.
export function failLocalAcceptPreparation(runner, fault) {
  let hostReady = false;
  function deny() { throw Object.assign(new Error(), { code: "EACCES" }); }
  return {
    platform: "win32",
    async runProcess(spec) {
      const result = await runner(spec);
      if (spec.args.at(-1) === "host") {
        hostReady = true;
        if (fault === "image") runner.setImageMissing(true);
      }
      return result;
    },
    async lockDownPath(path) {
      if (hostReady && fault === "ACL" && path.endsWith("compose.json")) deny();
    },
    fileSystem: {
      ...fs,
      async writeFile(path, contents, options) {
        if (hostReady && fault === "file" && path.endsWith("compose.json")) deny();
        if (fault === "checkpoint" && path.includes(".siwc-staging.json.tmp-") && JSON.parse(contents).stage === "handoff-pending") deny();
        return fs.writeFile(path, contents, options);
      },
    },
  };
}

export async function testLocalProcessIdentity(processId) {
  return {
    state: "active",
    startIdentity: `relmio-test-process-${processId}`,
  };
}

/**
 * Unit tests exercise service behavior with ordinary filesystem fixtures.
 * They must not depend on the host account's Windows ACL ownership or process
 * identity APIs; dedicated infrastructure tests cover those real boundaries.
 */
export function withTestLocalSecurity(dependencies = {}) {
  const hasExplicitProcessLiveness =
    dependencies.getProcessIdentity !== undefined ||
    dependencies.processIdentity !== undefined ||
    dependencies.isProcessAlive !== undefined;
  const processIdentity = dependencies.processIdentity ??
    dependencies.getProcessIdentity ??
    (hasExplicitProcessLiveness ? undefined : testLocalProcessIdentity);
  return {
    ...dependencies,
    lockDownPath: dependencies.lockDownPath ?? noOpLocalPathLockDown,
    verifyDockerAcl: dependencies.verifyDockerAcl ?? (async () => {}),
    ...(processIdentity === undefined ? {} : {
      getProcessIdentity: dependencies.getProcessIdentity ?? processIdentity,
      processIdentity,
    }),
  };
}
