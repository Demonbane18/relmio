import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import test from "node:test";
import { changelogContent, documentationBySlug } from "../app/docs/generated-content.ts";
import { changelogReleases, matchingSections, sectionHref } from "../app/docs/markdownText.ts";

async function requestApp(path = "/", init = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, {
      ...init,
      headers: { accept: "text/html", ...init.headers },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

function headerLinks(html) {
  const header = html.match(/<header\b[\s\S]*?<\/header>/u)?.[0] ?? "";
  return [...header.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gu)].map(([, attributes, inner]) => ({
    attributes,
    text: inner.replace(/<[^>]*>/gu, "").trim(),
  }));
}

const logoFile = await readFile(new URL("../public/relmio-icon-rounded.svg", import.meta.url), "utf8");
const logoShapes = (svg) => [...svg.matchAll(/ (?:d|cx|cy|r)="([^"]+)"/gu)].map(([, value]) => value);

function assertSharedTopBar(html, currentLabel) {
  const header = html.match(/<header\b[\s\S]*?<\/header>/u)?.[0] ?? "";
  // The brand link draws the logo file's own shapes inline, as decoration beside its name.
  const brand = header.match(/<a\b[^>]*aria-label="Relmio home"[^>]*>([\s\S]*?)<\/a>/u)?.[1] ?? "";
  const mark = brand.match(/<svg\b[^>]*aria-hidden="true"[\s\S]*?<\/svg>/u)?.[0] ?? "";
  assert.deepEqual(logoShapes(mark), logoShapes(logoFile));
  assert.match(header, /<legend[^>]*>Color theme<\/legend>/u);
  for (const mode of ["system", "light", "dark"]) {
    assert.match(header, new RegExp(`name="color-theme"[^>]*value="${mode}"|value="${mode}"[^>]*name="color-theme"`, "u"));
  }

  const links = headerLinks(html);
  for (const [href, label] of [["/", "Home"], ["/install", "Install"], ["/docs", "Docs"], ["/changelog", "Changelog"]]) {
    const link = links.find((candidate) => candidate.text === label && candidate.attributes.includes(`href="${href}"`));
    assert.ok(link, `missing top-bar link ${label}`);
    assert.equal(
      /aria-current="page"/u.test(link.attributes),
      label === currentLabel,
      `${label} aria-current`,
    );
  }

  for (const href of ["https://ko-fi.com/paldogies", "https://github.com/Demonbane18/relmio"]) {
    const external = links.filter((link) => link.attributes.includes(`href="${href}"`));
    assert.ok(external.length > 0, `missing ${href}`);
    for (const link of external) {
      assert.match(link.attributes, /target="_blank"/u);
      assert.match(link.attributes, /rel="noopener noreferrer"/u);
    }
  }
  assert.match(header, /aria-label="Support Relmio on Ko-fi \(opens in a new tab\)"/u);
}

const footerPages = ["/", "/install", "/docs", "/docs/local-endpoints", "/changelog", "/missing-page"];
const footerExternalLinks = [
  ["https://www.npmjs.com/package/relmio", "npm"],
  ["https://github.com/Demonbane18/relmio", "GitHub"],
  ["https://github.com/Demonbane18", "Demonbane18"],
  ["https://x.com/fusheenn", "@fusheenn"],
  ["https://www.linkedin.com/in/john-paul-fusin-35846714a/", "in/john-paul-fusin-35846714a"],
  ["https://www.youtube.com/@harness.engineer", "@harness.engineer"],
  ["https://www.facebook.com/fusin.automation/", "fusin.automation"],
  ["https://ko-fi.com/paldogies", "Ko-fi"],
];

function assertSiteFooter(html, path) {
  const footer = html.slice(html.lastIndexOf("<footer"));
  const links = [...footer.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gu)].map(([, attributes, inner]) => ({
    attributes,
    text: inner.replace(/<[^>]*>/gu, ""),
  }));
  for (const [href, label] of [["/install", "Install"], ["/docs", "Docs"], ["/changelog", "Changelog"]]) {
    assert.ok(
      links.some((link) => link.attributes.includes(`href="${href}"`) && link.text.trim() === label),
      `${path}: missing footer link ${label}`,
    );
  }
  for (const [href, visible] of footerExternalLinks) {
    const link = links.find((candidate) => candidate.attributes.includes(`href="${href}"`));
    assert.ok(link, `${path}: missing footer link ${href}`);
    assert.ok(link.text.includes(visible), `${path}: ${href} shows ${visible}`);
    assert.match(link.attributes, /target="_blank"/u, href);
    assert.match(link.attributes, /rel="noopener noreferrer"/u, href);
    assert.match(link.text, /\(opens in a new tab\)/u, href);
  }
  const text = footer.replace(/<[^>]*>/gu, "");
  assert.match(
    text,
    new RegExp(`© ${new Date().getFullYear()} John Paul Fusin\\. Relmio is released under the Apache-2\\.0 license`, "u"),
    path,
  );
}

test("every page ends with the site footer, its links and the current copyright year", async () => {
  for (const path of footerPages) {
    const response = await requestApp(path);
    assertSiteFooter(await response.text(), path);
  }
});

test("server-renders the Relmio home page with the shared top bar", async () => {
  const response = await requestApp();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  const text = html.replace(/<[^>]*>/g, "");
  assert.match(html, /<title>Relmio \| Connect local AI tools safely<\/title>/i);
  assert.match(text, /Bring your AI sign-ins to your tools\./);
  assertSharedTopBar(html, "Home");

  const hero = html.match(/<section\b[^>]*aria-labelledby="home-title"[\s\S]*?<\/section>/u)?.[0] ?? "";
  assert.match(
    hero.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " "),
    /Use your own ChatGPT, Claude or SuperGrok plan, or a local model, in your self-hosted n8n\./u,
  );
  assert.match(hero, /<figure[^>]*data-scene-running[^>]*>[\s\S]*?<svg[^>]*aria-hidden="true"[^>]*>/u);
  // The scene's role labels are page text, hidden with the decorative scene.
  const roles = hero.match(/<div aria-hidden="true">([\s\S]*?)<\/div>/u)?.[1] ?? "";
  assert.deepEqual([...roles.matchAll(/<span[^>]*>([^<]+)<\/span>/gu)].map(([, label]) => label), ["Your AI plan", "Relmio", "Your n8n"]);
  assert.doesNotMatch(hero, />(?:VPS|Local)</u);

  // Home keeps its documented order: hero, How it works, hosted chat, safety.
  const [howAt, chatAt, securityAt] = ['id="how-it-works"', 'id="chat"', 'id="security"'].map((id) => html.indexOf(id));
  assert.ok(howAt > 0 && howAt < chatAt && chatAt < securityAt, "section order");
  const how = html.slice(howAt, chatAt);
  for (const heading of ["For n8n", "For developers", "What you need"]) {
    assert.match(how, new RegExp(`<h3[^>]*>${heading}</h3>`, "u"));
  }
  for (const route of [
    "n8n with ChatGPT sign-in",
    "SuperGrok for n8n",
    "Claude for n8n",
    "Local model for n8n",
    "n8n Code Sandbox",
    "SuperGrok OAuth",
    "Codex Chat Adapter",
    "Codex App Server",
  ]) {
    assert.match(how, new RegExp(`<h4[^>]*>${route}(?:<|$)`, "u"), route);
  }
  assert.equal((how.match(/>Experimental<\/span>/gu) ?? []).length, 5);
  assert.match(how.replaceAll("<!-- -->", ""), /<h4[^>]*>Claude for n8n\s*<span[^>]*>Experimental<\/span>/u);
  assert.equal((how.match(/Not affiliated with or endorsed by Anthropic/gu) ?? []).length, 1);
  assert.match(how, /unauthorized means, including services that route requests through consumer subscriptions/u);
  assert.ok(how.includes('href="/docs/claude-subscription#policy-risk"'));
  // One request's trip: three steps of text in order. The picture beside them is decoration.
  const trip = how.match(/<ol\b[^>]*>([\s\S]*?)<\/ol>/u)?.[1] ?? "";
  assert.deepEqual(
    [...trip.matchAll(/<h3[^>]*>([^<]+)<\/h3>/gu)].map(([, title]) => title),
    ["Your n8n asks", "Relmio checks the key", "Your plan answers"],
  );
  for (const fact of [/Relmio key/u, /n8n container, image and workflows stay as they are/u, /no host port/u, /your own sign-in/u]) {
    assert.match(trip, fact);
  }
  for (const picture of how.match(/<(?:svg|img)\b[^>]*>/gu) ?? []) assert.match(picture, /aria-hidden="true"/u);
  assert.match(html, /href="\/install"[^>]*>[\s\S]*?Install Relmio/u);
  assert.match(text, /does not edit the existing n8n container, image, or workflows/u);
  const notice = html.match(/<section[^>]*id="chat"[\s\S]*?<\/section>/u)?.[0] ?? "";
  assert.ok(notice, "the #chat anchor still lands on a section");
  assert.match(notice, /href="\/install"/u);
  const visibleNotice = notice.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gu, "");
  assert.match(visibleNotice, /<button[^>]*type="button"[^>]*>[^<]*saved sign-in[^<]*this site[^<]*<\/button>/iu);
  const visibleText = visibleNotice.replace(/<[^>]*>/gu, "");
  assert.match(visibleText, /relmio\.vercel\.app[^.]*preview address[^.]*browser settings/iu);
  assert.match(visibleText, /Login connections[^.]*Disconnect if available/iu);
  assert.match(visibleText, /logging out[^.]*does not confirm[^.]*revoked/iu);
  assert.match(notice, /role="status"[^>]*aria-live="polite"/u);
  assert.doesNotMatch(html, /Hosted chat console|chromewebstore\.google\.com|addons\.mozilla\.org|EvanZhouDev\/openai-oauth/u);
  assert.doesNotMatch(html, /href="\/#chat"/u, "no link points at the retired chat");
  assert.doesNotMatch(html, /data-astryx-theme|codex-preview|Your site is taking shape/u);
});

test("missing pages keep a 404 with a usable main and recovery links", async () => {
  const response = await requestApp("/missing-page");
  assert.equal(response.status, 404);
  const html = await response.text();
  assert.match(html, /<meta (?=[^>]*name="robots")(?=[^>]*content="noindex)[^>]*>/u);
  assert.equal((html.match(/<main\b/gu) ?? []).length, 1);
  assert.match(html, /<main[^>]*id="main-content"[^>]*tabindex="-1"/u);
  for (const path of ["/", "/install", "/docs"]) assert.ok(html.includes(`href="${path}"`));
});

test("every page enforces a fresh script nonce that its theme bootstrap and other scripts carry", async () => {
  const paths = ["/", "/docs/local-endpoints", "/missing-page"];
  const nonces = new Set();
  for (const path of paths) {
    const response = await requestApp(path);
    const policy = response.headers.get("content-security-policy") ?? "";
    const nonce = policy.match(/script-src 'self' 'nonce-([^']+)' 'strict-dynamic'(?:;|$)/u)?.[1];
    assert.ok(nonce, `${path}: ${policy}`);
    assert.match(policy, /(?:^|; )default-src 'self'(?:;|$)/u, path);
    assert.equal(response.headers.get("content-security-policy-report-only"), null, path);
    assert.doesNotMatch(policy, /(?:^|; )frame-src /u, `${path}: no frame exceptions`);
    assert.match(policy, /(?:^|; )connect-src 'self'(?:;|$)/u, `${path}: connections stay on the site`);
    nonces.add(nonce);

    const html = await response.text();
    const bootstrap = html.match(/<script\b([^>]*)>[^<]*relmio-color-mode[^<]*<\/script>/u);
    assert.ok(bootstrap, `${path}: theme bootstrap`);
    assert.ok(bootstrap[1].includes(`nonce="${nonce}"`), `${path}: bootstrap nonce`);
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gu)) {
      assert.ok(tag.includes(`nonce="${nonce}"`), `${path}: ${tag}`);
    }
  }
  assert.equal(nonces.size, paths.length, "each response gets its own nonce");
});

test("public pages use their own canonical and social URL despite tracking parameters", async () => {
  for (const path of ["/", "/install", "/docs", "/docs/security", "/changelog"]) {
    const response = await requestApp(`${path}?utm_source=check`);
    assert.equal(response.status, 200, path);
    const html = await response.text();
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/u)?.[1];
    const socialUrl = html.match(/<meta property="og:url" content="([^"]+)"/u)?.[1];
    assert.ok(canonical, path);
    assert.equal(new URL(canonical).pathname, path);
    assert.equal(new URL(canonical).search, "");
    assert.equal(socialUrl, canonical);
    assert.match(html, /property="og:image" content="https?:\/\/[^"]+\/og\.png"/u);
    assert.match(html, /name="twitter:image" content="https?:\/\/[^"]+\/og\.png"/u);
  }
});

test("every fragment link in the docs and every home guide link has a rendered target", async () => {
  const targets = new Map();
  const links = [];
  for (const path of ["/", "/docs", ...Array.from(documentationBySlug.keys(), (slug) => `/docs/${slug}`)]) {
    const response = await requestApp(path);
    assert.equal(response.status, 200, path);
    const html = (await response.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gu, "");
    targets.set(path, new Set(Array.from(html.matchAll(/\sid="([^"]+)"/gu), ([, id]) => id)));
    for (const [, href] of html.matchAll(/<a\b[^>]*\shref="([^"]*#[^"]+)"/gu)) {
      if (href.startsWith("#") || href.startsWith("/docs/")) links.push({ path, href });
    }
  }
  assert.ok(links.some(({ href }) => href.startsWith("#")), "links within a guide are collected too");
  const missing = links.filter(({ path, href }) => {
    const [page, id] = href.split("#");
    return !targets.get(page || path)?.has(decodeURIComponent(id));
  });
  assert.deepEqual(missing, []);
});

test("robots and sitemap expose all published guide URLs", async () => {
  const [robots, sitemap] = await Promise.all([requestApp("/robots.txt"), requestApp("/sitemap.xml")]);
  assert.equal(robots.status, 200);
  assert.equal(sitemap.status, 200);
  const robotsText = await robots.text();
  const sitemapUrl = robotsText.match(/Sitemap: ([^\s]+)/u)?.[1];
  assert.equal(new URL(sitemapUrl).pathname, "/sitemap.xml");
  const xml = await sitemap.text();
  const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(([, url]) => new URL(url).pathname);
  for (const path of ["/", "/install", "/docs", "/changelog", "/docs/security", "/docs/vps-supergrok", "/docs/claude-subscription"]) {
    assert.ok(paths.includes(path), path);
  }
  assert.ok(!paths.includes("/chat"), "the /chat redirect is not listed");
});

test("forwarded hosts cannot replace public canonical, social or sitemap URLs", async () => {
  const headers = {
    host: "relmio.jpfusin.tech",
    "x-forwarded-host": "boundary-audit.invalid",
    "x-forwarded-proto": "http",
  };
  const origin = "https://relmio.jpfusin.tech";
  const [page, robots, sitemap] = await Promise.all([
    requestApp("/install", { headers }),
    requestApp("/robots.txt", { headers }),
    requestApp("/sitemap.xml", { headers }),
  ]);
  assert.equal(page.status, 200);
  assert.equal(robots.status, 200);
  assert.equal(sitemap.status, 200);
  const html = await page.text();
  assert.ok(html.includes(`<link rel="canonical" href="${origin}/install"`));
  assert.ok(html.includes(`<meta property="og:url" content="${origin}/install"`));
  assert.ok((await robots.text()).includes(`Sitemap: ${origin}/sitemap.xml`));
  const xml = await sitemap.text();
  assert.ok(xml.includes(`<loc>${origin}/install</loc>`));
  assert.doesNotMatch(xml, /boundary-audit\.invalid/u);
});

test("loopback hosts keep their own HTTP origin despite forwarded headers", async () => {
  for (const host of ["127.0.0.1:3417", "localhost:3421", "[::1]:3456"]) {
    const response = await requestApp("/robots.txt", {
      headers: {
        host,
        "x-forwarded-host": "boundary-audit.invalid",
        "x-forwarded-proto": "https",
      },
    });
    assert.equal(response.status, 200, host);
    assert.ok((await response.text()).includes(`Sitemap: http://${host}/sitemap.xml`), host);
  }
});

test("the old /chat address redirects permanently to the hosted chat notice on the home page", async () => {
  const response = await requestApp("/chat");
  assert.equal(response.status, 308);
  const location = new URL(response.headers.get("location") ?? "", "http://localhost");
  assert.equal(location.pathname, "/");
  assert.equal(location.hash, "#chat");
});

test("server-renders canonical generated Markdown documentation routes", async () => {
  const [indexResponse, troubleshootingResponse] = await Promise.all([
    requestApp("/docs"),
    requestApp("/docs/troubleshooting"),
  ]);
  assert.equal(indexResponse.status, 200);
  assert.equal(troubleshootingResponse.status, 200);

  const [indexHtml, troubleshootingHtml] = await Promise.all([
    indexResponse.text(),
    troubleshootingResponse.text(),
  ]);
  assert.match(indexHtml, /Relmio documentation/u);
  assert.match(indexHtml, /href="\/docs\/getting-started"/u);
  assert.match(indexHtml, /href="\/docs\/vps-supergrok"/u);
  assert.match(indexHtml, /aria-label="Documentation navigation"/u);
  assert.match(indexHtml, /Find a guide/u);
  const description = indexHtml.match(/<meta name="description" content="([^"]+)"/u)?.[1] ?? "";
  assert.ok(description.length >= 145 && description.length <= 160, description);
  assert.match(
    troubleshootingHtml,
    /Canonical guide · Source <code>docs\/troubleshooting\.md<\/code>/u,
  );
  assert.match(troubleshootingHtml, /aria-label="Adjacent documentation"/u);
  assert.match(troubleshootingHtml, /id="local-image-build-failed"/u);
  assert.match(troubleshootingHtml, /Local image build failed/u);
  assertSharedTopBar(indexHtml, "Docs");
});

test("explicit guide summaries appear on index cards and in page metadata", async () => {
  const indexHtml = await (await requestApp("/docs")).text();
  for (const slug of ["troubleshooting", "security"]) {
    const summary = documentationBySlug.get(slug).summary;
    assert.equal(typeof summary, "string");
    assert.ok(summary.length > 0 && summary.length <= 160);
    const links = [...indexHtml.matchAll(new RegExp(`<a\\b[^>]*href="/docs/${slug}"[^>]*>([\\s\\S]*?)</a>`, "gu"))];
    assert.ok(links.some(([, content]) => content.replace(/<[^>]*>/gu, "").includes(summary)), slug);
    const html = await (await requestApp(`/docs/${slug}`)).text();
    assert.equal(html.match(/<meta name="description" content="([^"]+)"/u)?.[1], summary);
  }
});

test("section search links land on rendered heading anchors", async () => {
  const sections = JSON.parse(await readFile(new URL("../app/docs/generated-sections.json", import.meta.url), "utf8"));
  const pages = new Map();
  for (const query of ["fingerprint", "windows", "host key"]) {
    const section = matchingSections(sections, query)[0];
    assert.ok(section, query);
    const link = new URL(sectionHref(section), "http://localhost");
    if (!pages.has(link.pathname)) {
      const response = await requestApp(link.pathname);
      assert.equal(response.status, 200, query);
      pages.set(link.pathname, await response.text());
    }
    assert.equal(link.hash, `#${section.id}`);
    assert.match(pages.get(link.pathname), new RegExp(`<h[1-3]\\b[^>]*id="${section.id}"`, "u"), query);
  }
});

test("marks the experimental Claude guide in the guide list and on its page", async () => {
  const response = await requestApp("/docs/claude-subscription");
  assert.equal(response.status, 200);
  const html = await response.text();
  const heading = html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/u)?.[0] ?? "";
  assert.equal((heading.replace(/<[^>]*>/gu, "").match(/experimental/giu) ?? []).length, 1);
  assert.match(html, /<p[^>]*>Canonical guide · Source <code>docs\/claude-subscription\.md<\/code><\/p>/u);
  assert.match(html, /href="\/docs\/claude-subscription"[^>]*>.*?Claude subscription<span class="rm-badge rm-badge--accent">Experimental<\/span>/su);
  assert.match(html, /not affiliated with or endorsed by Anthropic/iu);
  const indexHtml = await (await requestApp("/docs")).text();
  assert.match(indexHtml, /href="\/docs\/claude-subscription"[^>]*>.*?Claude subscription<span class="rm-badge rm-badge--accent">Experimental<\/span>/su);
});

async function buttonFixture(path, component, browser, props) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  const slots = [];
  let slot;
  runInNewContext(compiled, Object.assign(browser, {
    window: browser,
    exports,
    require(name) {
      if (name === "react") return {
        useEffect() {},
        useMemo(create) { return create(); },
        useRef(initial) { return slots[slot++] ??= { current: initial }; },
        useState(initial) {
          const index = slot++;
          slots[index] ??= initial;
          return [slots[index], (value) => { slots[index] = value; }];
        },
      };
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (name === "../docs/useActiveSection") return { useActiveSection: () => browser.location.hash.slice(1) };
      if (name === "../docs/docs.module.css") return { default: {} };
      if (name === "./classNames") return { classNames: (...names) => names.join(" ") };
      if (name === "./Icon") return { Icon: () => null };
      throw new Error(`Unexpected import: ${name}`);
    },
  }));
  return () => {
    slot = 0;
    return exports[component](props).props.children;
  };
}

test("activating the current release again reopens its closed notes without a hash change", async () => {
  const release = changelogReleases(changelogContent).flatMap((group) => group.releases)[3];
  class HTMLDetailsElement { open = false; }
  const notes = new HTMLDetailsElement();
  const browser = {
    location: { hash: `#${release.id}` },
    HTMLDetailsElement,
    document: { getElementById: (id) => id === release.id ? { nextElementSibling: notes } : null },
  };
  const render = await buttonFixture("../app/changelog/ReleaseNavigation.tsx", "ReleaseNavigation", browser, {
    groups: [{ series: "older", releases: [release] }], track: true,
  });
  function findChip(element) {
    if (element?.props?.href === browser.location.hash) return element;
    for (const child of [element?.props?.children].flat()) {
      if (!child?.props) continue;
      const match = findChip(child);
      if (match) return match;
    }
  }
  const chip = findChip(render());
  assert.ok(chip);
  for (const key of ["metaKey", "ctrlKey", "shiftKey"]) chip.props.onClick({ [key]: true });
  assert.equal(notes.open, false, "a click that opens another tab leaves this page alone");
  chip.props.onClick({});
  assert.equal(notes.open, true);
});

test("saved sign-in cleanup confirms removal only when both stores are clear", async () => {
  const removed = new Set();
  let request;
  const sessionStorage = { removeItem(key) { removed.add(key); } };
  const browser = {
    sessionStorage,
    indexedDB: { deleteDatabase(name) { removed.add(name); return (request = {}); } },
  };
  const render = await buttonFixture("../app/components/SavedSignInCleanup.tsx", "SavedSignInCleanup", browser);
  const press = () => render()[0].props.onClick();
  function assertFinished(pattern) {
    const [button, status] = render();
    assert.ok(!button.props["aria-busy"]);
    assert.match(status.props.children, pattern);
  }

  press();
  assert.deepEqual(removed, new Set(["openai-oauth:pending-login", "openai-oauth"]));
  request.onblocked();
  assert.equal(render()[0].props["aria-busy"], true);
  assert.match(render()[1].props.children, /close other tabs/iu);
  request.onsuccess();
  assertFinished(/removed from this site/iu);

  const denied = () => { throw new Error("Storage unavailable"); };
  const unchecked = /could not check.*clear this site.*browser settings/iu;
  browser.sessionStorage = { removeItem: denied };
  press();
  request.onsuccess();
  assertFinished(unchecked);

  browser.sessionStorage = sessionStorage;
  const failed = /could not remove.*clear this site.*browser settings/iu;
  press();
  request.onerror();
  assertFinished(failed);
  browser.indexedDB.deleteDatabase = denied;
  press();
  assertFinished(failed);
  delete browser.indexedDB;
  press();
  assertFinished(unchecked);
  Object.defineProperty(browser, "indexedDB", { get: denied });
  press();
  assertFinished(unchecked);
});

test("copy button copies current code and shows a manual fallback on each failure", async () => {
  const code = { textContent: "old command" };
  let copied;
  let fireTimer;
  const browser = {
    document: { getElementById: () => code },
    navigator: { clipboard: { async writeText(text) { copied = text; } } },
    clearTimeout() {},
    setTimeout(callback) { fireTimer = callback; return 1; },
  };
  const render = await buttonFixture("../app/components/ui/CopyButton.tsx", "CopyButton", browser, {
    targetId: "rendered-code", label: "command",
  });
  const [button] = render();
  code.textContent = "displayed command";
  await button.props.onClick();
  assert.equal(copied, "displayed command");
  assert.equal(render()[1].props.children, "Copied command.");
  assert.equal(button.props["aria-label"], "Copy command");
  assert.equal(render()[0].props["data-copied"], "");
  fireTimer();
  assert.equal(render()[0].props["data-copied"], undefined);

  for (const clipboard of [{ async writeText() { throw new Error("Clipboard unavailable"); } }, undefined]) {
    browser.navigator.clipboard = clipboard;
    await render()[0].props.onClick();
    assert.equal(render()[1].props.children, "", "clear the previous result before announcing a failure");
    fireTimer();
    const [copyButton, status] = render();
    assert.equal(copyButton.props["data-copied"], undefined);
    assert.equal(status.props.role, "status");
    assert.doesNotMatch(status.props.className ?? "", /rm-visually-hidden/u);
    assert.match(status.props.children, /copy failed.*copy it manually/iu);
    assert.equal(code.textContent, "displayed command");
  }
});

test("a late failure from an earlier copy does not replace a later success", async () => {
  const writes = [];
  const timers = [];
  const browser = {
    document: { getElementById: () => ({ textContent: "command" }) },
    navigator: { clipboard: { writeText: () => new Promise((resolve, reject) => writes.push({ resolve, reject })) } },
    clearTimeout() {},
    setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; },
  };
  const render = await buttonFixture("../app/components/ui/CopyButton.tsx", "CopyButton", browser, {
    targetId: "rendered-code", label: "command",
  });
  const first = render()[0].props.onClick();
  const second = render()[0].props.onClick();
  writes[1].resolve();
  await second;
  writes[0].reject(new Error("Clipboard unavailable"));
  await first;
  for (const { callback, delay } of timers) if (delay < 2000) callback();
  const [button, status] = render();
  assert.equal(status.props.children, "Copied command.");
  assert.equal(button.props["data-copied"], "");
});

test("theme changes crossfade only when supported and motion is allowed", async () => {
  const source = await readFile(new URL("../app/providers.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const jsx = (type, props) => ({ type, props });
  for (const [supported, reducedMotion] of [[true, false], [true, true], [false, false]]) {
    const exports = {};
    const dataset = {};
    const stored = new Map();
    let transitions = 0;
    let selectedMode;
    const document = { documentElement: { dataset } };
    if (supported) {
      document.startViewTransition = (update) => { transitions++; update(); };
    }
    runInNewContext(compiled, {
      exports,
      document,
      window: {
        matchMedia: () => ({ matches: reducedMotion }),
        localStorage: { setItem: (key, value) => stored.set(key, value) },
      },
      require(name) {
        if (name === "react") return {
          createContext: () => ({ Provider: "theme-provider" }),
          useEffect() {},
          useMemo: (getValue) => getValue(),
          useCallback: (callback) => callback,
          useState: (initial) => [initial, (value) => { selectedMode = value; }],
        };
        if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
        throw new Error(`Unexpected import: ${name}`);
      },
    });
    const { setMode } = exports.Providers({ children: null }).props.value;
    setMode("dark");
    assert.equal(dataset.theme, "dark");
    assert.equal(selectedMode, "dark");
    assert.equal(stored.get("relmio-color-mode"), "dark");
    assert.equal(transitions, supported && !reducedMotion ? 1 : 0);
    setMode("system");
    assert.equal(dataset.theme, undefined);
    assert.equal(stored.get("relmio-color-mode"), "system");
  }
});

test("renders a command-first self-hosted n8n install page", async () => {
  const response = await requestApp("/install");
  assert.equal(response.status, 200);

  const [html, installScript, commandPromptInstallScript, powerShellInstallScript] = await Promise.all([
    response.text(),
    readFile(new URL("../dist/client/install.sh", import.meta.url), "utf8"),
    readFile(new URL("../dist/client/install.cmd", import.meta.url), "utf8"),
    readFile(new URL("../dist/client/install.ps1", import.meta.url), "utf8"),
  ]);
  assert.match(html, /Install Relmio on your computer\./);
  assertSharedTopBar(html, "Install");
  const jump = html.indexOf('href="#install-command"');
  const checklist = html.indexOf('id="what-you-need-title"');
  assert.ok(jump > 0 && jump < checklist && checklist < html.indexOf('id="install-command"'),
    "visitors can jump over prerequisites to the installer");
  const needs = html.slice(checklist, html.indexOf("</section>", checklist)).replaceAll("<!-- -->", "");
  assert.match(needs, /Claude<\/strong>\s*<span[^>]*>Experimental<\/span>/u);
  assert.match(needs, /href="\/docs\/claude-subscription#policy-risk"/u);
  assert.match(needs, /SuperGrok<\/strong>\s*<span[^>]*>Experimental<\/span>/u);
  assert.match(needs, /href="\/docs\/vps-supergrok"/u);
  assert.match(html, /Self-hosted n8n/);
  assert.doesNotMatch(html, /Hostinger VPS/);
  assert.match(
    html,
    /Experimental SuperGrok setup works with local apps and private local or VPS n8n companions without a ChatGPT credential\./,
  );
  assert.match(
    html,
    /curl -fsSL --connect-timeout 10 --retry 3 https:\/\/relmio\.jpfusin\.tech\/install\.sh \| sh/,
  );
  assert.match(html, /<noscript>[\s\S]*?curl -fsSL --connect-timeout 10 --retry 3 https:\/\/relmio\.jpfusin\.tech\/install\.sh \| sh[\s\S]*?npx --yes --ignore-scripts --maxsockets=1 relmio@latest[\s\S]*?<\/noscript>/u);
  const fallback = html.match(/<noscript>([\s\S]*?)<\/noscript>/u)?.[1] ?? "";
  assert.equal((fallback.match(/<details\b/gu) ?? []).length, 4);
  assert.doesNotMatch(fallback, /<details\b[^>]*\bopen\b/u);
  for (const label of ["Homebrew", "PowerShell", "CMD", "NPX"]) {
    assert.ok(fallback.includes(`<summary>${label}</summary>`), label);
  }
  assert.match(
    html,
    /brew tap Demonbane18\/relmio &amp;&amp; brew trust --formula Demonbane18\/relmio\/relmio &amp;&amp; brew install relmio/,
  );
  assert.doesNotMatch(html, /brew trust Demonbane18\/relmio(?:\s|&)/);
  assert.doesNotMatch(html, /\bwinget install\b/i);
  assert.match(html, /Homebrew is public/);
  assert.match(html, /trusts only the Relmio formula/);
  const homebrewPanel = html.match(/<div\b[^>]*id="install-method-homebrew-panel"[\s\S]*?<p class="rm-terminal__note">([\s\S]*?)<\/p>/u)?.[1] ?? "";
  const homebrewNote = homebrewPanel.replace(/<[^>]*>/gu, "");
  assert.match(homebrewNote, /installs the relmio command and Node\.js/u);
  assert.match(homebrewNote, /does not open the wizard/u);
  assert.match(homebrewNote, /run relmio next/u);
  assert.match(
    html,
    /irm https:\/\/relmio\.jpfusin\.tech\/install\.ps1 \| iex/,
  );
  assert.match(
    html,
    /for \/f &quot;delims=&quot; %F/,
  );
  assert.match(html, /relmio-install-%RANDOM%-%RANDOM%-%RANDOM%\.cmd/);
  assert.match(html, /--remove-on-error/);
  assert.match(html, /RELMIO_SELF_DELETE=%~F/);
  assert.doesNotMatch(html, /-o install\.cmd/);
  assert.match(html, /npx --yes --ignore-scripts --maxsockets=1 relmio@latest/);
  assert.match(html, /role="tablist"[^>]*aria-label="Installation method"/);
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>[^<]*macOS \/ Linux/);
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>[^<]*Homebrew/);
  assert.doesNotMatch(html, /role="tab"[^>]*>[^<]*WinGet/);
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>[^<]*PowerShell/);
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>[^<]*CMD/);
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>[^<]*NPX/);
  assert.match(html, /macOS, Linux, WSL, or Git Bash/);
  assert.match(html, /foreground one-shot wizard/);
  assert.match(
    html,
    /Runs a foreground one-shot wizard; no Git Bash or preinstalled Node\.js required/,
  );
  assert.match(html, /For Command Prompt, not PowerShell/);
  assert.match(html, /non-admin bootstrap verifies a temporary runtime/);
  assert.match(html, /already has Node\.js 24 \(24\.24\.0 or newer\) or Node\.js 26 \(26\.15\.1 or newer\)/);
  assert.match(html, /WinGet remains hidden until Microsoft accepts[^<]*catalog pull request/);
  assert.match(html, /Copy macOS \/ Linux installation command/);
  assert.match(html, /title="Copy macOS \/ Linux installation command"/);
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /<span role="status"[^>]*>Copy<\/span>/);
  assert.match(html, /Choose an installation method/);
  assert.match(html, /Run Relmio on your own computer/);
  assert.match(html, /foreground[^<]*one-shot wizard/);
  assert.match(html, /relmio start/);
  assert.match(html, /relmio status/);
  assert.match(html, /relmio open/);
  assert.match(html, /relmio stop/);
  assert.match(html, /never stops[^<]*n8n or a managed companion/);
  assert.match(installScript, /^#!\/bin\/sh/m);
  assert.match(installScript, /--ignore-scripts --maxsockets=1 relmio@latest/);
  assert.match(commandPromptInstallScript, /--ignore-scripts --maxsockets=1 relmio@latest/u);
  assert.match(powerShellInstallScript, /--ignore-scripts/);
  assert.match(html, /<h2[^>]*>What you need<\/h2>/u);
  const afterRun = html.match(/<section[^>]*aria-labelledby="after-run-title"[\s\S]*?<\/section>/u)?.[0] ?? "";
  assert.match(afterRun, />After you run the command</u);
  assert.deepEqual(
    [...afterRun.matchAll(/<li>[\s\S]*?<\/div><strong>([^<]+)<\/strong>/gu)].map(([, title]) => title),
    ["Relmio starts in your terminal", "Your browser opens the wizard", "Choose your setup"],
  );
  assert.equal((afterRun.match(/aria-hidden="true"/gu) ?? []).length, 3, "the drawn frames are hidden from screen readers");
  assert.doesNotMatch(afterRun, /<img\b/u, "frames are drawn, not screenshots");
});

test("renders the generated repository changelog as a hosted release-notes page", async () => {
  const response = await requestApp("/changelog");
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /<title>Changelog \| Relmio<\/title>/u);
  assert.match(html, /Release notes/u);
  assert.match(html, /What changed, in plain language\./u);
  assert.match(html, /href="#changelog-content"[^>]*>Skip to release notes<\/a>/u);
  assert.match(html, /0\.10\.0/u);
  assert.match(html, /0\.9\.1/u);
  assert.match(html, /href="\/docs"[^>]*>Docs<\/a>/u);
  // Every release keeps its heading and anchor. The newest three stay open;
  // older notes fold into a closed disclosure under their heading.
  const article = html.match(/<article[\s\S]*?<\/article>/u)?.[0] ?? "";
  const releases = changelogReleases(changelogContent).flatMap((group) => group.releases);
  for (const release of releases) {
    assert.match(article, new RegExp(`<h2 id="${release.id}"`, "u"), release.version);
  }
  const folded = [...article.matchAll(/<h2 id="([^"]+)"[^>]*>(?:(?!<\/h2>)[\s\S])*<\/h2>\s*<details class="rm-disclosure rm-disclosure--plain">/gu)]
    .map(([, id]) => id);
  assert.deepEqual(folded, releases.slice(3).map((release) => release.id));
  assert.doesNotMatch(article, /<details\b[^>]*\bopen\b/u);
});

test("guides inline their shared figures with the Markdown alt text, outside paragraphs", async () => {
  for (const [slug, figure] of [["getting-started", "connect"], ["vps-and-n8n", "computer-server"], ["n8n-configuration", "docker-network"]]) {
    const html = await (await requestApp(`/docs/${slug}`)).text();
    const alt = documentationBySlug.get(slug).content.match(new RegExp(`!\\[([^\\]]+)\\]\\(/figures/${figure}\\.svg\\)`, "u"))?.[1];
    assert.ok(alt, `${slug} shows ${figure}`);
    const art = html.match(/<figure class="rm-figure"><div class="rm-figure__art" role="img" aria-label="([^"]+)">([\s\S]*?)<\/div><\/figure>/u);
    assert.equal(art?.[1], renderToStaticMarkup(alt), slug);
    assert.match(art[2], /<svg[^>]*class="rm-fig rm-fig--wide"[^>]*aria-hidden="true"/u);
    assert.match(art[2], /<svg[^>]*class="rm-fig rm-fig--narrow"[^>]*aria-hidden="true"/u);
    assert.doesNotMatch(html, /<p>\s*<figure/u, slug);
  }
});

test("returns current repository stars and npm version for the GitHub control", async (t) => {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = String(input);
    if (url.includes("api.github.com/repos/Demonbane18/relmio")) {
      return Response.json({ stargazers_count: 42 });
    }
    if (url.includes("registry.npmjs.org/relmio/latest")) {
      return Response.json({ version: "0.2.1" });
    }
    return new Response("Not found", { status: 404 });
  });

  const response = await requestApp("/api/project-meta");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    stars: 42,
    version: "0.2.1",
  });
  assert.equal(response.headers.get("cache-control"), "public, s-maxage=60, stale-while-revalidate=60");
});

test("malformed metadata keeps the public installer on a stable release", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("{", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );

  const response = await requestApp("/api/project-meta");
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.equal(metadata.stars, null);
  assert.match(metadata.version, /^\d+\.\d+\.\d+$/u);
});

test("the retired chat API answers 410 for every method without forwarding or logging", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("The chat API must not call any upstream.");
  });
  const logs = ["log", "info", "warn", "error"].map((level) => t.mock.method(console, level, () => {}));

  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const response = await requestApp("/api/chat", {
      method,
      headers: {
        authorization: "Bearer test-token",
        "chatgpt-account-id": "test-account",
        "content-type": "application/json",
      },
      body: method === "GET" ? undefined : JSON.stringify({ prompt: "hello" }),
    });
    assert.equal(response.status, 410, method);
    assert.equal(response.headers.get("cache-control"), "no-store", method);
    assert.deepEqual(await response.json(), { error: "Hosted chat is turned off." }, method);
  }

  assert.equal(upstream.mock.callCount(), 0);
  for (const log of logs) assert.equal(log.mock.callCount(), 0);
});
