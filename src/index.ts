import type { Env } from "./types.js";
import { analyze } from "./analyze.js";
import { SECURITY_HEADERS, withSecurityHeaders } from "./security.js";

// Static files live in ./public behind the [assets] binding.
// wrangler.toml sets run_worker_first so this Worker also wraps static
// responses with security headers (CSP etc.); public/_headers carries
// the same headers as a fallback if assets are ever served directly.
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const requestId = crypto.randomUUID().slice(0, 8);
    if (url.pathname === "/api/analyze" && request.method === "POST") {
      return analyze(request, env, requestId);
    }
    if (url.pathname.startsWith("/api/")) {
      return new Response(JSON.stringify({ error: "Not Found", requestId }), {
        status: 404,
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Cache-Control": "no-store",
          ...SECURITY_HEADERS,
        },
      });
    }
    if (env.ASSETS) {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    }
    return new Response(JSON.stringify({ error: "Not Found", requestId }), {
      status: 404,
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        ...SECURITY_HEADERS,
      },
    });
  },
};
