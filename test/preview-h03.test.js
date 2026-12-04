import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import preview from '../api/preview-h03.js';
import download from '../api/descargar.js';

const fixtures = [
  ['b0f9793c8528045f36f336782af7b297', 'a', 'hero-dog.jpg', 'Perro blanco y café frente al mar.', 'd1e056c322282ce80e09230dc1adfe950f27236a242f99d6886f89018b4b9bfe'],
  ['057db05426789fe0c2dc1943083d7ff5', 'b', 'neutral.jpg', 'Logotipo de DopMi sobre fondo crema.', 'c8428e3d566f553892ea2fb9fd1d4c15591e77e9b814b3a703d4635b94231a13'],
];
const previewHost = 'dopmi-h03-test.vercel.app';
const publicPath = token => `/descargar/qa-h03/${token}`;
const desktopBot = 'facebookexternalhit/1.1';
const android = 'Mozilla/5.0 (Linux; Android 16) Chrome/142.0 Mobile';
const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)';
const settings = ['VERCEL_ENV', 'VERCEL_URL', 'H03_PREVIEW_PUBLIC_ORIGIN', 'APPLE_CAMPAIGN_PROVIDER_TOKEN'];
const saved = settings.map(name => process.env[name]);
const server = createServer((req, res) =>
  (req.url.startsWith('/descargar/piloto/') ? download : preview)(req, res));
let local;
before(async () => {
  process.env.VERCEL_ENV = 'preview';
  process.env.VERCEL_URL = previewHost;
  delete process.env.H03_PREVIEW_PUBLIC_ORIGIN;
  process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN = '123456789';
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  local = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  settings.forEach((name, i) => {
    if (saved[i] === undefined) delete process.env[name];
    else process.env[name] = saved[i];
  });
});
const request = (path, agent = desktopBot, options = {}) => fetch(local + path, {
  method: 'GET', redirect: 'manual', ...options, headers: { 'user-agent': agent, ...options.headers },
});
const hrefs = html => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&'));

for (const [token, arm, filename, alt, hash] of fixtures) {
  test(`sample ${arm} serves its own stable preview through the public path and rewrite`, async () => {
    const expectedUrl = `https://${previewHost}${publicPath(token)}`;
    for (const path of [publicPath(token), `/api/preview-h03?sample=${token}`]) {
      const res = await request(path, desktopBot);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('location'), null);
      const html = await res.text();
      assert.ok(html.includes('property="og:title" content="Descarga DopMi"'));
      assert.ok(html.includes('property="og:description" content="Descarga DopMi para publicar mascotas en adopción."'));
      assert.ok(html.includes(`property="og:url" content="${expectedUrl}"`));
      assert.ok(html.includes(`rel="canonical" href="${expectedUrl}"`));
      assert.ok(html.includes(`property="og:image" content="${expectedUrl}/cover.jpg"`));
      assert.ok(html.includes(`property="og:image:alt" content="${alt}"`));
      assert.ok(html.includes('property="og:image:type" content="image/jpeg"'));
      assert.ok(html.includes('property="og:image:width" content="800"'));
      assert.ok(html.includes('property="og:image:height" content="533"'));
      assert.equal(hrefs(html).length, 2);
    }
    for (const cover of [publicPath(token) + '/cover.jpg', `/api/preview-h03?sample=${token}&asset=cover`]) {
      const img = await request(cover);
      assert.equal(img.status, 200);
      assert.equal(img.headers.get('content-type'), 'image/jpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await img.arrayBuffer())).digest('hex'), hash, filename);
      const head = await request(cover, desktopBot, { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), '');
    }
    const prefetch = await request(publicPath(token), ios, { headers: { purpose: 'prefetch' } });
    assert.equal(prefetch.status, 200);
    assert.equal(prefetch.headers.get('location'), null);
    const head = await request(publicPath(token), desktopBot, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  });
  test(`sample ${arm} carries its QA tags in the current Android and Apple store transports`, async () => {
    const response = await request(publicPath(token), android);
    assert.equal(response.status, 200);
    const [intent, fallback] = hrefs(await response.text());
    assert.ok(intent.startsWith('intent://play.google.com/store/apps/details?'));
    assert.ok(intent.endsWith(`S.browser_fallback_url=${encodeURIComponent(fallback)};end`));
    const store = new URL(fallback);
    assert.equal(store.origin + store.pathname, 'https://play.google.com/store/apps/details');
    assert.equal(store.searchParams.get('id'), 'com.mycompany.dopmi');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(store.searchParams.get('referrer'))), {
      utm_source: 'facebook', utm_medium: 'organic_comment', utm_campaign: 'dopmi_qa_h03_preview', utm_content: token,
    });
    const apple = await request(publicPath(token), ios);
    assert.equal(apple.status, 302);
    assert.equal(apple.headers.get('location'), `https://apps.apple.com/mx/app/dopmi/id6468691532?pt=123456789&ct=resc_h03_preview_${arm}_qa&mt=8`);
    assert.equal((await request(`/descargar/piloto/${token}`)).status, 404);
  });
}

test('only the explicit server-side QA origin can replace the deployment URL for both cards and images', async () => {
  const qaOrigin = 'https://qa-h03.dopmi.org';
  process.env.H03_PREVIEW_PUBLIC_ORIGIN = qaOrigin;
  try {
    for (const [token] of fixtures) {
      const res = await request(publicPath(token), desktopBot, { headers: { 'x-forwarded-host': 'untrusted.example' } });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes(`property="og:url" content="${qaOrigin}${publicPath(token)}"`));
      assert.ok(html.includes(`rel="canonical" href="${qaOrigin}${publicPath(token)}"`));
      assert.ok(html.includes(`property="og:image" content="${qaOrigin}${publicPath(token)}/cover.jpg"`));
      assert.ok(!html.includes('untrusted.example'));
      assert.ok(!html.includes(previewHost));
    }
    process.env.VERCEL_ENV = 'production';
    assert.equal((await request(publicPath(fixtures[0][0]))).status, 404);
    assert.equal((await request(publicPath(fixtures[1][0]) + '/cover.jpg')).status, 404);
    process.env.VERCEL_ENV = 'preview';
    for (const invalid of ['https://www.dopmi.org', qaOrigin + '/path', 'https://user@qa-h03.dopmi.org', 'http://qa-h03.dopmi.org', 'https://qa-h03.dopmi.org.fake.example', qaOrigin + '?query']) {
      process.env.H03_PREVIEW_PUBLIC_ORIGIN = invalid;
      assert.equal((await request(publicPath(fixtures[0][0]))).status, 404);
    }
  } finally {
    delete process.env.H03_PREVIEW_PUBLIC_ORIGIN;
    process.env.VERCEL_ENV = 'preview';
  }
});

test('only allowlisted QA fixtures work on preview deployments', async () => {
  const [token] = fixtures[0];
  const rewrite = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url))).rewrites;
  assert.ok(rewrite.some(r => r.source === '/descargar/qa-h03/:sample([a-f0-9]{32})' && r.destination === '/api/preview-h03?sample=:sample'));
  assert.equal((await request(publicPath('0'.repeat(32)))).status, 404);
  assert.equal((await request(`/api/preview-h03?sample=${token}&sample=${token}`)).status, 404);
  assert.equal((await request(publicPath(token), desktopBot, { method: 'POST' })).status, 405);
  process.env.VERCEL_ENV = 'production';
  try {
    assert.equal((await request(publicPath(token))).status, 404);
    assert.equal((await request(publicPath(token) + '/cover.jpg')).status, 404);
    assert.equal((await request(`/api/preview-h03?sample=${token}`)).status, 404);
    assert.equal((await request(`/api/preview-h03?sample=${token}&asset=cover`)).status, 404);
  } finally { process.env.VERCEL_ENV = 'preview'; }
});
