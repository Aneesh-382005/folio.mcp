import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../src/index';
import { appConfig } from '../src/config';

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

describe('folio-mcp worker', () => {
	it('serves the frontend at the site root with personal details filled in from config', async () => {
		const request = new IncomingRequest('http://example.com');
		const response = await worker.fetch(request, env, {} as unknown as ExecutionContext);
		const body = await response.text();

		expect(response.status).toBe(200);
		expect(body).toContain('<!doctype html>');
		expect(body).toContain('folio-mcp');
		expect(body).toContain(`context on ${appConfig.profile.name}'s profile`);
		expect(body).toContain(`href="${appConfig.site.sourceUrl}"`);
		expect(body).toContain(`href="${appConfig.site.portfolioUrl}"`);
		expect(body).not.toContain('href="#"');
	});

	it('builds llms.txt from config and the requested origin', async () => {
		const response = await worker.fetch(new Request('https://fork.example/llms.txt'), env, {} as unknown as ExecutionContext);
		const body = await response.text();

		expect(response.status).toBe(200);
		expect(response.headers.get('Content-Type')).toContain('text/markdown');
		expect(body).toContain('POST https://fork.example/mcp');
		expect(body).toContain(`${appConfig.profile.name}'s live GitHub activity`);
		expect(body).toContain(appConfig.site.sourceUrl);
	});

	it('serves the frontend shell on arbitrary non-api paths', async () => {
		const response = await worker.fetch(new Request('https://example.com/docs'), env, {} as unknown as ExecutionContext);
		const body = await response.text();

		expect(response.status).toBe(200);
		expect(body).toContain('<!doctype html>');
		expect(body).toContain('folio-mcp');
	});

	it('allows CORS only for configured site origins and localhost', async () => {
		const preflight = (origin: string) =>
			worker.fetch(
				new Request('https://example.com/mcp', {
					method: 'OPTIONS',
					headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' }
				}),
				env,
				{} as unknown as ExecutionContext
			);

		for (const origin of appConfig.cors.origins) {
			expect((await preflight(origin)).headers.get('Access-Control-Allow-Origin')).toBe(origin);
		}
		expect((await preflight('http://localhost:4321')).headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:4321');
		expect((await preflight('http://127.0.0.1:4321')).headers.get('Access-Control-Allow-Origin')).toBe('http://127.0.0.1:4321');
		expect((await preflight('http://127.0.0.1.evil.example:4321')).headers.get('Access-Control-Allow-Origin')).toBeNull();
		expect((await preflight('https://evil.example')).headers.get('Access-Control-Allow-Origin')).toBeNull();
	});

	it('returns identical data in content and structuredContent over /mcp', async () => {
		const response = await worker.fetch(
			new Request('https://example.com/mcp', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
				body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_profile', arguments: {} } })
			}),
			env,
			{} as unknown as ExecutionContext
		);
		const raw = await response.text();
		const payload = JSON.parse(raw.includes('data:') ? raw.split('\n').find((l) => l.startsWith('data:'))!.slice(5) : raw);
		const result = payload.result;

		expect(result.structuredContent).toBeTruthy();
		expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
	});
});