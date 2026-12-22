import type { Root as HastRoot, Element as HastElement, ElementContent } from "hast";
import Image from "next/image";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Figure, isFigureName } from "../components/ui/Figure";
import { CopyableCodeBlock } from "./CopyableCodeBlock";
import { documentationImages } from "./generated-content";
import { releaseId, releaseVersion, slugify } from "./markdownText";
import { nodeText } from "./nodeText";

// Raw HTML inside the Markdown is not rendered. Do not add an HTML plugin.

const LINK_BLOCKS: Record<string, true> = { li: true, p: true, td: true, th: true };

/** A link that is the whole content of a list item, paragraph or table cell
    stands alone, so it gets the kit's 24 px standalone target. Links inside a
    sentence stay inline. */
function markStandaloneLinks() {
  const visit = (parent: HastRoot | HastElement) => {
    for (const child of parent.children) {
      if (child.type !== "element") continue;
      if (LINK_BLOCKS[child.tagName]) {
        const content = child.children.filter((node) => node.type !== "text" || node.value.trim() !== "");
        const [only] = content;
        if (content.length === 1 && only.type === "element" && only.tagName === "a") {
          only.properties = { ...only.properties, className: ["rm-link--standalone"] };
        }
      }
      visit(child);
    }
  };
  return (tree: HastRoot) => visit(tree);
}

function headingId(children: ReactNode) {
  return slugify(nodeText(children)) || undefined;
}

/** Visible text of a Markdown element. */
function hastText(node: ElementContent): string {
  return node.type === "text" ? node.value : node.type === "element" ? node.children.map(hastText).join("") : "";
}

/** Header cells of a Markdown table, joined into the name of its scroll
    region, so several tables on one page get distinct names. */
function tableLabel(table: HastElement | undefined) {
  const cells: string[] = [];
  const visit = (parent: HastElement) => {
    for (const child of parent.children) {
      if (child.type !== "element") continue;
      if (child.tagName === "th") cells.push(hastText(child).trim());
      else visit(child);
    }
  };
  if (table) visit(table);
  return cells.length > 0 ? `Table: ${cells.join(", ")}` : "Table";
}

const expandedReleases = 3;

/** Everything below the newest three release headings folds into a closed
    disclosure under its heading. The page stays short, and every release
    heading keeps its place and anchor; Unreleased stays open. */
function collapseOlderReleases() {
  return (tree: HastRoot) => {
    const children: HastRoot["children"] = [];
    let releases = 0;
    let notes: HastElement | null = null;
    for (const node of tree.children) {
      if (node.type === "element" && node.tagName === "h2") {
        const version = releaseVersion(hastText(node));
        if (version) releases += 1;
        children.push(node);
        notes = null;
        if (version && releases > expandedReleases) {
          notes = { type: "element", tagName: "div", properties: { className: ["rm-disclosure__body"] }, children: [] };
          children.push({
            type: "element",
            tagName: "details",
            properties: { className: ["rm-disclosure", "rm-disclosure--plain"] },
            children: [
              {
                type: "element",
                tagName: "summary",
                properties: {},
                children: [
                  { type: "text", value: "Show notes" },
                  { type: "element", tagName: "span", properties: { className: ["rm-visually-hidden"] }, children: [{ type: "text", value: ` for ${version}` }] },
                ],
              },
              notes,
            ],
          });
        }
      } else if (notes && node.type !== "doctype") {
        notes.children.push(node);
      } else {
        children.push(node);
      }
    }
    tree.children = children;
  };
}

/** A paragraph holding nothing but one image renders as the image alone, so a
    figure never sits inside a <p>. */
function isImageParagraph(node: HastElement | undefined) {
  const content = node?.children.filter((child) => child.type !== "text" || child.value.trim() !== "") ?? [];
  return content.length === 1 && content[0].type === "element" && content[0].tagName === "img";
}

const sharedComponents: Components = {
  pre: ({ children }) => <CopyableCodeBlock>{children}</CopyableCodeBlock>,
  // Wide tables scroll sideways; the region takes focus so keyboards can scroll it.
  table: ({ node, children }) => (
    <div className="rm-table-wrap" tabIndex={0} role="region" aria-label={tableLabel(node)}>
      <table className="rm-table">{children}</table>
    </div>
  ),
};

const guideComponents: Components = {
  ...sharedComponents,
  h2: ({ children }) => <h2 id={headingId(children)}>{children}</h2>,
  h3: ({ children }) => <h3 id={headingId(children)}>{children}</h3>,
  h4: ({ children }) => <h4 id={headingId(children)}>{children}</h4>,
  p: ({ node, children }) => (isImageParagraph(node) ? <>{children}</> : <p>{children}</p>),
};

const changelogComponents: Components = {
  ...sharedComponents,
  // The page supplies its own title.
  h1: () => null,
  h2: ({ children }) => <h2 id={releaseId(nodeText(children))}>{children}</h2>,
};

/** A repository guide. Headings get the ids the outline links to. The title
    gets the status badge unless its text already names the status. A shared
    figure is inlined so it follows the theme; other images keep the size the
    docs generator recorded and load lazily after the first section heading. */
export function GuideMarkdown({ content, status }: { content: string; status?: string }) {
  const foldLine = content.split("\n").findIndex((line) => /^ {0,3}##\s/u.test(line)) + 1 || Infinity;
  const components: Components = {
    ...guideComponents,
    h1: ({ children }) => (
      <h1 className="rm-h1" id={headingId(children)}>
        {children}
        {status && !nodeText(children).toLowerCase().includes(status.toLowerCase()) ? (
          <>
            {" "}
            <span className="rm-badge rm-badge--accent">{status}</span>
          </>
        ) : null}
      </h1>
    ),
    img: ({ node, src, alt = "" }) => {
      const source = typeof src === "string" ? src : "";
      const figure = /^\/figures\/([a-z0-9-]+)\.svg$/u.exec(source)?.[1];
      if (figure && isFigureName(figure)) return <Figure name={figure} label={alt} />;
      // generate-docs.mjs records every image it rewrites; anything else is stale content.
      const size = documentationImages[source];
      if (!size) throw new Error(`The image ${source} has no recorded size. Run npm run docs:generate.`);
      return (
        <Image
          src={source}
          alt={alt}
          width={size.width}
          height={size.height}
          loading={(node?.position?.start.line ?? foldLine) < foldLine ? "eager" : "lazy"}
          unoptimized
        />
      );
    },
  };
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[markStandaloneLinks]} components={components}>
      {content}
    </ReactMarkdown>
  );
}

/** CHANGELOG.md. Release headings get the ids the release list links to. */
export function ChangelogMarkdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[markStandaloneLinks, collapseOlderReleases]}
      components={changelogComponents}
    >
      {content}
    </ReactMarkdown>
  );
}
