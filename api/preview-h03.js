import { readFileSync } from 'node:fs';
import { serveDownload } from './descargar.js';

// Transport-only fixtures. Neither token is registered for production attribution.
const samples = new Map([
  ['b0f9793c8528045f36f336782af7b297', {
    armId: 'A', file: new URL('../public/images/hero-dog.jpg', import.meta.url),
    alt: 'Perro blanco y café frente al mar.',
  }],
  ['057db05426789fe0c2dc1943083d7ff5', {
    armId: 'B', file: new URL('../assets/h03/neutral.jpg', import.meta.url),
    alt: 'Logotipo de DopMi sobre fondo crema.',
  }],
]);

function fixtureRequest(request) {
  const uri = new URL(request.url, 'https://localhost');
  const publicPath = uri.pathname.match(/^\/descargar\/qa-h03\/([a-f0-9]{32})(\/cover\.jpg)?\/?$/);
  if (publicPath) return { token: publicPath[1], image: Boolean(publicPath[2]) };
  const tokens = uri.searchParams.getAll('sample');
  if (uri.pathname !== '/api/preview-h03' || tokens.length > 1) return null;
  const asset = request.query?.asset ?? uri.searchParams.get('asset');
  return { token: request.query?.sample ?? tokens[0], image: asset === 'cover' };
}

function previewOrigin() {
  if (process.env.VERCEL_ENV !== 'preview') return null;
  // The approved QA origin must serve the card and its cover; never trust incoming host headers.
  const configured = process.env.H03_PREVIEW_PUBLIC_ORIGIN;
  if (configured !== undefined) return configured === 'https://qa-h03.dopmi.org' ? configured : null;
  const host = process.env.VERCEL_URL ?? '';
  return /^[a-z0-9-]+\.vercel\.app$/.test(host) ? `https://${host}` : null;
}

export default function handler(request, response) {
  const origin = previewOrigin();
  const target = fixtureRequest(request);
  const token = target?.token;
  const sample = samples.get(token);
  response.setHeader('X-Robots-Tag', 'noindex');
  if (!origin || !sample || !['GET', 'HEAD'].includes(request.method)) {
    return serveDownload(request, response, { unavailable: true });
  }
  if (target.image) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'image/jpeg');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.statusCode = 200;
    return response.end(request.method === 'HEAD' ? undefined : readFileSync(sample.file));
  }
  const url = `${origin}/descargar/qa-h03/${token}`;
  return serveDownload(request, response, {
    variant: 'pagina-a',
    placement: { token, armId: sample.armId, isQa: true, utmCampaign: 'dopmi_qa_h03_preview', appleCampaignPrefix: 'resc_h03_preview' },
    card: { url, image: url + '/cover.jpg', alt: sample.alt },
  });
}
