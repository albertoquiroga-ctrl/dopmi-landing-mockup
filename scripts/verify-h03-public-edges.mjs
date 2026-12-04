import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { qaHost, tokens } from './build-h03-static-qa.mjs';

const [packageDirectory, ...domains] = process.argv.slice(2);
if (!packageDirectory || !domains.length) throw new Error('Pass the generated source directory and hostnames to verify.');
const root = resolve(packageDirectory);
const paths = tokens.map(token => '/descargar/qa-h03/' + token);
const errorBytes = await readFile(join(root, 'public', '__errors', 'not-found.txt'));
assert.equal(errorBytes.toString(), 'No disponible.\n');
const hashes = {};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const deny = ['/', '/api/preview-h03', '/api/descargar', '/robots.txt', '/vercel.json',
  '/__errors/not-found.txt', '/descargar/qa-h03/unlisted', '/public/__cards/1.jpg'];
const files = ['1-desktop.html', '1-android.html', '2-desktop.html', '2-android.html', '1.jpg', '2.jpg'];
for (const file of files) {
  deny.push('/__cards/' + file);
  hashes[file] = sha(await readFile(join(root, 'public', '__cards', file)));
}
const crawler = 'facebookexternalhit/1.1';
const request = (origin, path, agent = crawler) => fetch(origin + path, {
  redirect: 'manual', headers: { 'user-agent': agent },
});
const results = [];
for (const host of domains) {
  const projectAliases = ['dopmi-h03-qa.vercel.app', 'dopmi-h03-qa-dop-mi.vercel.app'];
  const generated = /^dopmi-h03(?:-qa)?-[a-z0-9]{9}-dop-mi\.vercel\.app$/.test(host);
  if (host !== qaHost && !projectAliases.includes(host) && !generated) {
    throw new Error('Only the dedicated QA hostname and its Vercel aliases may be checked.');
  }
  const origin = 'https://' + host;
  const rejected = host === qaHost ? deny : [...deny, ...paths, ...paths.map(p => p + '/cover.jpg')];
  for (const path of rejected) {
    const res = await request(origin, path);
    const body = Buffer.from(await res.arrayBuffer());
    if (host !== qaHost && res.status === 302) {
      const login = new URL(res.headers.get('location'));
      assert.equal(login.origin + login.pathname, 'https://vercel.com/sso-api');
      assert.equal(sha(body), '078d44efe538819a52deef2d03cc221b5b81ea1ae1f577dc80710db061c3766f',
        host + path + ' returned unexpected authentication bytes');
      results.push({ host, path, status: 302, reason: 'Vercel authentication', sha256: sha(body) });
      continue;
    }
    assert.equal(res.status, 404, host + path);
    assert.equal(sha(body), sha(errorBytes), host + path + ' returned unexpected bytes');
    results.push({ host, path, status: 404, sha256: sha(body) });
  }
  if (host === qaHost) {
    for (const [i, path] of paths.entries()) {
      for (const [suffix, ua, file] of [
        ['', crawler, `${i + 1}-desktop.html`], ['', 'Mozilla/5.0 Android', `${i + 1}-android.html`],
        ['/cover.jpg', crawler, `${i + 1}.jpg`],
      ]) {
        const res = await request(origin, path + suffix, ua);
        const body = Buffer.from(await res.arrayBuffer());
        assert.equal(res.status, 200, path + suffix);
        assert.equal(sha(body), hashes[file], path + suffix + ' differs from the reviewed artifact');
        results.push({ host, path: path + suffix, agent: ua, status: 200, sha256: sha(body) });
      }
      const res = await request(origin, path, 'Mozilla/5.0 iPhone');
      const html = await readFile(join(root, 'public', '__cards', `${i + 1}-desktop.html`), 'utf8');
      const apple = html.match(/href="(https:\/\/apps\.apple\.com\/[^"]+)"/)[1].replaceAll('&amp;', '&');
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), apple, path + ' iOS destination');
      results.push({ host, path, agent: 'iPhone', status: 302, location: apple });
    }
  }
}
console.log(JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
