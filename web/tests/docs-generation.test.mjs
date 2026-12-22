import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  changelogReleases,
  guideSummary,
  markdownOutline,
  markdownSections,
  releaseId,
} from "../app/docs/markdownText.ts";

const execFileAsync = promisify(execFile);
// The copied generator must resolve the same Markdown packages as the site.
const fixturePrefix = fileURLToPath(new URL("./relmio-docs-", import.meta.url));

const guideNames = [
  "getting-started.md",
  "local-dashboard.md",
  "local-endpoints.md",
  "local-models.md",
  "hosting-compatibility.md",
  "local-n8n-stack.md",
  "vps-and-n8n.md",
  "n8n-configuration.md",
  "vps-supergrok.md",
  "claude-subscription.md",
  "ai-assistant.md",
  "agentic-n8n.md",
  "troubleshooting.md",
  "faq.md",
  "security.md",
  "reference.md",
];

/** A repository with the generator, its helper, every listed guide and a
    changelog. `files` adds or replaces files by repository path. Returns the
    generator's path. */
async function writeFixture(fixtureRoot, files = {}) {
  const generatorPath = join(fixtureRoot, "web", "scripts", "generate-docs.mjs");
  const helperPath = join(fixtureRoot, "web", "app", "docs", "markdownText.ts");
  await mkdir(dirname(generatorPath), { recursive: true });
  await mkdir(dirname(helperPath), { recursive: true });
  await copyFile(new URL("../scripts/generate-docs.mjs", import.meta.url), generatorPath);
  await copyFile(new URL("../app/docs/markdownText.ts", import.meta.url), helperPath);
  const contents = {
    ...Object.fromEntries(guideNames.map((name) => [
      `docs/${name}`,
      `# ${name}\r\n\r\nSee [Getting started](./getting-started.md).\r\n`,
    ])),
    "CHANGELOG.md": "# Changelog\r\n\r\n- Fixture entry: [Getting started](docs/getting-started.md) and " +
      "[Shutdown and account-lock recovery](docs/claude-native-prompt.md#shutdown-and-account-lock-recovery).\r\n",
    ...files,
  };
  for (const [path, content] of Object.entries(contents)) {
    await mkdir(dirname(join(fixtureRoot, path)), { recursive: true });
    await writeFile(join(fixtureRoot, path), content);
  }
  return generatorPath;
}

test("normalizes generated Markdown content to LF across host checkouts", async () => {
  const fixtureRoot = await mkdtemp(fixturePrefix);

  try {
    const generatorPath = await writeFixture(fixtureRoot);
    await execFileAsync(process.execPath, [generatorPath]);
    const generated = await import(
      pathToFileURL(join(fixtureRoot, "web", "app", "docs", "generated-content.ts")).href
    );

    assert.equal(
      generated.documentationBySlug.get("getting-started").content,
      "# getting-started.md\n\nSee [Getting started](/docs/getting-started).\n",
    );
    assert.equal(
      generated.changelogContent,
      "# Changelog\n\n- Fixture entry: [Getting started](/docs/getting-started) and " +
        "[Shutdown and account-lock recovery](https://github.com/Demonbane18/relmio/blob/main/docs/claude-native-prompt.md#shutdown-and-account-lock-recovery).\n",
    );
    const sectionsPath = join(fixtureRoot, "web", "app", "docs", "generated-sections.json");
    const sectionsSource = await readFile(sectionsPath, "utf8");
    assert.deepEqual(JSON.parse(sectionsSource)[0], {
      slug: "getting-started",
      id: "getting-started-md",
      heading: "getting-started.md",
      text: "See Getting started.",
    });
    await execFileAsync(process.execPath, [generatorPath, "--check"]);

    // Git for Windows may check the generated module out with CRLF too.
    const generatedPath = join(fixtureRoot, "web", "app", "docs", "generated-content.ts");
    const generatedSource = await readFile(generatedPath, "utf8");
    const windowsSource = generatedSource.replace(/\r\n?/gu, "\n").replace(/\n/gu, "\r\n");
    await writeFile(generatedPath, windowsSource, "utf8");
    await execFileAsync(process.execPath, [generatorPath, "--check"]);

    await writeFile(generatedPath, windowsSource.replace("Fixture entry", "Changed entry"), "utf8");
    await assert.rejects(
      execFileAsync(process.execPath, [generatorPath, "--check"]),
      (error) => error.code === 1 && /Generated documentation is out of date/u.test(error.stderr),
    );

    // Both generated files are checked, including when only the index drifts.
    await writeFile(generatedPath, generatedSource, "utf8");
    await writeFile(sectionsPath, sectionsSource.replace("See Getting started.", "Stale section."), "utf8");
    await assert.rejects(
      execFileAsync(process.execPath, [generatorPath, "--check"]),
      (error) => error.code === 1 && /Generated documentation is out of date/u.test(error.stderr),
    );
    await writeFile(sectionsPath, sectionsSource.replace(/\n/gu, "\r\n"), "utf8");
    await execFileAsync(process.execPath, [generatorPath, "--check"]);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

/** The first bytes of a PNG: enough for the generator to read its size. */
function pngHeader(width, height) {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
}

test("points guide images at the site: shared figures by name, other images copied with their size", async () => {
  const fixtureRoot = await mkdtemp(fixturePrefix);
  const guide = (body) => ({ "docs/getting-started.md": `# Start\n\n${body}\n` });
  const generate = (generatorPath, ...args) => execFileAsync(process.execPath, [generatorPath, ...args]);

  try {
    const diagram = pngHeader(320, 200);
    const generatorPath = await writeFixture(fixtureRoot, {
      ...guide([
        "![How the pieces connect](../src/ui/figures/connect.svg)",
        "",
        "## Install",
        "",
        '![A small diagram](images/diagram.png "Diagram")',
        "",
        "```md",
        "![Shown as code](images/not-copied.png)",
        "```",
      ].join("\n")),
      "src/ui/figures/connect.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 200" width="640" height="200"/>',
      "docs/images/diagram.png": diagram,
    });
    await generate(generatorPath);
    const generated = await import(
      pathToFileURL(join(fixtureRoot, "web", "app", "docs", "generated-content.ts")).href
    );
    const content = generated.documentationBySlug.get("getting-started").content;
    assert.match(content, /!\[How the pieces connect\]\(\/figures\/connect\.svg\)/u);
    assert.match(content, /!\[A small diagram\]\(\/docs-images\/images\/diagram\.png "Diagram"\)/u);
    assert.match(content, /!\[Shown as code\]\(images\/not-copied\.png\)/u, "code blocks stay as written");
    assert.deepEqual({ ...generated.documentationImages }, { "/docs-images/images/diagram.png": { width: 320, height: 200 } });
    const copy = join(fixtureRoot, "web", "public", "docs-images", "images", "diagram.png");
    assert.deepEqual(await readFile(copy), diagram);
    await generate(generatorPath, "--check");

    // A stale copy fails the check like any other generated file.
    await writeFile(copy, pngHeader(1, 1));
    await assert.rejects(generate(generatorPath, "--check"), (error) => error.code === 1);

    for (const [body, message] of [
      ["![](images/diagram.png)", /needs alt text/u],
      ["![Remote](https://example.com/x.png)", /relative path/u],
      ["![Narrow](../src/ui/figures/connect-narrow.svg)", /not a shared figure/u],
      ["See ![Inline](../src/ui/figures/connect.svg).", /standalone/u],
      ["[![Linked][d]](/docs)\n\n[d]: ../src/ui/figures/connect.svg", /standalone/u],
      ["![Missing](images/missing.png)", /must be a file under docs\//u],
      ["![Outside](../README.md)", /must be a file under docs\//u],
      ["![Outside](%2e%2e/README.md)", /must be a file under docs\//u],
      ["![Active](images/active.svg)", /use a PNG/u],
    ]) {
      await writeFixture(fixtureRoot, {
        ...guide(body),
        "docs/images/active.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
      });
      await assert.rejects(generate(generatorPath), (error) => message.test(error.stderr), body);
    }
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("an unreferenced guide image fails the check until its public copy is removed", async (t) => {
  const root = await mkdtemp(fixturePrefix);
  t.after(() => rm(root, { recursive: true, force: true }));
  const generator = await writeFixture(root, {
    "docs/getting-started.md": "![Old](images/old.png)",
    "docs/images/old.png": pngHeader(30, 20),
  });
  await execFileAsync(process.execPath, [generator]);
  const copy = join(root, "web/public/docs-images/images/old.png");
  await writeFile(join(root, "docs/getting-started.md"), "# No images");
  await assert.rejects(execFileAsync(process.execPath, [generator, "--check"]), /old\.png/u);
  assert.deepEqual(await readFile(copy), pngHeader(30, 20), "check is read-only");
  await execFileAsync(process.execPath, [generator]);
  await assert.rejects(readFile(copy), { code: "ENOENT" });
  await execFileAsync(process.execPath, [generator, "--check"]);
  await writeFile(copy, pngHeader(1, 1));
  await assert.rejects(execFileAsync(process.execPath, [generator, "--check"]), /old\.png/u);
});

for (const side of ["source", "output"]) {
  test(`guide image ${side} cannot escape through a linked directory`, async (t) => {
    const root = await mkdtemp(fixturePrefix);
    t.after(() => rm(root, { recursive: true, force: true }));
    const generator = await writeFixture(root, {
      "docs/getting-started.md": "![Nested](images/example.png)",
      "outside/example.png": pngHeader(10, 20),
      ...side === "output" && { "docs/images/example.png": pngHeader(30, 40) },
    });
    const folder = join(root, side === "source" ? "docs" : "web/public/docs-images");
    await mkdir(folder, { recursive: true });
    await symlink(join(root, "outside"), join(folder, "images"), "junction");
    for (const args of [[], ["--check"]]) {
      await assert.rejects(execFileAsync(process.execPath, [generator, ...args]), /outside|symlink/u);
      assert.deepEqual(await readFile(join(root, "outside/example.png")), pngHeader(10, 20));
    }
  });
}

test("resolves reference images and sorts copied sizes without changing Markdown examples", async () => {
  const root = await mkdtemp(fixturePrefix);
  const examples = [
    "Use `![Example](images/inline.png)` or `![Example](getting-started.md)`.",
    "",
    "    ![Example](images/indented.png)",
    "",
    "> ```md",
    "> ![Example](images/quoted.png)",
    "> ```",
  ].join("\n");
  try {
    const generator = await writeFixture(root, {
      "docs/getting-started.md": [
        "![Last][Z]", "", "![First][]", "", "![First]", "", "[Link][z]", "",
        "| Image | Note |", "| --- | --- |", "| ![A\\|B](images/a%20b.png) | Kept |", "",
        "![Diagram][fig]", "", "[fig]: ../src/ui/figures/connect.svg",
        '[z]: images/z.png "Last"', "[first]: <images/a b.png>", "", examples,
      ].join("\n"),
      "docs/images/z.png": pngHeader(90, 80),
      "docs/images/a b.png": pngHeader(30, 20),
      "src/ui/figures/connect.svg": '<svg width="640" height="200"/>',
    });
    await execFileAsync(process.execPath, [generator]);
    const { documentationBySlug, documentationImages } = await import(
      pathToFileURL(join(root, "web/app/docs/generated-content.ts")).href
    );
    const { content } = documentationBySlug.get("getting-started");
    const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, content));
    const sources = Array.from(html.matchAll(/<img [^>]*src="([^"]+)"/gu), ([, src]) => src);
    assert.deepEqual(sources, [
      "/docs-images/images/z.png", "/docs-images/images/a%20b.png", "/docs-images/images/a%20b.png",
      "/docs-images/images/a%20b.png", "/figures/connect.svg",
    ]);
    assert.match(html, /<td><img [^>]*alt="A\|B"[^>]*\/?><\/td>\s*<td>Kept<\/td>/u, "a pipe in alt text stays in its table cell");
    assert.ok(html.includes('title="Last"'));
    assert.ok(html.includes('href="images/z.png"'), "ordinary links still use the original definition");
    assert.ok(content.includes(examples), "code samples remain unchanged");
    assert.deepEqual(Object.entries(documentationImages), [
      ["/docs-images/images/a%20b.png", { width: 30, height: 20 }],
      ["/docs-images/images/z.png", { width: 90, height: 80 }],
    ]);
    assert.deepEqual(await readFile(join(root, "web/public/docs-images/images/z.png")), pngHeader(90, 80));
    await execFileAsync(process.execPath, [generator, "--check"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Markdown components forbid unsafe raw HTML rendering", async () => {
  const sources = await Promise.all(
    [
      "../app/docs/MarkdownContent.tsx",
      "../app/docs/DocumentPage.tsx",
      "../app/docs/CopyableCodeBlock.tsx",
      "../app/changelog/page.tsx",
    ].map((path) => readFile(new URL(path, import.meta.url), "utf8")),
  );

  // AGENTS.md forbids rendering untrusted text through HTML injection.
  for (const source of sources) {
    assert.doesNotMatch(source, /rehypeRaw|rehype-raw|dangerouslySetInnerHTML|innerHTML/u);
  }
});

test("builds the outline from h2 and h3 headings outside code blocks", () => {
  const markdown = [
    "# Guide",
    "## Use `relmio_start` with [the dashboard](https://example.com/x) ##",
    "```sh",
    "## not a heading",
    "```",
    "### Second **part**",
    "#### Too deep",
  ].join("\n");

  assert.deepEqual(markdownOutline(markdown), [
    { id: "use-relmio-start-with-the-dashboard", label: "Use relmio_start with the dashboard", level: 2 },
    { id: "second-part", label: "Second part", level: 3 },
  ]);
});

test("lists only h2 sections in a long guide outline", () => {
  const markdown = Array.from({ length: 10 }, (_, index) => `## Part ${index}\n### Detail ${index}`).join("\n");
  const outline = markdownOutline(markdown);

  assert.equal(outline.length, 10);
  assert.ok(outline.every((item) => item.level === 2));
});

test("links every changelog release to the id its rendered heading gets", () => {
  const groups = changelogReleases(
    [
      "# Changelog",
      "## Unreleased",
      "## [0.18.0-experimental.2] - 2026-09-28",
      "## [0.17.1] - 2026-09-20",
      "## [0.17.0] - 2026-09-18",
      "## [0.9.1] - 2026-08-01",
      "[0.17.1]: https://github.com/Demonbane18/relmio/compare/v0.17.0...v0.17.1",
    ].join("\n"),
  );

  assert.deepEqual(
    groups.map((group) => [group.series, group.releases.map((release) => [release.short, release.id])]),
    [
      ["0.18", [["exp.2", "v0-18-0-experimental-2"]]],
      ["0.17", [[".1", "v0-17-1"], [".0", "v0-17-0"]]],
      ["0.9", [[".1", "v0-9-1"]]],
    ],
  );
  // Linked versions render without brackets; unlinked ones keep them.
  assert.equal(releaseId("0.17.1 - 2026-09-20"), "v0-17-1");
  assert.equal(releaseId("[0.18.0-experimental.2] - 2026-09-28"), "v0-18-0-experimental-2");
});

test("summarizes a guide with the full sentences of its first prose paragraph that fit", () => {
  const summary = guideSummary(
    [
      "# Guide",
      "",
      "| a | b |",
      "",
      `Relmio connects [local tools](./x.md) to \`n8n\`. ${"More words follow here. ".repeat(10)}`,
      "continues on the next line.",
    ].join("\n"),
  );

  assert.ok(summary.startsWith("Relmio connects local tools to n8n."));
  assert.ok(summary.endsWith("here."), summary);
  assert.ok(summary.length <= 160);
  // Every whole sentence that fits is kept.
  assert.ok(summary.length > 160 - "More words follow here. ".length, summary);
});

test("cuts a guide summary at a word boundary when no sentence fits", () => {
  const summary = guideSummary(`${"Relmio keeps every credential where it belongs ".repeat(5)}today.`);

  assert.ok(summary.endsWith("…"), summary);
  assert.ok(summary.length <= 161);
  assert.doesNotMatch(summary, / …$/u);
});

test("indexes heading anchors and plain section text, keeping fenced code in its section", () => {
  const markdown = [
    "# Guide",
    "",
    "Check the **host key**.",
    "## Use `relmio_start` with [the dashboard](https://example.com/x) ##",
    "> Compare the fingerprint.",
    "- On Windows, open [PowerShell](https://example.com/terminal).",
    "```sh",
    "## not a heading",
    "printf 'host key'",
    "```",
    "### Second **part**",
    "#### Deeper heading",
    "| Setting | Value |",
    "| --- | --- |",
    "| platform | windows |",
  ].join("\n");

  assert.deepEqual(markdownSections(markdown), [
    { id: "guide", heading: "Guide", text: "Check the host key." },
    {
      id: "use-relmio-start-with-the-dashboard",
      heading: "Use relmio_start with the dashboard",
      text: "Compare the fingerprint. On Windows, open PowerShell. ## not a heading printf 'host key'",
    },
    {
      id: "second-part",
      heading: "Second part",
      text: "Deeper heading Setting Value platform windows",
    },
  ]);
});
