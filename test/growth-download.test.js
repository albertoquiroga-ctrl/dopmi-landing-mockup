
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createDownloadHandler } from '../api/descargar.js';
import { createDownloadActivation } from '../api/download-activation.js';
import { makeDownloadReceipt } from '../lib/growth-download.js';

const token = '11111111111111111111111111111111';
const destination = {
  token, variant: 'a2', audience: 'adopter', utmSource: 'instagram',
  utmMedium: 'organic_post', utmCampaign: 'dopmi_social_v1', appleCampaign: 'social_junio_post_a2',
};
const response = () => ({ headers: {}, setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; } });

test('the same pilot route resolves a new social placement with a distinct referrer and an optional activation beacon', async () => {
  process.env.DOPMI_GROWTH_INGEST_SECRET = '0123456789abcdef'.repeat(4);
  const resolve = createDownloadHandler({ lookup: async value => value === token ? destination : null });
  const out = response();
  await resolve({ method: 'GET', url: '/descargar/piloto/' + token, headers: { 'user-agent': 'Android' } }, out);
  assert.equal(out.statusCode, 200);
  assert.match(out.body, /dopmi_social_v1/);
  assert.match(out.body, /instagram/);
  assert.match(out.body, /organic_post/);
  assert.match(out.body, /dopmi_placement/);
  assert.doesNotMatch(out.body, /utm_content/);
  assert.match(out.body, /data-download-proof=/);
  assert.match(out.headers['Content-Security-Policy'], /connect-src 'self'/);
});

test('the page sends a same-origin CORS gesture with no cookies and survives navigation', async () => {
  const script = await readFile(new URL('../public/download-measurement.js', import.meta.url), 'utf8');
  const requests = [];
  let click;
  const nav = { dataset: { downloadProof: 'proof' }, addEventListener(name, handle) {
    assert.equal(name, 'click');
    click = handle;
  } };
  runInNewContext(script, {
    document: { querySelector: () => nav }, URLSearchParams,
    fetch: async (url, options) => requests.push({ url, ...options }),
  });
  const target = { closest: () => ({ dataset: { downloadPlatform: 'android' } }) };
  click({ isTrusted: false, target });
  click({ isTrusted: true, target });
  click({ isTrusted: true, target });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/download-activation');
  assert.equal(requests[0].mode, 'cors');
  assert.equal(requests[0].credentials, 'omit');
  assert.equal(requests[0].referrerPolicy, 'no-referrer');
  assert.equal(requests[0].keepalive, true);
  assert.equal(requests[0].body, 'proof=proof&platform=android');
});

test('captures only a signed store activation and discards previews and altered receipts', async () => {
  process.env.DOPMI_GROWTH_INGEST_SECRET = '0123456789abcdef'.repeat(4);
  const proof = makeDownloadReceipt(token);
  const writes = [];
  const capture = createDownloadActivation({ write: async value => writes.push(value) });
  const request = { method: 'POST', headers: { origin: 'https://www.dopmi.org', 'user-agent': 'Android' } };
  await capture({ ...request, body: new URLSearchParams({ proof, platform: 'android' }).toString() }, response());
  await capture({ ...request, body: new URLSearchParams({ proof: proof + 'f', platform: 'android' }).toString() }, response());
  await capture({ ...request, headers: { ...request.headers, 'user-agent': 'facebookexternalhit' },
    body: new URLSearchParams({ proof, platform: 'ios' }).toString() }, response());
  assert.equal(writes.length, 1);
  assert.equal(writes[0].kind, 'activation');
  assert.equal(writes[0].platform, 'android');
  assert.equal(writes[0].token, token);
});
