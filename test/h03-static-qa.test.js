import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import preview from '../api/preview-h03.js';
import { buildQa, qaHost, tokens } from '../scripts/build-h03-static-qa.mjs';

function matchedRoute(routes, host, method, path, headers) {
  return routes.find(route =>
    new RegExp(route.src).test(path) &&
    (!route.methods || route.methods.includes(method)) &&
    (route.has ?? []).every(condition => condition.type === 'host'
      ? host === condition.value.eq
      : new RegExp(condition.value.re).test(headers[condition.key] ?? '')));
}

function dynamicResponse(path, headers) {
  let body;
  const res = { headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { body = value; },
  };
  preview({ method: 'GET', url: path, headers }, res);
  return { status: res.statusCode, location: res.headers.Location, body };
}

test('the static QA package allows only four URLs and matches the reference device transport', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dopmi-h03-test-'));
  const env = ['APPLE_CAMPAIGN_PROVIDER_TOKEN', 'VERCEL_ENV', 'H03_PREVIEW_PUBLIC_ORIGIN'];
  const before = env.map(key => process.env[key]);
  try {
    process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN = '123456789';
    const routes = await buildQa(directory);
    process.env.VERCEL_ENV = 'preview';
    process.env.H03_PREVIEW_PUBLIC_ORIGIN = 'https://' + qaHost;
    const config = JSON.parse(await readFile(join(directory, 'vercel.json'), 'utf8'));
    assert.equal(config.framework, null);
    assert.equal(config.outputDirectory, 'public');
    assert.deepEqual(config.routes, routes);
    assert.ok(!routes.some(route => route.handle === 'filesystem' || route.continue));
    async function expectBlocked(host, method, path, headers = {}) {
      const blocked = matchedRoute(routes, host, method, path, headers);
      assert.equal(blocked.status, 404);
      assert.equal(blocked.dest, '/__errors/not-found.txt');
      assert.equal(blocked.headers['Content-Type'], 'text/plain; charset=utf-8');
      assert.equal(await readFile(join(directory, 'public', blocked.dest.slice(1)), 'utf8'), 'No disponible.\n');
    }
    const agents = [
      'Mozilla/5.0', 'iPhone', 'iPad', 'iPod', 'Android', 'aNdRoId',
      'iPhone Android', 'facebookexternalhit/1.1', 'Facebot', 'Meta-ExternalAgent/1.1',
      'Android Googlebot', 'iPhone FacebookCatalog', 'Android spider', 'iPhone Crawler',
    ];
    for (const token of tokens) {
      const path = '/descargar/qa-h03/' + token;
      for (const ua of agents) {
        for (const hints of ['', '"iOS"', '"Android"']) {
          for (const purpose of [{}, { purpose: 'prefetch' }, { 'sec-purpose': 'prefetch;prerender' }]) {
            const headers = { 'user-agent': ua, 'sec-ch-ua-platform': hints, ...purpose };
            const expected = dynamicResponse(path, headers);
            const actual = matchedRoute(routes, qaHost, 'GET', path, headers);
            assert.equal(actual.status ?? 200, expected.status);
            assert.equal(actual.headers.Location, expected.location);
            if (actual.dest) {
              assert.equal(await readFile(join(directory, 'public', actual.dest.slice(1)), 'utf8'), expected.body);
            }
          }
        }
      }
      const cover = path + '/cover.jpg';
      const expected = dynamicResponse(cover, { 'user-agent': 'facebookexternalhit' });
      const img = matchedRoute(routes, qaHost, 'GET', cover, {});
      assert.equal(img.headers['Content-Type'], 'image/jpeg');
      assert.deepEqual(await readFile(join(directory, 'public', img.dest.slice(1))), expected.body);
      for (const h of [qaHost + '.example', 'preview-generated.vercel.app', 'www.dopmi.org']) {
        for (const p of [path, cover]) {
          await expectBlocked(h, 'GET', p, { 'x-forwarded-host': qaHost });
        }
      }
      for (const p of [path, cover]) {
        assert.equal(matchedRoute(routes, qaHost, 'HEAD', p, {}).status ?? 200, 200);
        for (const method of ['POST', 'PUT', 'DELETE']) {
          await expectBlocked(qaHost, method, p);
        }
      }
    }
    for (const path of ['/', '/api/descargar', '/robots.txt', '/vercel.json', '/__cards/1-desktop.html',
      '/__cards/2-desktop.html', '/__cards/1-android.html', '/__cards/2-android.html', '/__cards/1.jpg',
      '/__cards/2.jpg', '/__errors/not-found.txt', '/public/__cards/2.jpg', '/descargar/qa-h03/nonexistent']) {
      await expectBlocked(qaHost, 'GET', path);
    }
  } finally {
    for (const [i, key] of env.entries()) {
      if (before[i] === undefined) delete process.env[key];
      else process.env[key] = before[i];
    }
    await rm(directory, { recursive: true, force: true });
  }
});
