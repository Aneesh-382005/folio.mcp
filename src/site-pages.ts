import { appConfig } from './config';

// frontend/ holds no personal details. The Worker fills them in from config.ts on the way out,
// and builds /llms.txt from config.ts plus the address it was called on, so a fork or a new domain needs no edits here.

export function renderLlmsTxt(origin: string): string {
  const { name } = appConfig.profile;
  const { portfolioUrl, sourceUrl } = appConfig.site;

  return `# folio.mcp

> Remote MCP server exposing ${name}'s live GitHub activity, portfolio data, and a contact tool for LLMs to call directly. This is the machine-facing entry point; ${origin}/ is the human-facing tool-discovery UI for the same server.

This is not a static profile. It's callable. Connect an MCP client to the endpoint below and call tools directly instead of scraping this page.

## MCP endpoint
- POST ${origin}/mcp: JSON-RPC 2.0 / Streamable HTTP MCP transport. Send \`tools/list\` first to confirm the live tool set (see the parity note below).

## Tools
- get_profile: minimal portfolio/contact links (GitHub, portfolio, resume, LinkedIn)
- get_recent_work: public GitHub activity from the last 12 months, ranked by push recency, repos, merged/open pull requests, external contributions
- get_repo_detail: metadata, languages, file tree, and README for one repository, at summary/standard/deep detail levels
- send_message: sends a short message to ${name} via email, rate-limited by IP

## Human-facing
- [Tool discovery UI](${origin}/): same server, human-readable
- [Portfolio](${portfolioUrl}): full site and project list
- [Source](${sourceUrl}): this server's code

## Optional
- GET ${origin}/tools: JSON tool catalog, same data as the list above in machine-readable form
`;
}

// Elements in frontend/index.html marked with data-site="..." get their personal details here.
export function personalizePage(response: Response): Response {
  const contentType = response.headers.get('Content-Type') ?? '';
  if (!contentType.includes('text/html')) return response;

  const { name } = appConfig.profile;
  const { portfolioUrl, portfolioLabel, sourceUrl } = appConfig.site;

  return new HTMLRewriter()
    .on('meta[name="description"]', {
      element(el) {
        el.setAttribute('content', `folio-mcp is a Cloudflare Worker MCP server that gives LLMs context on ${name}'s profile, recent GitHub work, and repo details.`);
      }
    })
    .on('[data-site="source"]', {
      element(el) {
        el.setAttribute('href', sourceUrl);
      }
    })
    .on('[data-site="portfolio"]', {
      element(el) {
        el.setAttribute('href', portfolioUrl);
        el.setInnerContent(portfolioLabel);
      }
    })
    .transform(response);
}
