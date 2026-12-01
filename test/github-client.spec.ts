import { describe, expect, it, vi } from 'vitest';
import { appConfig } from '../src/config';
import { createGitHubClient } from '../src/github-client';

const USER = appConfig.github.username;

const GRAPHQL_URL = 'https://api.github.com/graphql';

function graphqlResponse(body: unknown, init?: { status?: number }) {
  return new Response(JSON.stringify(body), { status: init?.status ?? 200 });
}

describe('getRecentWork', () => {
  it('uses a single GraphQL query for owned + org repos when a token is present', async () => {
    const fetchFn = vi.fn(async (input: string) => {
      const url = String(input);

      if (url === GRAPHQL_URL) {
        return graphqlResponse({
          data: {
            user: {
              repositories: {
                nodes: [
                  {
                    name: 'folio-mcp',
                    nameWithOwner: `${USER}/folio-mcp`,
                    description: 'A portfolio MCP server',
                    primaryLanguage: { name: 'TypeScript' },
                    repositoryTopics: { nodes: [{ topic: { name: 'mcp' } }] },
                    stargazerCount: 3,
                    pushedAt: '2026-07-01T00:00:00Z',
                    createdAt: '2025-01-01T00:00:00Z',
                    isFork: false
                  }
                ]
              },
              organizations: {
                nodes: [
                  {
                    login: 'some-org',
                    repositories: {
                      nodes: [
                        {
                          name: 'org-repo',
                          nameWithOwner: 'some-org/org-repo',
                          description: 'An org repo',
                          primaryLanguage: { name: 'Go' },
                          repositoryTopics: { nodes: [] },
                          stargazerCount: 1,
                          pushedAt: '2026-06-01T00:00:00Z',
                          createdAt: '2024-01-01T00:00:00Z',
                          isFork: false
                        }
                      ]
                    }
                  }
                ]
              }
            }
          }
        });
      }

      if (url.startsWith('https://api.github.com/users/')) {
        throw new Error('REST fallback should not be called when GraphQL succeeds');
      }

      if (url.startsWith('https://api.github.com/orgs/')) {
        throw new Error('per-org REST fan-out should not be called when GraphQL succeeds');
      }

      if (url.includes('/search/issues')) {
        return graphqlResponse({ items: [] });
      }

      // events endpoint
      return graphqlResponse([]);
    });

    const client = createGitHubClient({
      username: USER,
      githubToken: 'test-token',
      fetchFn: fetchFn as unknown as typeof fetch
    });

    const result = await client.getRecentWork();

    const graphqlCalls = fetchFn.mock.calls.filter(([input]) => String(input) === GRAPHQL_URL);
    expect(graphqlCalls).toHaveLength(1);

    const names = result.recentWork.map((repo) => repo.full_name);
    expect(names).toContain(`${USER}/folio-mcp`);
    expect(names).toContain('some-org/org-repo');

    const orgRepo = result.recentWork.find((repo) => repo.full_name === 'some-org/org-repo');
    expect(orgRepo?.topics).toEqual([]);
    const ownedRepo = result.recentWork.find((repo) => repo.full_name === `${USER}/folio-mcp`);
    expect(ownedRepo?.topics).toEqual(['mcp']);
  });

  it('returns pull requests with the issues they close from the same GraphQL query', async () => {
    const fetchFn = vi.fn(async (input: string) => {
      const url = String(input);
      if (url === GRAPHQL_URL) {
        return graphqlResponse({
          data: {
            pullRequests: {
              nodes: [
                {
                  title: 'refactor(cli/docs): use tracing for docs opening status messages',
                  url: 'https://github.com/rust-lang/rustup/pull/5005',
                  state: 'MERGED',
                  merged: true,
                  createdAt: '2026-07-02T00:00:00Z',
                  closedAt: '2026-07-03T00:00:00Z',
                  body: 'Closes #4994\nSwitched to tracing::info!',
                  repository: { nameWithOwner: 'rust-lang/rustup' },
                  closingIssuesReferences: {
                    nodes: [
                      {
                        number: 4994,
                        title: '`rustup doc` should use `info!()` and friends for console output',
                        url: 'https://github.com/rust-lang/rustup/issues/4994',
                        state: 'CLOSED',
                        createdAt: '2026-07-01T00:00:00Z',
                        closedAt: '2026-07-03T00:00:00Z',
                        body: 'In #4986 the output is not logged. We should systematically use the logging system here.',
                        author: { login: 'rami3l' },
                        comments: {
                          totalCount: 1,
                          nodes: [{ author: { login: USER.toLowerCase() }, authorAssociation: 'CONTRIBUTOR', createdAt: '2026-07-01T12:00:00Z', body: "I'll take a shot at it." }]
                        },
                        repository: { nameWithOwner: 'rust-lang/rustup' }
                      }
                    ]
                  }
                },
                {
                  title: 'Add `rustup doc --serve`',
                  url: 'https://github.com/rust-lang/rustup/pull/4986',
                  state: 'MERGED',
                  merged: true,
                  createdAt: '2026-07-29T00:00:00Z',
                  closedAt: '2026-07-31T00:00:00Z',
                  body: 'Fixes #4975',
                  repository: { nameWithOwner: 'rust-lang/rustup' },
                  closingIssuesReferences: {
                    nodes: [
                      {
                        number: 4975,
                        title: 'Improve doc UX',
                        url: 'https://github.com/rust-lang/rustup/issues/4975',
                        state: 'CLOSED',
                        createdAt: '2026-07-26T00:00:00Z',
                        closedAt: '2026-07-31T00:00:00Z',
                        body: 'Snap browsers cannot open file:// URLs.',
                        author: { login: USER },
                        comments: { totalCount: 0, nodes: [] },
                        repository: { nameWithOwner: 'rust-lang/rustup' }
                      }
                    ]
                  }
                },
                {}
              ]
            },
            user: { repositories: { nodes: [] }, organizations: { nodes: [] } }
          }
        });
      }
      if (url.includes('/search/issues')) throw new Error('REST PR search should be skipped when GraphQL returns PRs');
      return graphqlResponse([]);
    });

    const client = createGitHubClient({
      username: USER,
      githubToken: 'test-token',
      fetchFn: fetchFn as unknown as typeof fetch
    });

    const { pullRequests, reading_guide } = await client.getRecentWork();

    expect(reading_guide).toContain('third-party text');
    expect(pullRequests).toHaveLength(2);
    expect(pullRequests[0].state).toBe('merged');
    expect(pullRequests[0].days_from_issue_to_merge).toBe(2);
    expect(pullRequests[0].linked_issues).toEqual([
      expect.objectContaining({
        number: 4994,
        repo: 'rust-lang/rustup',
        state: 'closed',
        author: 'rami3l',
        comment_count: 1,
        origin: 'volunteered',
        arose_from_pr: 'https://github.com/rust-lang/rustup/pull/4986',
        summary: 'In #4986 the output is not logged. We should systematically use the logging system here.',
        comments: [expect.objectContaining({ by_candidate: true, author_association: 'CONTRIBUTOR', body: "I'll take a shot at it." })]
      })
    ]);
    expect(pullRequests[1].linked_issues[0]).toMatchObject({ origin: 'self_raised' });
    expect(pullRequests[1].linked_issues[0].arose_from_pr).toBeUndefined();
  });

  it('counts a candidate comment as volunteering only when it came before the PR', async () => {
    const pr = (commentAt: string) => ({
      title: 'Fix', url: 'https://github.com/o/r/pull/2', state: 'MERGED', merged: true, createdAt: '2026-07-02T00:00:00Z', closedAt: '2026-07-03T00:00:00Z',
      body: '', repository: { nameWithOwner: 'o/r' },
      closingIssuesReferences: { nodes: [{
        number: 1, title: 'Bug', url: 'https://github.com/o/r/issues/1', state: 'CLOSED', createdAt: '2026-06-30T00:00:00Z', closedAt: null, body: 'x',
        author: { login: 'someone' }, repository: { nameWithOwner: 'o/r' },
        comments: { totalCount: 1, nodes: [{ author: { login: USER }, authorAssociation: 'NONE', createdAt: commentAt, body: 'Fixed in #2' }] }
      }] }
    });
    const origin = async (commentAt: string) => {
      const fetchFn = async (input: string) => graphqlResponse(String(input) === GRAPHQL_URL
        ? { data: { pullRequests: { nodes: [pr(commentAt)] }, user: { repositories: { nodes: [] }, organizations: { nodes: [] } } } }
        : []);
      const result = await createGitHubClient({ username: USER, githubToken: 't', fetchFn: fetchFn as unknown as typeof fetch }).getRecentWork();
      return result.pullRequests[0].linked_issues[0].origin;
    };

    expect(await origin('2026-07-01T00:00:00Z')).toBe('volunteered');
    expect(await origin('2026-07-03T00:00:00Z')).toBe('fixed');
  });

  it('shows an issue closed by several PRs once and points the later PRs at it', async () => {
    const issue = {
      number: 9, title: 'Bug', url: 'https://github.com/o/r/issues/9', state: 'CLOSED', createdAt: '2026-06-30T00:00:00Z', closedAt: null,
      body: 'long report', author: { login: 'someone' }, repository: { nameWithOwner: 'o/r' },
      comments: { totalCount: 1, nodes: [{ author: { login: 'someone' }, authorAssociation: 'NONE', createdAt: '2026-06-30T01:00:00Z', body: 'details' }] }
    };
    const pr = (n: number) => ({
      title: `Attempt ${n}`, url: `https://github.com/o/r/pull/${n}`, state: 'CLOSED', merged: false, createdAt: '2026-07-02T00:00:00Z', closedAt: null,
      body: '', repository: { nameWithOwner: 'o/r' }, closingIssuesReferences: { nodes: [issue] }
    });
    const fetchFn = async (input: string) => graphqlResponse(String(input) === GRAPHQL_URL
      ? { data: { pullRequests: { nodes: [pr(11), pr(10)] }, user: { repositories: { nodes: [] }, organizations: { nodes: [] } } } }
      : []);

    const { pullRequests } = await createGitHubClient({ username: USER, githubToken: 't', fetchFn: fetchFn as unknown as typeof fetch }).getRecentWork();

    expect(pullRequests[0].linked_issues[0]).toMatchObject({ summary: 'long report', comments: [expect.objectContaining({ body: 'details' })] });
    expect(pullRequests[1].linked_issues[0]).toMatchObject({ number: 9, summary: null, comments: [], same_issue_as: 'https://github.com/o/r/pull/11' });
  });

  it('falls back to REST fan-out when no token is present (GraphQL requires auth)', async () => {
    const fetchFn = vi.fn(async (input: string) => {
      const url = String(input);

      if (url === GRAPHQL_URL) {
        throw new Error('GraphQL should not be called without a token');
      }

      if (url.includes(`/users/${USER}/repos`)) {
        return graphqlResponse([
          {
            name: 'folio-mcp',
            full_name: `${USER}/folio-mcp`,
            description: 'A portfolio MCP server',
            language: 'TypeScript',
            topics: ['mcp'],
            stargazers_count: 3,
            pushed_at: '2026-07-01T00:00:00Z',
            created_at: '2025-01-01T00:00:00Z',
            fork: false
          }
        ]);
      }

      if (url.includes(`/users/${USER}/orgs`)) {
        return graphqlResponse([]);
      }

      if (url.includes('/search/issues')) {
        return graphqlResponse({ items: [] });
      }

      return graphqlResponse([]);
    });

    const client = createGitHubClient({
      username: USER,
      fetchFn: fetchFn as unknown as typeof fetch
    });

    const result = await client.getRecentWork();

    const graphqlCalls = fetchFn.mock.calls.filter(([input]) => String(input) === GRAPHQL_URL);
    expect(graphqlCalls).toHaveLength(0);
    expect(result.recentWork.map((repo) => repo.full_name)).toContain(`${USER}/folio-mcp`);
  });

  it('falls back to REST fan-out when the GraphQL query errors, even with a token', async () => {
    const fetchFn = vi.fn(async (input: string) => {
      const url = String(input);

      if (url === GRAPHQL_URL) {
        return graphqlResponse({ errors: [{ message: 'something went wrong' }] });
      }

      if (url.includes(`/users/${USER}/repos`)) {
        return graphqlResponse([
          {
            name: 'fallback-repo',
            full_name: `${USER}/fallback-repo`,
            description: 'Fetched via REST fallback',
            language: 'TypeScript',
            topics: [],
            stargazers_count: 0,
            pushed_at: '2026-07-01T00:00:00Z',
            created_at: '2025-01-01T00:00:00Z',
            fork: false
          }
        ]);
      }

      if (url.includes(`/users/${USER}/orgs`)) {
        return graphqlResponse([]);
      }

      if (url.includes('/search/issues')) {
        return graphqlResponse({ items: [] });
      }

      return graphqlResponse([]);
    });

    const client = createGitHubClient({
      username: USER,
      githubToken: 'test-token',
      fetchFn: fetchFn as unknown as typeof fetch
    });

    const result = await client.getRecentWork();

    expect(result.recentWork.map((repo) => repo.full_name)).toContain(`${USER}/fallback-repo`);
  });

  it('does not leak private org repos: GraphQL query filters organization repositories to PUBLIC', async () => {
    const fetchFn = vi.fn(async (input: string) => {
      const url = String(input);
      if (url === GRAPHQL_URL) {
        return graphqlResponse({ data: { user: { repositories: { nodes: [] }, organizations: { nodes: [] } } } });
      }
      if (url.includes('/search/issues')) {
        return graphqlResponse({ items: [] });
      }
      return graphqlResponse([]);
    });

    const client = createGitHubClient({
      username: USER,
      githubToken: 'test-token',
      fetchFn: fetchFn as unknown as typeof fetch
    });

    await client.getRecentWork();

    const graphqlCall = (fetchFn.mock.calls as unknown[][]).find(([input]) => String(input) === GRAPHQL_URL);
    expect(graphqlCall).toBeDefined();
    const init = graphqlCall?.[1] as RequestInit | undefined;
    const body = JSON.parse(String(init?.body));
    expect(body.query).toContain('privacy: PUBLIC');
  });

  it('fetches events in parallel with GraphQL, so a cold call costs one round trip, not two', async () => {
    const fetchFn = async (input: string) => {
      await new Promise((r) => setTimeout(r, 100));
      return graphqlResponse(String(input) === GRAPHQL_URL
        ? { data: { pullRequests: { nodes: [] }, user: { repositories: { nodes: [] }, organizations: { nodes: [] } } } }
        : []);
    };
    const started = Date.now();
    await createGitHubClient({ username: USER, githubToken: 't', fetchFn: fetchFn as unknown as typeof fetch }).getRecentWork();
    expect(Date.now() - started).toBeLessThan(180);
  });
});


describe('getRepoDetail file tree', () => {
  const top = {
    tree: [
      { path: 'README.md', type: 'blob', sha: 'r1' },
      { path: 'src', type: 'tree', sha: 'src-sha' },
      { path: 'test', type: 'tree', sha: 'test-sha' }
    ]
  };
  const subtrees: Record<string, unknown> = {
    'src-sha': { tree: [{ path: 'index.ts', type: 'blob', sha: 'i1' }, { path: 'lib', type: 'tree', sha: 'l1' }] },
    'test-sha': { tree: [{ path: 'a.spec.ts', type: 'blob', sha: 't1' }] }
  };

  function treeFetch() {
    return vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith(`/repos/${USER}/demo`)) return graphqlResponse({ name: 'demo', full_name: `${USER}/demo` });
      if (url.endsWith('/languages')) return graphqlResponse({ TypeScript: 100 });
      if (url.endsWith('/readme')) return new Response('# demo', { status: 200 });
      if (url.includes('recursive')) throw new Error('the tree must never be fetched recursively');
      if (url.endsWith('/git/trees/HEAD')) return graphqlResponse(top);
      const sha = url.split('/git/trees/')[1];
      if (sha && subtrees[sha]) return graphqlResponse(subtrees[sha]);
      throw new Error(`unexpected fetch ${url}`);
    });
  }

  it('returns only the top level for standard, with folders marked by a slash', async () => {
    const fetchFn = treeFetch();
    const detail = await createGitHubClient({ username: USER, fetchFn: fetchFn as unknown as typeof fetch })
      .getRepoDetail({ repo: 'demo', owner: USER, detailLevel: 'standard' });
    expect(detail.tree).toEqual(['README.md', 'src/', 'test/']);
    expect(fetchFn.mock.calls.some(([u]) => String(u).includes('src-sha'))).toBe(false);
  });

  it('opens one more level of folders for deep, without a recursive fetch', async () => {
    const fetchFn = treeFetch();
    const detail = await createGitHubClient({ username: USER, fetchFn: fetchFn as unknown as typeof fetch })
      .getRepoDetail({ repo: 'demo', owner: USER, detailLevel: 'deep' });
    expect(detail.tree).toEqual(['README.md', 'src/', 'src/index.ts', 'src/lib/', 'test/', 'test/a.spec.ts']);
  });

  it('still honours max_tree_entries', async () => {
    const detail = await createGitHubClient({ username: USER, fetchFn: treeFetch() as unknown as typeof fetch })
      .getRepoDetail({ repo: 'demo', owner: USER, detailLevel: 'deep', maxTreeEntries: 2 });
    expect(detail.tree).toEqual(['README.md', 'src/']);
  });
});
