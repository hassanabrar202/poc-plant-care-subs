import { createApp } from './app';
import { D1Repo } from './repo';

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  WEBHOOK_SECRET: string;
}

const api = createApp((env: Env) => ({ repo: new D1Repo(env.DB), webhookSecret: env.WEBHOOK_SECRET, now: () => Date.now() }));

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
    }
    if (url.pathname.startsWith('/api/')) {
      const res = await api.fetch(request, env, ctx);
      const out = new Response(res.body, res);
      out.headers.set('x-robots-tag', 'noindex, nofollow');
      out.headers.set('cache-control', 'no-store');
      return out;
    }
    // Everything else is the Expo web build.
    const asset = await env.ASSETS.fetch(request);
    const out = new Response(asset.body, asset);
    out.headers.set('x-robots-tag', 'noindex, nofollow');
    return out;
  },
} satisfies ExportedHandler<Env>;
