import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import handler from '../api/descargar.js';

const registry = JSON.parse(readFileSync(new URL('../config/rescuer-direct-v1.json', import.meta.url)));
const android = 'Mozilla/5.0 (Linux; Android 16) Chrome/142.0.0.0 Mobile Safari/537.36';
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) Mobile/15E148';

test('direct invitations keep unique Android tokens and separate Apple channel campaigns', async t => {
  const previousProvider = process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN;
  process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN = '123456789';
  const server = createServer(handler);
  t.after(async () => {
    if (previousProvider === undefined) delete process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN;
    else process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN = previousProvider;
    await new Promise(resolve => server.close(resolve));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const request = (token, agent) => fetch(
    'http://127.0.0.1:' + server.address().port + '/descargar/piloto/' + token,
    { redirect: 'manual', headers: { 'User-Agent': agent } },
  );
  const placements = registry.placements;
  assert.equal(placements.length, 64);
  assert.equal(new Set(placements.map(p => p.token)).size, 64);
  assert.equal(placements.filter(p => p.channel === 'facebook_comment').length, 32);
  assert.equal(placements.filter(p => p.channel === 'messenger').length, 32);
  for (const p of placements) {
    assert.match(p.token, /^[a-f0-9]{32}$/);
    assert.equal(p.isQa, false);
    assert.deepEqual([p.armId, p.variant], p.channel === 'facebook_comment'
      ? ['R3', 'pagina-a'] : ['R4', 'pagina-b']);
    const page = await request(p.token, android);
    assert.equal(page.status, 200);
    const html = await page.text();
    const href = [...html.matchAll(/href="(https:\/\/play\.google\.com\/[^"]+)"/g)][0][1].replaceAll('&amp;', '&');
    const referrer = new URL(href).searchParams.get('referrer');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(referrer)), {
      utm_source: 'facebook', utm_medium: 'organic_comment',
      utm_campaign: 'dopmi_rescatistas_mty_p60_v1', utm_content: p.token,
    });
    const apple = await request(p.token, iphone);
    assert.equal(apple.status, 302);
    assert.equal(new URL(apple.headers.get('location')).searchParams.get('ct'),
      'resc_mty_direct_v1_' + p.armId.toLowerCase());
  }
  let unknown = 'f'.repeat(32);
  assert.equal((await request(unknown, android)).status, 404);
});
