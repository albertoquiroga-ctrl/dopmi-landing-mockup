import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import preview from '../api/preview-h03.js';

export const qaHost = 'qa-h03.dopmi.org';
export const tokens = ['b0f9793c8528045f36f336782af7b297', '057db05426789fe0c2dc1943083d7ff5'];
const facebook = 'facebookexternalhit/1.1';
const android = 'Mozilla/5.0 (Linux; Android 16) Chrome/142.0 Mobile';
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)';

function capture(url, ua) {
  const headers = {};
  let body;
  const response = {
    setHeader(key, value) { headers[key] = value; },
    end(value) { body = value; },
  };
  preview({ method: 'GET', url, headers: { 'user-agent': ua } }, response);
  return { headers, body, status: response.statusCode };
}

// Produce case-insensitive RE2-compatible patterns. Keep production device()
// semantics for prefetchers, explicit platform hints, and ambiguous signals.
const literal = text => text.replace(/[a-z]/gi, char => `[${char.toUpperCase()}${char.toLowerCase()}]`);
const words = (...values) => values.map(literal).join('|');
const condition = (key, value) => ({ type: 'header', key, value: { re: value } });
const platform = value => condition('sec-ch-ua-platform', `^"?${literal(value)}"?$`);
const androidSignals = [condition('user-agent', `\\b${literal('Android')}\\b`), platform('Android')];
const appleSignals = [condition('user-agent', `\\b(?:${words('iPhone', 'iPad', 'iPod')})\\b`), platform('iOS')];
const fetcherSignals = [
  condition('user-agent', `${words('facebookexternalhit', 'facebookcatalog', 'facebot', 'meta-external', 'crawler', 'spider')}|${literal('bot')}\\b`),
  ...['purpose', 'sec-purpose'].map(key => condition(key, words('prefetch', 'prerender'))),
];

function cardRoutes(path, files, appleLocation, pageHeaders) {
  const route = (src, destination, rules = []) => ({
    src: '^' + src.replaceAll('.', '\\.') + '$', methods: ['GET', 'HEAD'],
    has: [{ type: 'host', value: { eq: qaHost } }, ...rules], ...destination,
  });
  const standard = { dest: files.desktop, headers: pageHeaders };
  const routes = [route(path + '/cover.jpg', { dest: files.cover, headers: {
    'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
  } })];
  for (const signal of fetcherSignals) routes.push(route(path, standard, [signal]));
  for (const a of androidSignals) {
    for (const i of appleSignals) routes.push(route(path, standard, [a, i]));
  }
  for (const a of androidSignals) routes.push(route(path, { dest: files.android, headers: pageHeaders }, [a]));
  for (const i of appleSignals) routes.push(route(path, { status: 302, headers: {
    'Location': appleLocation, 'Cache-Control': 'no-store', 'Vary': pageHeaders.Vary,
    'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
  } }, [i]));
  routes.push(route(path, standard));
  return routes;
}

export async function buildQa(directory) {
  if (!/^[1-9]\d{0,19}$/.test(process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN ?? '')) {
    throw new Error('Set the public App Store campaign provider number before building.');
  }
  await mkdir(directory, { recursive: true });
  if ((await readdir(directory)).length) throw new Error('Choose a new empty artifact directory.');
  const keys = ['VERCEL_ENV', 'H03_PREVIEW_PUBLIC_ORIGIN'];
  const saved = keys.map(key => process.env[key]);
  process.env.VERCEL_ENV = 'preview';
  process.env.H03_PREVIEW_PUBLIC_ORIGIN = 'https://' + qaHost;
  const assets = new Map();
  const routes = [];
  try {
    for (const [index, token] of tokens.entries()) {
      const path = '/descargar/qa-h03/' + token;
      const desktop = capture(path, facebook), mobile = capture(path, android);
      const apple = capture(path, iphone), cover = capture(path + '/cover.jpg', facebook);
      if (desktop.status !== 200 || mobile.status !== 200 || apple.status !== 302 || cover.status !== 200) {
        throw new Error('The fixture no longer has the expected download transport.');
      }
      const prefix = '/__cards/' + String(index + 1);
      const files = { desktop: prefix + '-desktop.html', android: prefix + '-android.html', cover: prefix + '.jpg' };
      assets.set(files.desktop, desktop.body);
      assets.set(files.android, mobile.body);
      assets.set(files.cover, cover.body);
      routes.push(...cardRoutes(path, files, apple.headers.Location, desktop.headers));
    }
  } finally {
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
  // A status-only rule can still return bytes of a file at the requested path on Vercel.
  // Always replace the response body, including when an internal asset really exists.
  const errorFile = '/__errors/not-found.txt';
  assets.set(errorFile, 'No disponible.\n');
  routes.push({ src: '^/.*$', status: 404, dest: errorFile, headers: {
    'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  } });
  const tree = join(directory, 'public');
  await mkdir(join(tree, '__cards'), { recursive: true });
  await mkdir(join(tree, '__errors'), { recursive: true });
  for (const [path, value] of assets) await writeFile(join(tree, path.slice(1)), value);
  await writeFile(join(directory, 'vercel.json'), JSON.stringify({
    framework: null, outputDirectory: 'public', routes,
  }, null, 2) + '\n');
  return routes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error('Pass an empty output directory.');
  const destination = resolve(process.argv[2]);
  await buildQa(destination);
  console.log(destination);
}
