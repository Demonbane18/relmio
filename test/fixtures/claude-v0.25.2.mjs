import { readFile } from "node:fs/promises";

// Unmodified src/templates/claude-companion files from v0.25.2 (81c5884).
export const claudeTemplates0252 = Object.fromEntries(await Promise.all(
  ["Dockerfile", "compose.yml", "login.sh", "renew.sh"].map(async name =>
    [name, await readFile(new URL(`./claude-v0.25.2/${name}`, import.meta.url), "utf8")]),
));
