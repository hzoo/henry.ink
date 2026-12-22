import { expect, test } from 'bun:test';
import { createArchiveHandler, createAssetProxyHandler } from '@/api/archive/routes';
import { createArchiveService } from '@/api/archive/processor';

function request(ip: string, url?: string) {
  return new Request(`http://localhost:3000/api/archive${url ? `?${new URLSearchParams({ url })}` : ''}`, {
    headers: { Origin: 'http://127.0.0.1:3003', 'X-Forwarded-For': ip },
  });
}

test('already-cancelled readers do not start or queue a capture', async () => {
  let calls = 0;
  const route = createArchiveHandler(async () => { calls++; throw new Error('Must not run'); });
  const controller = new AbortController();
  controller.abort();
  const req = new Request('http://localhost:3000/api/archive?url=https://example.com', { signal: controller.signal });
  expect((await route(req)).status).toBe(499);
  expect(calls).toBe(0);
});

test('strict capture budget does not throttle cached archive reads', async () => {
  let captures = 0;
  const service = createArchiveService(async url => {
    captures++;
    return {
      fullHTMLContent: '<!doctype html><p>Article</p><img src="/limit-asset.png">',
      cssSources: [],
      pageData: { baseUrl: url, metadata: { title: 'Article', url } },
    };
  });
  const route = createArchiveHandler(service);
  for (let i = 0; i < 6; i++) expect((await route(request('capture-budget', `https://example.com/${i}`))).status).toBe(200);
  const limited = await route(request('capture-budget', 'https://example.com/new'));
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('2');
  expect(limited.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After');
  expect(captures).toBe(6);
  for (let i = 0; i < 5; i++) {
    const cached = await route(request('capture-budget', 'https://example.com/0'));
    expect(cached.status).toBe(200);
    expect(cached.headers.get('Cache-Control')).toBe('private, max-age=120, stale-while-revalidate=300');
    expect(cached.headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
  }
  expect(captures).toBe(6);
});

test('one client cannot fill the capture queue for everyone', async () => {
  const gates: Array<() => void> = [];
  const service = createArchiveService(url => new Promise(resolve => gates.push(() => resolve({
    fullHTMLContent: '<!doctype html><p>Article</p>', cssSources: [],
    pageData: { baseUrl: url, metadata: { title: 'Article', url } },
  }))));
  const route = createArchiveHandler(service);
  const held = [1, 2, 3].map(page => route(request('greedy', `https://example.com/held-${page}`)));
  expect((await route(request('greedy', 'https://example.com/held-4'))).status).toBe(429);
  const other = route(request('patient', 'https://example.com/other'));
  while (gates.length) { gates.shift()!(); await new Promise(resolve => setImmediate(resolve)); }
  expect((await Promise.all([...held, other])).map(response => response.status)).toEqual([200, 200, 200, 200]);
  const after = route(request('greedy', 'https://example.com/held-4'));
  gates.shift()!();
  expect((await after).status).toBe(200);
});

test('readers on allowed origins receive the same copy; other sites cannot read it', async () => {
  const service = createArchiveService(async url => ({
    fullHTMLContent: '<!doctype html><p>Article</p><a href="next">Next</a><img src="/shared.png">',
    cssSources: [],
    pageData: { baseUrl: url, metadata: { title: 'Article', url } },
  }));
  const route = createArchiveHandler(service);
  const bodies: string[] = [];
  const origins = ['https://henry.ink', 'chrome-extension://lbbbgodnfjcndohnhdjkomcckekjpjni', 'http://127.0.0.1:3003', 'https://elsewhere.example', ''];
  for (const [index, origin] of origins.entries()) {
    const response = await route(new Request(`https://${index % 2 ? 'api.henry.ink' : 'localhost:3000'}/api/archive?url=https://example.com/shared`, {
      headers: { ...(origin ? { Origin: origin } : {}), 'X-Forwarded-For': 'shared-copy' },
    }));
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(index < 3 ? origin : null);
    expect(response.headers.get('Vary')).toBe('Origin');
    bodies.push(await response.text());
  }
  expect(new Set(bodies).size).toBe(1);
});

test('general read budget still bounds invalid and cheap requests', async () => {
  const route = createArchiveHandler();
  for (let i = 0; i < 30; i++) expect((await route(request('read-budget'))).status).toBe(400);
  const limited = await route(request('read-budget'));
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('1');
});

test('every image address in a cleaned page is accepted by the asset proxy as written', async () => {
  const service = createArchiveService(async () => ({
    fullHTMLContent: '<!doctype html><body style="background:url(/paper.png)"><img src="/hero.jpg" srcset="/wide.jpg 900w"><p>Article</p></body>',
    cssSources: [{ content: '@font-face{font-family:Body;src:url(/body.woff2)}', baseUrl: 'https://example.com/site.css', media: '' }],
    pageData: { baseUrl: 'https://example.com/', metadata: { title: '', url: 'https://example.com/' } },
  }));
  const archive = await service('https://example.com/');
  const addresses = [...`${archive.html} ${archive.css} ${archive.bodyAttrs.style}`.replaceAll('&amp;', '&').replaceAll('&quot;', '"')
    .matchAll(/http:\/\/localhost:3000\/api\/asset-proxy\?url=[^"'\s)]+/g)].map(match => match[0]);
  expect(new Set(addresses).size).toBe(4);
  const fetched: string[] = [];
  const proxy = createAssetProxyHandler(async input => {
    fetched.push(input);
    return { url: input, status: 200, headers: new Headers({ 'content-type': 'image/png' }), body: Buffer.from('89504e470d0a1a0a', 'hex') };
  });
  for (const address of new Set(addresses)) {
    const response = await proxy(new Request(address, { headers: { 'X-Forwarded-For': 'signed-page' } }));
    // The font address serves PNG bytes here; reaching validation proves it was admitted.
    expect(response.status).not.toBe(403);
  }
  expect(fetched.sort()).toEqual(['https://example.com/body.woff2', 'https://example.com/hero.jpg', 'https://example.com/paper.png', 'https://example.com/wide.jpg']);
});

test('a cleaned page is served unindexed and linked to its original', async () => {
  const route = createArchiveHandler(createArchiveService(async url => ({
    fullHTMLContent: '<!doctype html><p>Article</p>', cssSources: [],
    pageData: { baseUrl: url, metadata: { title: 'Article', url } },
  })));
  const response = await route(request('header-reader', 'https://example.com/headers'));
  expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
  expect(response.headers.get('Link')).toBe('<https://example.com/headers>; rel="canonical"');
  expect(response.headers.get('Content-Type')).toContain('application/json');
  expect(response.headers.get('Cache-Control')).toBe('private, max-age=120, stale-while-revalidate=300');
  expect(response.headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');

  const queryResponse = await route(request('header-reader', 'https://example.com/headers?token=secret'));
  expect(queryResponse.headers.get('Cache-Control')).toBe('no-store');
  expect(queryResponse.headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
});
