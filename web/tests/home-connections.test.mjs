import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";
import * as react from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { documentationBySlug } from "../app/docs/generated-content.ts";

async function loadRelay(name, imports = {}, browser = {}) {
  const source = await readFile(new URL(`../app/components/relay/${name}.tsx`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports = {};
  runInNewContext(compiled, {
    ...browser,
    exports,
    require(name) {
      if (Object.hasOwn(imports, name)) return imports[name];
      if (name === "react/jsx-runtime") return { Fragment, jsx, jsxs };
      if (name === "next/link") return { __esModule: true, default: "a" };
      if (name.endsWith(".module.css")) return { __esModule: true, default: {} };
      if (name === "../ui/classNames") return { classNames: (...names) => names.filter(Boolean).join(" ") };
      if (name === "../ui/Icon") return { Icon: "span" };
      if (name === "../WhatYouNeed") return { WhatYouNeed: () => jsx("section", { "data-what-you-need": "" }) };
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  return exports;
}

async function renderHowItWorks() {
  const { HowItWorks } = await loadRelay("HowItWorks", {
    "./Trip": await loadRelay("Trip", { react }),
    "./World": await loadRelay("World"),
  });
  return renderToStaticMarkup(HowItWorks({}));
}

test("How it works lists every route once, for n8n and for developers, with guide links that resolve", async () => {
  const html = await renderHowItWorks();
  const sections = JSON.parse(await readFile(new URL("../app/docs/generated-sections.json", import.meta.url), "utf8"));
  const groups = [...html.matchAll(/<section[^>]*aria-labelledby="(routes-[a-z0-9]+)"[^>]*>([\s\S]*?)<\/section>/gu)];
  assert.deepEqual(groups.map(([, id]) => id), ["routes-n8n", "routes-developers"]);
  const titles = groups.map(([, , body]) =>
    [...body.matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>/gu)].map(([, title]) => title.replace(/<[^>]*>/gu, "").trim()),
  );
  assert.deepEqual(titles, [
    ["n8n with ChatGPT sign-in", "SuperGrok for n8n Experimental", "Claude for n8n Experimental", "Local model for n8n", "n8n Code Sandbox"],
    ["SuperGrok OAuth Experimental", "Codex Chat Adapter Experimental", "Codex App Server Experimental"],
  ]);

  const links = groups.flatMap(([, , body]) => [...body.matchAll(/<a[^>]*href="([^"]+)"/gu)].map(([, href]) => href));
  assert.equal(links.length, 8, "one guide link per route");
  for (const href of links) {
    const [slug, fragment] = href.slice("/docs/".length).split("#");
    assert.ok(href.startsWith("/docs/") && documentationBySlug.has(slug), `${href} resolves to a guide`);
    if (fragment) assert.ok(sections.some((s) => s.slug === slug && s.id === fragment), `${href} resolves to a section`);
  }

  // The Claude notice shows once, and the Claude route keeps its platform facts.
  assert.equal((html.match(/Not affiliated with or endorsed by Anthropic/gu) ?? []).length, 1);
  assert.match(html, /For your own\s+personal use only/u);
  const claude = html.match(/<li\b[^>]*>(?:(?!<\/li>)[\s\S])*?Claude for n8n[\s\S]*?<\/li>/u)?.[0] ?? "";
  for (const fact of [
    /official Claude Code in your own terminal/u,
    /VPS route and Hosting options are available from any wizard/u,
    /companion on this computer and the relmio claude commands require macOS or Linux/u,
    /VPS Claude page is untested on Windows/u,
  ]) {
    assert.match(claude, fact);
  }
  assert.match(claude, /href="\/docs\/claude-subscription"/u);
  assert.match(html, /<section data-what-you-need="">/u);
});

test("How it works tells a request's trip in three ordered steps of text beside a hidden picture", async () => {
  const html = await renderHowItWorks();
  const list = html.match(/<ol\b[^>]*>([\s\S]*?)<\/ol>/u)?.[1] ?? "";
  const steps = [...list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gu)].map(([, step]) => step.replace(/<[^>]*>/gu, " "));
  const facts = [
    [/Your n8n asks/u, /with a Relmio key/u, /existing n8n container, image and workflows stay as they are/u],
    [/Relmio checks the key/u, /keeps your sign-in/u, /publishes no host port/u, /only on the Docker network you choose/u],
    [/Your plan answers/u, /with your own sign-in/u, /reply back to n8n/u],
  ];
  assert.equal(steps.length, facts.length);
  facts.forEach((step, index) => step.forEach((fact) => assert.match(steps[index], fact)));

  const pictures = html.match(/<(?:svg|img)\b[^>]*>/gu) ?? [];
  assert.ok(pictures.length > 0, "a picture beside the steps");
  for (const picture of pictures) assert.match(picture, /aria-hidden="true"/u, "hidden from assistive technology");
});

test("the trip's picture waits for the first step, follows the reader both ways and stays on the last one", async () => {
  let stop;
  let notify;
  const places = ["n8n", "relmio", "plan"].map((step) => ({ dataset: { step } }));
  const list = { current: { querySelectorAll: () => places } };
  const { Trip } = await loadRelay("Trip", {
    react: {
      useEffect(effect) { if (!notify) effect(); },
      useRef: () => list,
      useState: () => [stop, (value) => { stop = value; }],
    },
  }, {
    IntersectionObserver: class {
      constructor(callback, { rootMargin }) {
        assert.equal(rootMargin, "-50% 0px", "a step counts only at the middle of the screen");
        notify = callback;
      }
      observe() {}
    },
  });
  // Reports which steps started or stopped touching the middle of the screen,
  // then returns the picture's place and the marked step.
  const scroll = (changes = {}) => {
    notify?.(Object.entries(changes).map(([step, isIntersecting]) => ({
      target: places.find((place) => place.dataset.step === step), isIntersecting,
    })));
    const html = renderToStaticMarkup(Trip({ picture: jsx("svg", {}) }));
    return [
      html.match(/ data-stop="([^"]+)"[^>]*>(?:<div[^>]*>)*<svg/u)?.[1],
      html.match(/<li\b[^>]*data-active[^>]*>[\s\S]*?<h3[^>]*>([^<]+)/u)?.[1],
    ];
  };

  assert.deepEqual(scroll(), [undefined, "Your n8n asks"], "the wide scene until a step is reached");
  assert.deepEqual(scroll({ n8n: false, relmio: false, plan: false }), [undefined, "Your n8n asks"], "still above the steps");
  assert.deepEqual(scroll({ n8n: true }), ["n8n", "Your n8n asks"]);
  scroll({ relmio: true });
  assert.deepEqual(scroll({ relmio: false }), ["n8n", "Your n8n asks"], "turning back on the border between two steps");
  assert.deepEqual(scroll({ relmio: true, n8n: false }), ["relmio", "Relmio checks the key"]);
  assert.deepEqual(scroll({ plan: true, relmio: false }), ["plan", "Your plan answers"]);
  assert.deepEqual(scroll({ plan: false }), ["plan", "Your plan answers"], "below the steps");
  assert.deepEqual(scroll({ relmio: true }), ["relmio", "Relmio checks the key"], "scrolling back up");
});

test("app modules and package manifests do not depend on Motion or Tailwind", async () => {
  const app = new URL("../app/", import.meta.url);
  const files = await readdir(app, { recursive: true });
  for (const file of files.filter((name) => /\.[cm]?[jt]sx?$/u.test(name))) {
    const source = await readFile(new URL(file, app), "utf8");
    assert.doesNotMatch(source, /(?:\bfrom\s*|\b(?:import|require)\s*(?:\(\s*)?)["'](?:motion|framer-motion)(?:\/|["'])/u, file);
  }
  for (const file of files.filter((name) => name.endsWith(".css"))) {
    const source = await readFile(new URL(file, app), "utf8");
    assert.doesNotMatch(source, /@(?:tailwind|apply|theme)\b|@import\s+["']tailwindcss(?:\/|["'])/u, file);
  }
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));
  const packages = [...Object.keys(manifest.dependencies), ...Object.keys(manifest.devDependencies), ...Object.keys(lock.packages)];
  assert.deepEqual(packages.filter((name) => /(?:^|\/)(?:motion(?:-dom|-utils)?|framer-motion|tailwindcss)(?:\/|$)/u.test(name)), []);
});
