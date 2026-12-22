import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";

// Exercise the built asset router as well as the Worker, without contacting the site.
process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false";
const server = createTestHarness({
  workers: [{ configPath: new URL("../dist/server/wrangler.json", import.meta.url) }],
});
before(() => server.listen());
after(() => server.close());

const host = "relmio.jpfusin.tech";
const installers = ["/install.sh", "/install.ps1", "/install.cmd"];

// Wrangler's dev proxy rewrites both the incoming scheme and Location.
function request(url) {
  return server.getWorker().fetch(url, { redirect: "manual" });
}

function assertTransportHeaders(response, path) {
  assert.equal(response.headers.get("strict-transport-security"), "max-age=63072000; includeSubDomains", path);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff", path);
}

test("HTTP upgrades to HTTPS on the custom domain, preserving paths and queries", async () => {
  for (const path of ["/", "/docs/security", ...installers, "/favicon.ico"]) {
    const url = `http://${host}${path}?ref=a%2Fb&test=1`;
    // Also go through the outer router: asset-first routing would bypass the Worker.
    const routed = await server.fetch(url, { redirect: "manual" });
    assert.equal(routed.status, 308, path);
    const response = await request(url);
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get("location"), url.replace("http:", "https:"), path);
  }
  for (const path of ["/", ...installers]) {
    const local = await request(`http://localhost${path}`);
    assert.equal(local.status, 200, path);
    await local.body.cancel();
  }
});

test("home and nested pages share the security headers", async () => {
  for (const path of ["/", "/docs/security"]) {
    const response = await request(`https://${host}${path}`);
    assert.equal(response.status, 200, path);
    await response.body.cancel();
    assertTransportHeaders(response, path);
    assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin", path);
    assert.equal(response.headers.get("x-frame-options"), "DENY", path);
    assert.equal(response.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=(), browsing-topics=()", path);
  }
});

test("HTTPS installers keep their bytes and content types with nosniff and HSTS", async () => {
  for (const path of installers) {
    const response = await request(`https://${host}${path}`);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("content-type"), path === "/install.sh" ? "application/x-sh" : null, path);
    const source = await readFile(new URL(`../public${path}`, import.meta.url));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), source, path);
    assertTransportHeaders(response, path);
  }
});

// The build links page modules before the kit. Unlayered, the kit would win every tie.
test("the UI kit is in a cascade layer, so page styles win in any link order", async () => {
  const home = await (await request(`https://${host}/`)).text();
  const links = [...home.matchAll(/<link rel="stylesheet"[^>]* href="([^"]+)"/gu)];
  const sheets = await Promise.all(links.map(async ([, href]) => (await request(`https://${host}${href}`)).text()));
  const css = sheets.join("\n");
  const start = css.indexOf("@layer kit{");
  assert.notEqual(start, -1, "the home page loads the kit in its layer");
  let end = css.indexOf("{", start) + 1;
  for (let depth = 1; depth > 0; end += 1) {
    if (css[end] === "{") depth += 1;
    if (css[end] === "}") depth -= 1;
  }
  const kitButton = /(?:^|[{};])\.rm-button\{/u;
  assert.match(css.slice(start, end), kitButton);
  assert.doesNotMatch(css.slice(0, start) + css.slice(end), kitButton);
});

test("fonts and hashed build files are cached, and build files skip the Worker", async () => {
  const font = await request(`https://${host}/fonts/geist-latin.woff2`);
  assert.equal(font.status, 200);
  await font.body.cancel();
  assert.equal(font.headers.get("cache-control"), "public, max-age=2592000, stale-while-revalidate=31536000");

  const home = await (await request(`https://${host}/`)).text();
  const script = /\/assets\/[^"']+\.js/u.exec(home)?.[0];
  assert.ok(script, "the home page loads a build file");
  // Over HTTP the Worker would answer with a redirect, so a 200 proves the file came straight from the asset router.
  const direct = await server.fetch(`http://${host}${script}`, { redirect: "manual" });
  assert.equal(direct.status, 200);
  await direct.body.cancel();
  assert.equal(direct.headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("favicon.ico serves an ICO containing the site icon", async () => {
  const response = await request(`https://${host}/favicon.ico`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^image\/(?:x-icon|vnd\.microsoft\.icon)$/u);
  const ico = Buffer.from(await response.arrayBuffer());
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 1);
  const offset = ico.readUInt32LE(18);
  const icon = await readFile(new URL("../public/relmio-icon-96.png", import.meta.url));
  assert.deepEqual(ico.subarray(offset, offset + ico.readUInt32LE(14)), icon);
});
