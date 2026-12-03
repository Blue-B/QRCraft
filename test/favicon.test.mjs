import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GET } from '../src/app/api/favicon/route.ts';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfS8AAAAASUVORK5CYII=',
  'base64',
);

function request(domain) {
  const url = new URL('https://qrcraft.example/api/favicon');
  if (domain !== undefined) url.searchParams.set('domain_url', domain);
  return new Request(url);
}

test('requires a domain before making any network request', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response(null)));
  for (const domain of [undefined, 'example', 'https://example.com', 'example.com:443', 'example.com/path', 'example.com..', '127.0.0.1']) {
    assert.equal((await GET(request(domain))).status, 400);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('fetches a PNG from the fixed provider without allowing redirects', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, 'https://t0.gstatic.com');
    assert.equal(url.pathname, '/faviconV2');
    assert.equal(url.searchParams.get('url'), 'https://example.com');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
  });

  const response = await GET(request('Example.COM.'));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
});

test('keeps the built-in logos without calling the provider', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response(null)));
  for (const domain of ['github.com.', 'www.youtube.com']) {
    const response = await GET(request(domain));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/svg+xml');
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'");
    assert.match(await response.text(), /<svg\b/);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('does not proxy error bodies, HTML, SVG, or invalid PNGs', async (t) => {
  const cases = [
    new Response(PNG, { status: 302, headers: { 'Content-Type': 'image/png' } }),
    new Response('<html>Not an icon</html>', { headers: { 'Content-Type': 'text/html' } }),
    new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }),
    new Response('Not a PNG', { headers: { 'Content-Type': 'image/png' } }),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', () => Promise.resolve(cases.shift()));
  for (let i = 0; i < 4; i += 1) {
    const response = await GET(request('example.com'));
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'Could not fetch favicon');
  }
  assert.equal(fetch.mock.callCount(), 4);
});

test('cancels an oversized stream even when Content-Length is absent', async (t) => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(PNG);
      controller.enqueue(new Uint8Array(256 * 1024));
    },
    cancel() {
      cancelled = true;
    },
  });
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response(body, {
    headers: { 'Content-Type': 'image/png' },
  })));

  assert.equal((await GET(request('example.com'))).status, 404);
  assert.equal(cancelled, true);
});
