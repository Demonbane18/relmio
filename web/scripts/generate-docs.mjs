import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { toMarkdown } from "mdast-util-to-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { markdownSections } from "../app/docs/markdownText.ts";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(webRoot, "..");
const outputPath = resolve(webRoot, "app/docs/generated-content.ts");
// The docs search loads this index on first use, so it stays out of the pages.
const sectionsPath = resolve(webRoot, "app/docs/generated-sections.json");
// Images a guide shows are copied here; shared figures are inlined instead.
const imagesRoot = resolve(webRoot, "public/docs-images");
const docsRoot = resolve(repositoryRoot, "docs");
const figuresRoot = resolve(repositoryRoot, "src/ui/figures");

const pages = [
  {
    slug: "getting-started",
    title: "Getting started",
    sourcePath: "docs/getting-started.md",
  },
  {
    slug: "local-dashboard",
    title: "Local dashboard",
    sourcePath: "docs/local-dashboard.md",
  },
  {
    slug: "local-endpoints",
    title: "Local endpoints",
    sourcePath: "docs/local-endpoints.md",
  },
  {
    slug: "local-models",
    title: "Local models",
    sourcePath: "docs/local-models.md",
  },
  {
    slug: "hosting-compatibility",
    title: "Hosting compatibility",
    sourcePath: "docs/hosting-compatibility.md",
  },
  {
    slug: "local-n8n-stack",
    title: "New local n8n + ngrok",
    sourcePath: "docs/local-n8n-stack.md",
  },
  {
    slug: "vps-and-n8n",
    title: "VPS and n8n",
    sourcePath: "docs/vps-and-n8n.md",
  },
  {
    slug: "n8n-configuration",
    title: "Configure n8n",
    sourcePath: "docs/n8n-configuration.md",
  },
  {
    slug: "vps-supergrok",
    title: "SuperGrok on a VPS",
    sourcePath: "docs/vps-supergrok.md",
  },
  {
    slug: "claude-subscription",
    title: "Claude subscription",
    sourcePath: "docs/claude-subscription.md",
    // Shown as a badge beside the title wherever the guide is listed.
    status: "Experimental",
  },
  {
    slug: "ai-assistant",
    title: "n8n AI Assistant",
    sourcePath: "docs/ai-assistant.md",
  },
  {
    slug: "agentic-n8n",
    title: "Build with your coding agent",
    sourcePath: "docs/agentic-n8n.md",
  },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    sourcePath: "docs/troubleshooting.md",
    // Index card text and meta description when the first paragraph does not
    // suit a newcomer. Plain text, at most about 160 characters.
    summary:
      "How to fix common problems: Docker not running, failed sign-ins, image build errors, VPS checks and model errors. A symptom table lists more.",
  },
  {
    slug: "faq",
    title: "FAQ",
    sourcePath: "docs/faq.md",
  },
  {
    slug: "security",
    title: "Security",
    sourcePath: "docs/security.md",
    summary:
      "How Relmio stores and separates provider sign-ins and tokens, what the wizard changes on your computer or server, and its known limits.",
  },
  {
    slug: "reference",
    title: "Reference",
    sourcePath: "docs/reference.md",
  },
];

const routeByDocument = new Map(
  pages.map((page) => [page.sourcePath.replace(/^docs\//u, ""), page.slug]),
);

function rewriteRepositoryLinks(markdown, requiredPrefix = "") {
  return markdown.replace(
    /\]\((?:\.\/)?(docs\/)?([^/#)]+\.md)(#[^)]+)?\)/gu,
    (match, prefix = "", documentName, hash = "") => {
      if (prefix !== requiredPrefix) return match;
      const slug = routeByDocument.get(documentName);
      return slug
        ? `](/docs/${slug}${hash})`
        : `](https://github.com/Demonbane18/relmio/blob/main/docs/${documentName}${hash})`;
    },
  );
}

function normalizeLineEndings(markdown) {
  return markdown.replace(/\r\n?/gu, "\n");
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** Width and height of a PNG or SVG, so the rendered image reserves its space. */
function imageSize(path, contents) {
  if (extname(path) === ".png" && contents.toString("latin1", 12, 16) === "IHDR") {
    return { width: contents.readUInt32BE(16), height: contents.readUInt32BE(20) };
  }
  if (extname(path) === ".svg") {
    const root = contents.toString("utf8").match(/<svg\b[^>]*>/u)?.[0] ?? "";
    const [width, height] = ["width", "height"].map((name) =>
      Number(root.match(new RegExp(`\\s${name}="(\\d+(?:\\.\\d+)?)"`, "u"))?.[1]),
    );
    if (width > 0 && height > 0) return { width, height };
  }
  throw new Error(`${relative(repositoryRoot, path)}: use a PNG, or an SVG with width and height.`);
}

function imageSource(root, file) {
  const local = relative(root, file);
  if (isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`) || !existsSync(file)) return false;
  if (!realpathSync(file).startsWith(root + sep)) {
    throw new Error(`${relative(repositoryRoot, file)} points outside ${relative(repositoryRoot, root)}/.`);
  }
  return true;
}

/** Points each image in a guide at the site. A shared figure from src/ui/figures
    becomes /figures/<name>.svg, which the renderer inlines so it follows the
    theme. Any other image must be a PNG or SVG under docs/; it is copied to
    public/docs-images and its size recorded. Every image needs alt text. The
    Markdown keeps relative paths, so GitHub and the npm package show the same
    files. Code blocks are left alone. */
function rewriteGuide(markdown, sourcePath, images, copies) {
  const tree = parser.parse(markdown);
  const definitions = new Map();
  visit(tree, "definition", (node) => {
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node);
  });

  // Replace only the image spans. A reference definition can also serve a
  // regular link, and code samples must remain byte-for-byte unchanged.
  let result = "";
  let cursor = 0;
  visit(tree, ["image", "imageReference", "inlineCode", "code"], (node, _index, parent) => {
    const { start, end } = node.position;
    result += rewriteRepositoryLinks(markdown.slice(cursor, start.offset));
    cursor = end.offset;
    if (node.type === "inlineCode" || node.type === "code") {
      result += markdown.slice(start.offset, end.offset);
      return;
    }
    const { url: target, title } = node.type === "image" ? node : definitions.get(node.identifier);
    if (!node.alt?.trim()) throw new Error(`${sourcePath}: the image ${target} needs alt text.`);
    if (/^[a-z][a-z0-9+.-]*:|^\//iu.test(target)) {
      throw new Error(`${sourcePath}: the image ${target} must use a relative path in the repository.`);
    }
    const file = resolve(repositoryRoot, dirname(sourcePath), target.split("#", 1)[0]);
    let url;
    if (dirname(file) === figuresRoot) {
      const name = basename(file, ".svg");
      if (parent.type !== "paragraph" || parent.children.length !== 1) {
        throw new Error(`${sourcePath}: ${target} must be a standalone figure in its own paragraph.`);
      }
      if (extname(file) !== ".svg" || name.endsWith("-narrow") || !imageSource(figuresRoot, file)) {
        throw new Error(`${sourcePath}: ${target} is not a shared figure. Point at src/ui/figures/<name>.svg.`);
      }
      url = `/figures/${name}.svg`;
    } else {
      const local = relative(docsRoot, file);
      if (!imageSource(docsRoot, file)) {
        throw new Error(`${sourcePath}: the image ${target} must be a file under docs/.`);
      }
      url = `/docs-images/${local.split(sep).map(encodeURIComponent).join("/")}`;
      if (!images.has(url)) {
        const contents = readFileSync(file);
        images.set(url, imageSize(file, contents));
        copies.set(resolve(imagesRoot, local), contents);
      }
    }
    result += toMarkdown({ type: "image", alt: node.alt, url, title }).trimEnd();
  });
  return result + rewriteRepositoryLinks(markdown.slice(cursor));
}

function renderGeneratedModule(entries, changelogContent, images) {
  const sizes = Object.fromEntries([...images.keys()].sort().map((url) => [url, images.get(url)]));
  return `/*
 * @generated from repository Markdown by web/scripts/generate-docs.mjs.
 * DO NOT EDIT. Edit the listed docs/*.md source and run npm run docs:generate.
 */

export const documentationPages = ${JSON.stringify(entries, null, 2)} as const;

export const changelogContent = ${JSON.stringify(changelogContent)};

/** Size of each copied image, by its site path. Shared figures are not listed. */
export const documentationImages: Readonly<Record<string, { width: number; height: number }>> = ${JSON.stringify(sizes, null, 2)};

export type DocumentationSlug = (typeof documentationPages)[number]["slug"];

export const documentationBySlug: ReadonlyMap<string, (typeof documentationPages)[number]> = new Map(
  documentationPages.map((page) => [page.slug, page]),
);
`;
}

/** One section per line, so a docs edit shows as a small diff. */
function renderSectionIndex(entries) {
  const sections = entries.flatMap((page) =>
    markdownSections(page.content).map((section) => JSON.stringify({ slug: page.slug, ...section })),
  );
  return `[\n${sections.join(",\n")}\n]\n`;
}

async function generate() {
  const images = new Map();
  const copies = new Map();
  const [entries, changelogContent] = await Promise.all([
    Promise.all(
      pages.map(async (page) => ({
        ...page,
        content: rewriteGuide(
          normalizeLineEndings(await readFile(resolve(repositoryRoot, page.sourcePath), "utf8")),
          page.sourcePath,
          images,
          copies,
        ),
      })),
    ),
    readFile(resolve(repositoryRoot, "CHANGELOG.md"), "utf8").then((markdown) =>
      rewriteRepositoryLinks(normalizeLineEndings(markdown), "docs/"),
    ),
  ]);
  return new Map([
    [outputPath, renderGeneratedModule(entries, changelogContent, images)],
    [sectionsPath, renderSectionIndex(entries)],
    ...copies,
  ]);
}

// Check every existing path before creating directories or following a link
// during a read, write or cleanup. Missing directories are created only on write.
async function* publicImages() {
  for (const dir of [dirname(imagesRoot), imagesRoot]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isDirectory() || realpathSync(dir) !== dir) {
      throw new Error(`${relative(webRoot, dir)} must be a directory, not a symlink.`);
    }
  }
  for (const entry of await readdir(imagesRoot, { recursive: true, withFileTypes: true })) {
    const path = resolve(entry.parentPath, entry.name);
    if (entry.isSymbolicLink() || realpathSync(path) !== path) {
      throw new Error(`${relative(webRoot, path)}: symlinks are not allowed in generated images.`);
    }
    if (entry.isDirectory()) continue;
    if (!entry.isFile() || ![".png", ".svg"].includes(extname(path))) {
      throw new Error(`Unexpected file in generated images: ${relative(webRoot, path)}`);
    }
    yield path;
  }
}

const outputs = await generate();
const orphans = [];
for await (const path of publicImages()) {
  if (!outputs.has(path)) orphans.push(path);
}
if (process.argv.includes("--check")) {
  for (const path of orphans) {
    process.stderr.write(`Unreferenced guide image: ${relative(webRoot, path)}\n`);
    process.exitCode = 1;
  }
  for (const [path, output] of outputs) {
    let checkedIn = null;
    try {
      checkedIn = await readFile(path);
    } catch {
      // The comparison below reports the same clear generated-output drift.
    }
    const current = checkedIn !== null && (typeof output === "string"
      ? normalizeLineEndings(checkedIn.toString("utf8")) === output
      : output.equals(checkedIn));
    if (!current) {
      process.exitCode = 1;
    }
  }
  if (process.exitCode === 1) {
    process.stderr.write(
      "Generated documentation is out of date. Run npm run docs:generate.\n",
    );
  }
} else {
  for (const path of outputs.keys()) await mkdir(dirname(path), { recursive: true });
  await Promise.all([...outputs].map(([path, output]) => writeFile(path, output)));
  await Promise.all(orphans.map((path) => unlink(path)));
}
