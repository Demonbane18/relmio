// Linux CI supplies an isolated install of the CLI pinned in the two Codex images.
// Review new methods against the relay before updating this 0.179.0 inventory.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CODEX_CLI_VERSION } from "../../src/services/model-discovery.mjs";

const reviewed = {
  ClientRequest: `
    account/bedrock/checkGovCloudRequirements account/bedrock/discover account/bedrock/setup account/gatewayOAuth/cancel
    account/gatewayOAuth/login account/gatewayOAuth/read account/gcp/setup account/login/cancel
    account/login/start account/logout account/rateLimitResetCredit/consume account/rateLimits/read
    account/read account/securitySetup/read account/sendAddCreditsNudgeEmail account/usage/read
    account/voiceSettings/read account/voiceSettings/write account/workspaceMessages/read accountSession/add
    accountSession/list accountSession/switch app/installed app/list
    app/read collaborationMode/list command/exec command/exec/resize
    command/exec/terminate command/exec/write config/batchWrite config/mcpServer/reload
    config/read config/value/write configRequirements/read environment/add
    environment/info environment/status experimentalFeature/enablement/set experimentalFeature/list
    externalAgentConfig/detect externalAgentConfig/import externalAgentConfig/import/readHistories externalAgentConfig/import/recordHistory
    feedback/save feedback/upload fs/copy fs/createDirectory
    fs/createUniqueDirectory fs/getMetadata fs/readDirectory fs/readFile
    fs/remove fs/unwatch fs/watch fs/writeFile
    fuzzyFileSearch fuzzyFileSearch/sessionStart fuzzyFileSearch/sessionStop fuzzyFileSearch/sessionUpdate
    hooks/list initialize marketplace/add marketplace/remove
    marketplace/upgrade mcpServer/event/stream/start mcpServer/event/stream/stop mcpServer/oauth/login
    mcpServer/resource/read mcpServer/tool/call mcpServerStatus/list memory/reset
    memory/status mock/experimentalMethod model/list modelProvider/capabilities/read
    modelProvider/config/write modelProvider/default/set modelProvider/list permissionProfile/list
    plugin/install plugin/installed plugin/list plugin/read
    plugin/reconcile plugin/search plugin/share/checkout plugin/share/delete
    plugin/share/list plugin/share/save plugin/share/updateTargets plugin/skill/read
    plugin/uninstall process/kill process/resizePty process/spawn
    process/writeStdin project/create project/delete project/import
    project/list project/move project/read project/update
    remoteControl/client/list remoteControl/client/revoke remoteControl/disable remoteControl/enable
    remoteControl/pairing/start remoteControl/pairing/status remoteControl/status/read review/start
    rollout/compress server/diagnostics skills/config/write skills/extraRoots/set
    skills/list thread/approveGuardianDeniedAction thread/archive thread/attachment/add
    thread/attachment/list thread/attachment/remove thread/attachmentOwner/list thread/backgroundTerminals/clean
    thread/backgroundTerminals/list thread/backgroundTerminals/terminate thread/compact/start thread/decrement_elicitation
    thread/delete thread/environment/attach thread/fork thread/goal/clear
    thread/goal/get thread/goal/set thread/guardianReview thread/images/read
    thread/increment_elicitation thread/inject_items thread/items/list thread/items/read
    thread/list thread/loaded/list thread/memory/read thread/memoryMode/set
    thread/metadata/list thread/metadata/update thread/name/set thread/prediction/request
    thread/prepareApprovedPlan thread/queue/add thread/queue/delete thread/queue/list
    thread/queue/reorder thread/queue/start thread/queue/update thread/read
    thread/readState/update thread/realtime/appendAudio thread/realtime/appendSpeech thread/realtime/appendText
    thread/realtime/list thread/realtime/listVoices thread/realtime/start thread/realtime/stop
    thread/resume thread/revert thread/sample thread/sample/cancel
    thread/search thread/search/cancel thread/search/stream thread/search/stream/cancel
    thread/searchOccurrences thread/section/move thread/settings/update thread/shellCommand
    thread/start thread/timeline/list thread/turns/list thread/unarchive
    thread/unsubscribe threadSection/create threadSection/delete threadSection/list
    threadSection/update turn/interrupt turn/settings/update turn/start
    turn/steer userVerification/cancel userVerification/delete userVerification/enroll
    userVerification/status userVerification/verify windowsSandbox/readiness windowsSandbox/setupStart`,
  ClientNotification: "initialized",
  ServerRequest: `
    item/commandExecution/requestApproval item/fileChange/requestApproval item/tool/requestUserInput
    mcpServer/elicitation/request item/permissions/requestApproval item/tool/call
    account/chatgptAuthTokens/refresh attestation/generate applyPatchApproval execCommandApproval`,
  ServerNotification: `
    error thread/started thread/status/changed thread/readState/changed
    thread/archived thread/deleted thread/unarchived thread/closed
    thread/reverted skills/changed thread/name/updated thread/section/changed
    thread/attachment/updated thread/goal/updated thread/prediction/updated thread/goal/cleared
    thread/queue/changed project/changed thread/project/updated thread/environment/connected
    thread/environment/disconnected thread/settings/updated thread/tokenUsage/updated thread/sample/textDelta
    turn/started hook/started turn/completed hook/completed
    turn/diff/updated turn/plan/updated item/started item/autoApprovalReview/started
    item/autoApprovalReview/completed autoApprovalReview/strictReviewRequired item/completed item/agentMessage/delta
    item/plan/delta command/exec/outputDelta process/outputDelta thread/search/partial
    process/exited item/commandExecution/outputDelta item/commandExecution/terminalInteraction item/fileChange/outputDelta
    item/fileChange/patchUpdated serverRequest/resolved item/mcpToolCall/progress mcpServer/oauthLogin/completed
    mcpServer/startupStatus/updated mcpServer/event/stream/notification account/updated account/gatewayOAuth/changed
    account/rateLimits/updated app/list/updated remoteControl/status/changed externalAgentConfig/import/progress
    externalAgentConfig/import/completed fs/changed item/reasoning/summaryTextDelta item/reasoning/summaryPartAdded
    item/reasoning/textDelta thread/compacted model/rerouted model/verification
    modelProvider/authRecoveryStarted modelProvider/authRecoveryCompleted turn/moderationMetadata model/safetyBuffering/updated
    warning guardianWarning deprecationNotice configWarning
    fuzzyFileSearch/sessionUpdated fuzzyFileSearch/sessionCompleted thread/realtime/started thread/realtime/itemAdded
    thread/realtime/item/started thread/realtime/item/transcript/delta thread/realtime/item/completed thread/realtime/transcript/delta
    thread/realtime/transcript/done thread/realtime/outputAudio/delta thread/realtime/sdp thread/realtime/error
    thread/realtime/closed windows/worldWritableWarning windowsSandbox/setupCompleted account/login/completed`,
};

test("Codex exposes only reviewed RPCs and accepts the relay's no-native-account response", async t => {
  const home = await mkdtemp(join(tmpdir(), "relmio-codex-schema-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const codex = (...args) => execFileSync(process.env.RELMIO_CODEX_BIN, args, {
    cwd: home, encoding: "utf8", env: { HOME: home, CODEX_HOME: home, PATH: process.env.PATH },
  });
  assert.equal(codex("--version").trim(), `codex-cli ${CODEX_CLI_VERSION}`);
  codex("app-server", "generate-json-schema", "--experimental", "--out", home);
  const schema = async name => JSON.parse(await readFile(join(home, `${name}.json`), "utf8"));
  for (const [name, expected] of Object.entries(reviewed)) {
    const methods = (await schema(name)).oneOf.flatMap(entry => entry.properties.method.enum);
    assert.deepEqual(methods.sort(), expected.trim().split(/\s+/u).sort(), name);
  }
  const response = await schema("v2/GetAccountResponse");
  assert.deepEqual(response.required, ["requiresOpenaiAuth"]);
  assert.equal(response.properties.requiresOpenaiAuth.type, "boolean");
  assert.ok(response.properties.account.anyOf.some(type => type.type === "null"));
});
