/** Cloudflare Worker entry point for the Relmio site. Both site images are
    unoptimized, so the Worker has no image-transformation route or binding. */
import handler from "vinext/server/app-router-entry";

export default handler;
