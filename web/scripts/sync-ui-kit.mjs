import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The local wizard owns the shared UI kit, its fonts, the logo files and the
// figures in src/ui. The hosted app uses copies so both apps render the same
// components; the figures become one module of SVG strings that server
// components inline. `--check` fails when a copy differs from its source.

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(webRoot, "..");
const sourceRoot = resolve(repositoryRoot, "src/ui");

const generatedStylesheetHeader =
  "/* Generated from src/ui/relmio-ui.css by web/scripts/sync-ui-kit.mjs. Edit the source, then run npm run ui:sync. */\n";

const generatedFiguresHeader =
  "/* Generated from src/ui/figures by web/scripts/sync-ui-kit.mjs. Edit the SVG files, then run npm run ui:sync. */\n";

// Every figure has a wide drawing and a narrow one (`<name>-narrow.svg`).
// Comments and the whitespace between tags are dropped; text stays as written.
async function figureModule() {
  const directory = resolve(sourceRoot, "figures");
  const files = new Set((await readdir(directory)).filter((name) => name.endsWith(".svg")));
  const names = [...files].filter((name) => !name.endsWith("-narrow.svg")).map((name) => name.slice(0, -4)).sort();
  const drawing = async (file) => {
    if (!files.has(file)) throw new Error(`src/ui/figures/${file} is missing.`);
    return normalizeLineEndings(await readFile(resolve(directory, file), "utf8"))
      .replace(/<!--[\s\S]*?-->/gu, "")
      .replace(/>\s+</gu, "><")
      .trim();
  };
  const entries = [];
  for (const name of names) {
    const [wide, narrow] = await Promise.all([drawing(`${name}.svg`), drawing(`${name}-narrow.svg`)]);
    entries.push(`  ${JSON.stringify(name)}: {\n    wide: ${JSON.stringify(wide)},\n    narrow: ${JSON.stringify(narrow)},\n  },\n`);
  }
  return `${generatedFiguresHeader}export const figures = {\n${entries.join("")}} as const;\n\nexport type FigureName = keyof typeof figures;\n`;
}

const copies = [
  { source: "relmio-ui.css", target: "app/relmio-ui.css", kind: "text", header: generatedStylesheetHeader },
  { source: "fonts/geist-latin.woff2", target: "public/fonts/geist-latin.woff2", kind: "binary" },
  { source: "fonts/Geist-OFL.txt", target: "public/fonts/Geist-OFL.txt", kind: "text" },
  { source: "fonts/bricolage-grotesque-latin.woff2", target: "public/fonts/bricolage-grotesque-latin.woff2", kind: "binary" },
  { source: "fonts/BricolageGrotesque-OFL.txt", target: "public/fonts/BricolageGrotesque-OFL.txt", kind: "text" },
  { source: "relmio-icon.png", target: "public/relmio-icon.png", kind: "binary" },
  { source: "relmio-icon-96.png", target: "public/relmio-icon-96.png", kind: "binary" },
  { source: "relmio-icon-rounded.svg", target: "public/relmio-icon-rounded.svg", kind: "text" },
  { target: "app/figures.ts", kind: "text", build: figureModule },
];

function normalizeLineEndings(text) {
  return text.replace(/\r\n?/gu, "\n");
}

async function expectedContents(copy) {
  if (copy.build) return Buffer.from(await copy.build(), "utf8");
  const sourcePath = resolve(sourceRoot, copy.source);
  if (copy.kind === "binary") return await readFile(sourcePath);
  const text = normalizeLineEndings(await readFile(sourcePath, "utf8"));
  return Buffer.from(`${copy.header ?? ""}${text}`, "utf8");
}

async function currentContents(copy) {
  const targetPath = resolve(webRoot, copy.target);
  try {
    const contents = await readFile(targetPath);
    return copy.kind === "binary"
      ? contents
      : Buffer.from(normalizeLineEndings(contents.toString("utf8")), "utf8");
  } catch {
    return null;
  }
}

const checkOnly = process.argv.includes("--check");
const drifted = [];

for (const copy of copies) {
  const expected = await expectedContents(copy);
  const current = await currentContents(copy);
  if (current && current.equals(expected)) continue;

  if (checkOnly) {
    drifted.push(copy.target);
    continue;
  }

  const targetPath = resolve(webRoot, copy.target);
  await mkdir(dirname(targetPath), { recursive: true });
  await writeFile(targetPath, expected);
  process.stdout.write(`Updated ${relative(repositoryRoot, targetPath)}\n`);
}

if (drifted.length > 0) {
  process.stderr.write(
    `The shared UI kit copy is out of date: ${drifted.join(", ")}. Run npm run ui:sync.\n`,
  );
  process.exitCode = 1;
}
