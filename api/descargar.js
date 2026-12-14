import { readFileSync } from 'node:fs';
import { knownPreview, makeDownloadReceipt, recordGrowthTraffic, socialPlacement } from '../lib/growth-download.js';

const pilot = JSON.parse(readFileSync(new URL('../config/rescuer-pilot-60-v1.json', import.meta.url), 'utf8'));
const wave2 = JSON.parse(readFileSync(new URL('../config/rescuer-wave2-24-v1.json', import.meta.url), 'utf8'));
const wave3 = JSON.parse(readFileSync(new URL('../config/rescuer-wave3-48-v2.json', import.meta.url), 'utf8'));
const direct = JSON.parse(readFileSync(new URL('../config/rescuer-direct-v1.json', import.meta.url), 'utf8'));
const commentRefill = (process.env.DOPMI_DIRECT_COMMENT_REFILL ?? '').split(',').filter(Boolean);
for (const token of commentRefill) {
  if (!/^[a-f0-9]{32}$/.test(token)) throw new Error('Invalid direct comment placement token');
  direct.placements.push({ token, armId: 'R3', variant: 'pagina-a', channel: 'facebook_comment', isQa: false });
}
const pilotPlacements = new Map();
for (const [manifest, appleCampaignPrefix] of [
  [pilot, 'resc_mty_p60_v1'],
  [wave2, wave2.appleCampaignPrefix],
  [wave3, wave3.appleCampaignPrefix],
  [direct, direct.appleCampaignPrefix],
]) {
  for (const placement of manifest.placements) {
    if (pilotPlacements.has(placement.token)) throw new Error('Duplicate campaign placement token');
    pilotPlacements.set(placement.token, { ...placement, utmCampaign: manifest.utmCampaign, appleCampaignPrefix });
  }
}
const site = 'https://www.dopmi.org';
const appStore = 'https://apps.apple.com/mx/app/dopmi/id6468691532';
const playStore = 'https://play.google.com/store/apps/details?id=com.mycompany.dopmi';
const variants = new Set(['personal-a', 'personal-b', 'pagina-a', 'pagina-b']);
const appleCampaigns = new Map([
  ['personal-a', 'resc_mty_personal_a'],
  ['personal-b', 'resc_mty_personal_b'],
  ['pagina-a', 'resc_mty_pagina_a'],
  ['pagina-b', 'resc_mty_pagina_b'],
]);

function device(headers) {
  const agent = headers['user-agent'] ?? '';
  const platform = headers['sec-ch-ua-platform'] ?? '';
  if (knownPreview(headers)) {
    return null;
  }

  const android = /\bAndroid\b/i.test(agent) || /^"?Android"?$/i.test(platform);
  const apple = /\b(iPhone|iPad|iPod)\b/i.test(agent) || /^"?iOS"?$/i.test(platform);
  if (android === apple) return null;
  return android ? 'android' : 'ios';
}

function variantFrom(request) {
  const url = new URL(request.url, site);
  // Prefer the public path if the runtime preserves it through the rewrite.
  const candidate = url.pathname === '/api/descargar'
    ? request.query?.variant ?? url.searchParams.get('variant')
    : url.pathname.match(/^\/descargar\/([^/]+)\/?$/)?.[1];
  return variants.has(candidate) ? candidate : null;
}

function pilotFrom(request) {
  const url = new URL(request.url, site);
  if (url.pathname === '/api/descargar') {
    const queryTokens = url.searchParams.getAll('placement');
    const rewritten = request.query?.placement;
    if (rewritten === undefined && queryTokens.length === 0) return null;
    const token = rewritten ?? queryTokens[0];
    return { token: queryTokens.length <= 1 && typeof token === 'string' ? token : undefined };
  }
  if (url.pathname !== '/descargar/piloto' && !url.pathname.startsWith('/descargar/piloto/')) return null;
  const token = url.pathname.match(/^\/descargar\/piloto\/([a-f0-9]{32})\/?$/)?.[1];
  return { token };
}

function playStoreFor(variant, placement) {
  if (!variant) return playStore;
  const store = new URL(playStore);
  store.searchParams.set('referrer', new URLSearchParams({
    utm_source: placement?.utmSource ?? 'facebook',
    utm_medium: placement?.utmMedium ?? 'organic_comment',
    utm_campaign: placement ? placement.utmCampaign : `dopmi_rescatistas_mty_${variant}`,
    [placement?.utmCampaign === 'dopmi_social_v1' ? 'dopmi_placement' : 'utm_content']: placement ? placement.token : variant,
  }).toString());
  return store.href;
}

function playStoreIntent(google) {
  return `${google.replace(/^https:/, 'intent:')}#Intent;scheme=https;action=android.intent.action.VIEW;package=com.android.vending;S.browser_fallback_url=${encodeURIComponent(google)};end`;
}

function appStoreFor(variant, placement) {
  const campaign = placement
    ? placement.appleCampaign ?? `${placement.appleCampaignPrefix}_${placement.armId.toLowerCase()}${placement.isQa ? '_qa' : ''}`
    : appleCampaigns.get(variant);
  const provider = process.env.APPLE_CAMPAIGN_PROVIDER_TOKEN;
  if (!campaign || typeof provider !== 'string' || !/^[1-9][0-9]{0,19}$/.test(provider)) return appStore;
  // App Store Connect reports aggregate campaign downloads and Apple usage.
  // This does not identify a Dopmi account or attribute its first listing.
  const store = new URL(appStore);
  store.searchParams.set('pt', provider);
  store.searchParams.set('ct', campaign);
  store.searchParams.set('mt', '8');
  return store.href;
}

function downloadPage(google, apple, variant, platform, placement, proof) {
  const pageUrl = placement
    ? `${site}/descargar/piloto/${placement.token}`
    : `${site}/descargar${variant ? `/${variant}` : ''}`;
  const description = placement?.audience === 'adopter'
    ? 'Descarga DopMi para conocer mascotas en adopción.'
    : 'Descarga DopMi para publicar mascotas en adopción.';
  const android = platform === 'android';
  // Chrome needs a user gesture, including when this URL was typed directly.
  // https://developer.chrome.com/docs/android/intents#considerations
  const links = android
    ? `<a${proof ? ' data-download-platform="android"' : ''} href="${playStoreIntent(google).replaceAll('&', '&amp;')}">Abrir Google Play</a>
      <a class="secondary"${proof ? ' data-download-platform="android"' : ''} href="${google.replaceAll('&', '&amp;')}">Ver en el navegador</a>`
    : `<a${proof ? ' data-download-platform="android"' : ''} href="${google.replaceAll('&', '&amp;')}">Google Play para Android</a>
      <a${proof ? ' data-download-platform="ios"' : ''} href="${apple.replaceAll('&', '&amp;')}">App Store para iPhone y iPad</a>`;
  return `<!doctype html>
<html lang="es-MX">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Descarga DopMi</title>
  <meta name="description" content="${description}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Descarga DopMi">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${pageUrl}">
  <meta property="og:image" content="${site}/images/hero-dog.jpg">
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1rem; color: #161616; background: #fff8e9; font: 1rem/1.5 system-ui, sans-serif; }
    main { width: min(100%, 27rem); padding: 2rem; border: 1px solid #eadfc9; border-radius: 1.5rem; background: white; }
    h1 { margin: 0; font-size: clamp(1.6rem, 6vw, 2rem); }
    p { margin: .5rem 0 1.25rem; color: #505050; }
    nav { display: grid; gap: .75rem; }
    a { display: block; padding: .75rem 1rem; border: 1px solid #161616; border-radius: .8rem; color: #161616; background: #f6c94a; text-decoration: none; font-weight: 650; }
    a.secondary { background: white; font-weight: 500; }
    a:focus-visible { outline: 3px solid #5b3fff; outline-offset: 3px; }
  </style>
</head>
<body>
  <main>
    <h1>Descarga DopMi</h1>
    <p>${android ? 'Abre Google Play para instalar DopMi.' : 'Elige la tienda de tu celular.'}</p>
    <nav aria-label="Tiendas de aplicaciones"${proof ? ` data-download-proof="${proof}"` : ''}>
      ${links}
    </nav>
    ${proof ? '<script src="/download-measurement.js" defer></script>' : ''}
  </main>
</body>
</html>`;
}

export function createDownloadHandler({ lookup = socialPlacement, write = recordGrowthTraffic } = {}) {
  return async function handler(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Vary', 'User-Agent, Sec-CH-UA-Platform, Purpose, Sec-Purpose');
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      response.statusCode = 405;
      return response.end();
    }

    const pilotRequest = pilotFrom(request);
    let placement = pilotPlacements.get(pilotRequest?.token);
    if (pilotRequest?.token && !placement) {
      try {
        placement = await lookup(pilotRequest.token);
      } catch {
        response.statusCode = 503;
        return response.end();
      }
    }
    if (pilotRequest && !placement) {
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.statusCode = 404;
      return response.end(request.method === 'HEAD' ? undefined : 'Este enlace no está disponible.');
    }
    const variant = placement?.variant ?? variantFrom(request);
    const google = playStoreFor(variant, placement);
    const apple = appStoreFor(variant, placement);
    const platform = device(request.headers);
    const preview = knownPreview(request.headers);
    const trackable = request.method === 'GET' && placement && !placement.isQa;
    if (trackable && (preview || platform === 'ios')) {
      await write({ token: placement.token, platform: platform ?? 'unknown', kind: preview ? 'preview' : 'ios_redirect' });
    }
    if (platform === 'ios') {
      response.setHeader('Location', apple);
      response.statusCode = 302;
      return response.end();
    }

    const proof = trackable && !preview ? makeDownloadReceipt(placement.token) : null;
    const policy = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', proof ? policy + "; script-src 'self'; connect-src 'self'" : policy);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.statusCode = 200;
    return response.end(request.method === 'HEAD' ? undefined : downloadPage(google, apple, variant, platform, placement, proof));
  };
}

export default createDownloadHandler();
