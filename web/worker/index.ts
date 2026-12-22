/** Cloudflare Worker entry point for the Relmio site. Both site images are
    unoptimized, so the Worker has no image-transformation route or binding. */
import handler from "vinext/server/app-router-entry";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.protocol === "http:" && url.hostname === "relmio.jpfusin.tech") {
      url.protocol = "https:";
      return Response.redirect(url, 308);
    }

    if (env?.ASSETS && (request.method === "GET" || request.method === "HEAD")) {
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404) return asset;
    }
    return handler.fetch(request, env, ctx);
  },
} satisfies typeof handler;
