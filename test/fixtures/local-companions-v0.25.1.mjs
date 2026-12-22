// Managed files exactly as Relmio 0.25.1 generated them for the installer tests' inputs below.
// local-companions.README.md says how they were produced.
export const RELEASE = "0.25.1";

export const INPUTS = Object.freeze({
  installId: "d".repeat(32),
  // SHA-256 of the client key the installer tests draw: 32 bytes of 0xdd, base64url.
  tokenSha256: "86ac7a3f0821ae462833f2621932ae01980fc3af79fe781fe5ac357ba9f2758b",
  // SHA-256 of the SuperGrok for n8n test key, the hex text "1" x 32 + "2" x 32.
  superGrokTokenSha256: "e202864e38dd6b50c255f37d3492bc3252f345e2329c669b545fd790f00848f4",
  grokBuildPort: 14502,
  codexChatPort: 14501,
  codexPort: 14500,
  codexRegistrationId: "registration_codex_test",
  superGrokNetwork: "fixture-shared",
  bridgeNetwork: "relmio-test-assistant-shared",
  bridgeRegistrationId: "registration_local_n8n",
});

export const FILES = Object.freeze({
  "xai-grok-build": Object.freeze({
    "Dockerfile": `FROM node:22-bookworm-slim

WORKDIR /app

RUN npm install --global --include=optional --ignore-scripts @xai-official/grok@1.0.13 \\
    && node -e 'const fs = require("node:fs"); const path = require("node:path"); const zlib = require("node:zlib"); if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch)) throw new Error("Unsupported Grok image platform"); const metadata = require.resolve("@xai-official/grok-linux-" + process.arch + "/package.json", { paths: ["/usr/local/lib/node_modules/@xai-official/grok"] }); if (JSON.parse(fs.readFileSync(metadata, "utf8")).version !== "1.0.13") throw new Error("Grok platform version mismatch"); const binary = zlib.brotliDecompressSync(fs.readFileSync(path.join(path.dirname(metadata), "bin/grok.br"))); fs.mkdirSync("/opt/relmio-grok", { mode: 0o755 }); fs.writeFileSync("/opt/relmio-grok/grok", binary, { mode: 0o755, flag: "wx" });' \\
    && ln -sf /opt/relmio-grok/grok /usr/local/bin/grok \\
    && GROK_HOME=/tmp/relmio-grok-bootstrap GROK_MANAGED_BY_NPM=1 grok --no-auto-update --version \\
    && npm cache clean --force \\
    && mkdir -p /etc/grok \\
    && printf '%s\\n' '[ui]' 'disable_bypass_permissions_mode = true' '' '[permission]' 'rules = [' '  { action = "deny", tool = "Bash" },' '  { action = "deny", tool = "Edit" },' '  { action = "deny", tool = "Read" },' '  { action = "deny", tool = "Grep" },' '  { action = "deny", tool = "MCPTool" },' '  { action = "deny", tool = "WebFetch" },' '  { action = "deny", tool = "WebSearch" },' ']' > /etc/grok/requirements.toml \\
    && chmod 0444 /etc/grok/requirements.toml \\
    && mkdir -p /home/node/.grok /workspace \\
    && chown -R node:node /home/node/.grok /workspace

COPY --chown=node:node gateway.js chat.js session.js /app/

ENV GROK_HOME=/home/node/.grok
ENV GROK_MANAGED_BY_NPM=1
WORKDIR /workspace
USER node

ENTRYPOINT ["node", "/app/gateway.js"]
`,
    ".dockerignore": `**
!Dockerfile
!gateway.js
!chat.js
!session.js
`,
    "docker-compose.yml": `services:
  grok-build:
    image: relmio-grok-build-dddddddddddddddddddddddddddddddd:local
    build:
      context: .
      dockerfile: Dockerfile
    restart: unless-stopped
    init: true
    environment:
      RELMIO_GATEWAY_TOKEN_SHA256: 86ac7a3f0821ae462833f2621932ae01980fc3af79fe781fe5ac357ba9f2758b
      RELMIO_GATEWAY_VERSION: 0.25.1
      RELMIO_GATEWAY_HOST: 0.0.0.0
      RELMIO_GATEWAY_PORT: "14502"
      RELMIO_GATEWAY_PUBLIC_PORT: "14502"
      RELMIO_GATEWAY_INSTALL_ID: "dddddddddddddddddddddddddddddddd"
    ports:
      - "127.0.0.1:14502:14502"
    volumes:
      - grok-home:/home/node/.grok
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true
    tmpfs:
      - /tmp:size=64m,mode=1777,nodev,nosuid
      - /run:size=16m,mode=0755,nodev,nosuid
    pids_limit: 128
    mem_limit: 2g
    cpus: 2.0
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:14502/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 10s
      timeout: 5s
      retries: 9
      start_period: 20s
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "xai-grok-build"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

networks:
  default:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "xai-grok-build"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

volumes:
  grok-home:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "xai-grok-build"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
`,
  }),
  "n8n-supergrok-oauth": Object.freeze({
    "Dockerfile": `FROM node:22-bookworm-slim

WORKDIR /app

RUN npm install --global --include=optional --ignore-scripts @xai-official/grok@1.0.13 \\
    && node -e 'const fs = require("node:fs"); const path = require("node:path"); const zlib = require("node:zlib"); if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch)) throw new Error("Unsupported Grok image platform"); const metadata = require.resolve("@xai-official/grok-linux-" + process.arch + "/package.json", { paths: ["/usr/local/lib/node_modules/@xai-official/grok"] }); if (JSON.parse(fs.readFileSync(metadata, "utf8")).version !== "1.0.13") throw new Error("Grok platform version mismatch"); const binary = zlib.brotliDecompressSync(fs.readFileSync(path.join(path.dirname(metadata), "bin/grok.br"))); fs.mkdirSync("/opt/relmio-grok", { mode: 0o755 }); fs.writeFileSync("/opt/relmio-grok/grok", binary, { mode: 0o755, flag: "wx" });' \\
    && ln -sf /opt/relmio-grok/grok /usr/local/bin/grok \\
    && GROK_HOME=/tmp/relmio-grok-bootstrap GROK_MANAGED_BY_NPM=1 grok --no-auto-update --version \\
    && npm cache clean --force \\
    && mkdir -p /etc/grok \\
    && printf '%s\\n' '[ui]' 'disable_bypass_permissions_mode = true' '' '[permission]' 'rules = [' '  { action = "deny", tool = "Bash" },' '  { action = "deny", tool = "Edit" },' '  { action = "deny", tool = "Read" },' '  { action = "deny", tool = "Grep" },' '  { action = "deny", tool = "MCPTool" },' '  { action = "deny", tool = "WebFetch" },' '  { action = "deny", tool = "WebSearch" },' ']' > /etc/grok/requirements.toml \\
    && chmod 0444 /etc/grok/requirements.toml \\
    && mkdir -p /home/node/.grok /workspace \\
    && chown -R node:node /home/node/.grok /workspace

COPY --chown=node:node gateway.js chat.js session.js /app/

ENV GROK_HOME=/home/node/.grok
ENV GROK_MANAGED_BY_NPM=1
WORKDIR /workspace
USER node

ENTRYPOINT ["node", "/app/gateway.js"]

LABEL io.relmio.managed="true" \\
      io.relmio.target="n8n-supergrok-oauth" \\
      io.relmio.install="dddddddddddddddddddddddddddddddd"
`,
    ".dockerignore": `**
!Dockerfile
!gateway.js
!chat.js
!session.js
`,
    "docker-compose.yml": `services:
  supergrok-oauth:
    image: relmio-n8n-supergrok-oauth-dddddddddddddddddddddddddddddddd:local
    build:
      context: .
      dockerfile: Dockerfile
    restart: unless-stopped
    init: true
    environment:
      RELMIO_GATEWAY_TOKEN_SHA256: e202864e38dd6b50c255f37d3492bc3252f345e2329c669b545fd790f00848f4
      RELMIO_GATEWAY_VERSION: 0.25.1
      RELMIO_GATEWAY_HOST: 0.0.0.0
      RELMIO_GATEWAY_PORT: "14502"
      RELMIO_GATEWAY_PUBLIC_PORT: "14502"
      RELMIO_GATEWAY_PRIVATE_HOST: "n8n-supergrok:14502"
      RELMIO_GATEWAY_INSTALL_ID: "dddddddddddddddddddddddddddddddd"
    volumes:
      - grok-home:/home/node/.grok
    networks:
      n8n-shared:
        aliases:
          - n8n-supergrok
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true
    tmpfs:
      - /tmp:size=64m,mode=1777,nodev,nosuid
      - /run:size=16m,mode=0755,nodev,nosuid
    pids_limit: 128
    mem_limit: 2g
    cpus: 2.0
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:14502/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 10s
      timeout: 5s
      retries: 9
      start_period: 20s
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "n8n-supergrok-oauth"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

networks:
  n8n-shared:
    external: true
    name: fixture-shared

volumes:
  grok-home:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "n8n-supergrok-oauth"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
`,
  }),
  "codex-chat": Object.freeze({
    "docker-compose.yml": `services:
  codex-chat:
    image: relmio-codex-chat-dddddddddddddddddddddddddddddddd:local
    build:
      context: .
      dockerfile: Dockerfile
    restart: unless-stopped
    init: true
    environment:
      RELMIO_GATEWAY_TOKEN_SHA256: 86ac7a3f0821ae462833f2621932ae01980fc3af79fe781fe5ac357ba9f2758b
      RELMIO_GATEWAY_HOST: 0.0.0.0
      RELMIO_GATEWAY_PORT: "14501"
      RELMIO_PACKAGE_VERSION: "0.25.1"
      N8N_OPENAI_OAUTH_HOME: /home/node/.relmio-siwc
      RELMIO_REGISTRATION_ID: "registration_codex_test"
      RELMIO_RUNTIME_ID: "dddddddddddddddddddddddddddddddd"
    ports:
      - "127.0.0.1:14501:14501"
    volumes:
      - codex-state:/home/node/.codex
      - siwc-store:/home/node/.relmio-siwc
      - codex-workspace:/workspace
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true
    tmpfs:
      - /tmp:size=64m,mode=1777,nodev,nosuid
      - /run:size=16m,mode=0755,nodev,nosuid
      - /home/node/.cache:uid=1000,gid=1000,mode=0700,nodev,nosuid
    pids_limit: 128
    mem_limit: 2g
    cpus: 2.0
    ulimits:
      nofile:
        soft: 1024
        hard: 1024
      core: 0
    logging:
      driver: json-file
      options:
        max-size: 10m
        max-file: "3"
    healthcheck:
      test:
        - CMD
        - node
        - -e
        - 'fetch("http://127.0.0.1:14501/health").then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))'
      interval: 10s
      timeout: 5s
      retries: 9
      start_period: 20s
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chat"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

networks:
  default:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chat"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

volumes:
  codex-state:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chat"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
  siwc-store:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chat"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
  codex-workspace:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chat"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
`,
  }),
  "codex-chatgpt": Object.freeze({
    "docker-compose.yml": `services:
  codex:
    build:
      context: .
      dockerfile: Dockerfile
    restart: unless-stopped
    init: true
    environment:
      RELMIO_GATEWAY_TOKEN_SHA256: 86ac7a3f0821ae462833f2621932ae01980fc3af79fe781fe5ac357ba9f2758b
      RELMIO_GATEWAY_HOST: 0.0.0.0
      RELMIO_GATEWAY_PORT: "4500"
      RELMIO_PACKAGE_VERSION: "0.25.1"
      N8N_OPENAI_OAUTH_HOME: /home/node/.relmio-siwc
      RELMIO_REGISTRATION_ID: "registration_codex_test"
      RELMIO_RUNTIME_ID: "dddddddddddddddddddddddddddddddd"
    ports:
      - "127.0.0.1:14500:4500"
    volumes:
      - codex-state:/home/node/.codex
      - siwc-store:/home/node/.relmio-siwc
      - codex-workspace:/workspace
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true
    tmpfs:
      - /tmp:size=64m,mode=1777,nodev,nosuid
      - /run:size=16m,mode=0755,nodev,nosuid
      - /home/node/.cache:uid=1000,gid=1000,mode=0700,nodev,nosuid
    pids_limit: 128
    mem_limit: 2g
    cpus: 2.0
    ulimits:
      nofile:
        soft: 1024
        hard: 1024
      core: 0
    logging:
      driver: json-file
      options:
        max-size: 10m
        max-file: "3"
    healthcheck:
      test:
        - CMD
        - node
        - -e
        - 'fetch("http://127.0.0.1:4500/readyz").then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))'
      interval: 10s
      timeout: 5s
      retries: 9
      start_period: 20s
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chatgpt"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

networks:
  default:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chatgpt"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

volumes:
  codex-state:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chatgpt"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
  siwc-store:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chatgpt"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
  codex-workspace:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "codex-chatgpt"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
`,
  }),
  "n8n-openai-oauth": Object.freeze({
    "docker-compose.yml": `services:
  openai-oauth:
    image: relmio-n8n-openai-oauth-dddddddddddddddddddddddddddddddd:local
    build:
      context: .
      dockerfile: Dockerfile
      args:
        RELMIO_INSTALL_ID: "dddddddddddddddddddddddddddddddd"
      labels:
        io.relmio.managed: "true"
        io.relmio.target: "n8n-openai-oauth"
        io.relmio.install: "dddddddddddddddddddddddddddddddd"
    restart: unless-stopped
    init: true
    environment:
      N8N_OPENAI_OAUTH_HOME: /home/node/.relmio-siwc
      RELMIO_REGISTRATION_ID: "registration_local_n8n"
      RELMIO_RUNTIME_ID: "dddddddddddddddddddddddddddddddd"
      RELMIO_GATEWAY_TOKEN_SHA256: "86ac7a3f0821ae462833f2621932ae01980fc3af79fe781fe5ac357ba9f2758b"
    volumes:
      - siwc-store:/home/node/.relmio-siwc
    expose:
      - "10531"
    networks:
      n8n-shared:
        aliases:
          - n8n-openai-oauth
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true
    tmpfs:
      - /tmp:size=16m,mode=1777
      - /home/node/.local:uid=1000,gid=1000,mode=0700
    pids_limit: 128
    mem_limit: 512m
    cpus: 1.0
    healthcheck:
      test:
        - CMD
        - node
        - -e
        - 'fetch("http://127.0.0.1:10531/health").then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))'
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 20s
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "n8n-openai-oauth"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

  credential-seed:
    image: relmio-n8n-openai-oauth-dddddddddddddddddddddddddddddddd:local
    pull_policy: never
    profiles:
      - relmio-credential-seed
    restart: "no"
    network_mode: none
    user: "0:0"
    entrypoint:
      - /bin/sh
      - -c
    command:
      - |
        set -eu
        owner="$$(stat -c '%u:%g:%a' /run/relmio-auth)"
        if [ "$$owner" = "0:0:755" ] || [ "$$owner" = "0:0:700" ]; then
          chmod 0700 /run/relmio-auth
          chown 1000:1000 /run/relmio-auth
        elif [ "$$owner" != "1000:1000:700" ]; then
          exit 1
        fi
        [ "$$(stat -c '%u:%g:%a' /run/relmio-auth)" = "1000:1000:700" ]
    volumes:
      - siwc-store:/run/relmio-auth
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
    read_only: true
    pids_limit: 32
    mem_limit: 64m
    cpus: 0.25
    logging:
      driver: "none"
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "n8n-openai-oauth"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"

networks:
  n8n-shared:
    external: true
    name: relmio-test-assistant-shared

volumes:
  siwc-store:
    labels:
      io.relmio.managed: "true"
      io.relmio.target: "n8n-openai-oauth"
      io.relmio.install: "dddddddddddddddddddddddddddddddd"
`,
  }),
});

// launch.json of a local Claude companion set up at 2026-11-05T00:00:00.000Z on arm64 with the
// default models.
export const CLAUDE_LAUNCH_JSON = `{
  "schemaVersion": 2,
  "accountRoot": "/data/account",
  "executable": "/opt/claude/2.1.317/claude",
  "executableSha256": "563a0d60ad0c223d9415768210997acb0f7134ea51dc3c238e88bc2e18ddeefa",
  "version": "2.1.317",
  "models": [
    "claude-haiku-5-5",
    "claude-sonnet-5-5",
    "claude-opus-5-5"
  ],
  "companionHost": "relmio-claude",
  "port": 14502,
  "qualification": {
    "reviewedBy": "owner",
    "reviewedAt": "2026-11-04T23:59:59.000Z",
    "expiresAt": "2026-11-11T23:00:00.000Z",
    "officialBinaryReviewed": true,
    "effectivePolicyReviewed": true,
    "nativeAuthAndBillingReviewed": true,
    "policyChangesControlled": true,
    "runtime": {
      "executable": "/opt/claude/2.1.317/claude",
      "executableSha256": "563a0d60ad0c223d9415768210997acb0f7134ea51dc3c238e88bc2e18ddeefa",
      "version": "2.1.317",
      "models": [
        "claude-haiku-5-5",
        "claude-sonnet-5-5",
        "claude-opus-5-5"
      ],
      "home": "/home/claude",
      "configDir": "/data/account/config",
      "cwd": "/data/account/empty"
    }
  }
}
`;
