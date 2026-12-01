import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { appConfig } from './config';
import type { RateLimiter } from './rate-limiter';
import { getToolCatalog, registerTools } from './tools';
import { personalizePage, renderLlmsTxt } from './site-pages';

export { RateLimiter } from './rate-limiter';

type Env = {
  GITHUB_USER: string;
  GITHUB_TOKEN?: string;
  RESEND_API_KEY?: string;
  CACHE_KV: KVNamespace;
  RATE_LIMITER: DurableObjectNamespace<RateLimiter>;
  ASSETS: Fetcher;
};

const app = new Hono<{ Bindings: Env }>();

// CORS: allow the configured site origins and any localhost port for local dev
app.use('*',
  cors({
    origin: (origin) => {
      if (!origin) return null;
      if (appConfig.cors.origins.includes(origin)) return origin;
      if (appConfig.cors.localhostOriginPattern.test(origin)) return origin;
      return null;
    },
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Accept']
  })
);

app.get('/tools', (c) =>
  c.json({
    generated_at: new Date().toISOString(),
    tools: getToolCatalog()
  })
);

app.get('/mcp', (c) => {
  if (c.req.header('Accept')?.includes('text/event-stream')) {
    return c.body(null, 405, { Allow: 'POST' });
  }
  return c.json({ name: 'folio-mcp', version: '0.0.0', protocol: 'mcp' });
});

app.all('/mcp', async (c) => {
  const server = new McpServer({ name: 'folio-mcp', version: '0.0.0' });

  registerTools(server, {
    githubUser: c.env.GITHUB_USER,
    githubToken: c.env.GITHUB_TOKEN,
    cacheKv: c.env.CACHE_KV,
    rateLimiter: c.env.RATE_LIMITER,
    resendApiKey: c.env.RESEND_API_KEY,
    request: c.req.raw
  });

  const transport = new WebStandardStreamableHTTPServerTransport();
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});

app.get('/llms.txt', (c) =>
  c.text(renderLlmsTxt(new URL(c.req.url).origin), 200, { 'Content-Type': 'text/markdown; charset=utf-8' })
);

app.get('*', async (c) => {
  const assets = c.env?.ASSETS;

  if (assets && typeof assets.fetch === 'function') {
    return personalizePage(await assets.fetch(c.req.raw));
  }

  return new Response(
    `<!doctype html>
<html>
  <head>
    <title>folio-mcp</title>
  </head>
  <body>
    folio-mcp
    <a href="/tools">/tools</a>
    <a href="/mcp">/mcp</a>
  </body>
</html>`,
    {
      status: 200,
      headers: {
        'Content-Type': 'text/html',
      },
    }
  );
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
