
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { publicHeaders } from './public-share.js';

export const knownPreview = headers => {
  const agent = headers['user-agent'] ?? '';
  const purpose = `${headers.purpose ?? ''} ${headers['sec-purpose'] ?? ''}`;
  return /facebookexternalhit|facebookcatalog|facebot|meta-external|bot\b|crawler|spider/i.test(agent)
    || /prefetch|prerender/i.test(purpose);
};

const tokenPattern = /^[a-f0-9]{32}$/;
const networks = new Set(['facebook', 'instagram', 'other']);
const media = new Map([['post', 'organic_post'], ['comment', 'organic_comment'], ['private_message', 'organic_message']]);
const productionUrl = 'https://ysaoeuidcvgtlmphmeyb.supabase.co';

async function publicRpc(name, body, timeout, fetchFrom = fetch) {
  const project = process.env.DOPMI_GROWTH_SUPABASE_URL ?? productionUrl;
  const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(project)?.[1];
  if (!ref) return null;
  const headers = publicHeaders(process.env.DOPMI_SUPABASE_PUBLISHABLE_KEY, ref);
  if (!headers) return null;
  const response = await fetchFrom(`${project}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error('No se pudo consultar DopMi');
  return response;
}

export async function socialPlacement(token, fetchFrom = fetch) {
  if (!tokenPattern.test(token ?? '')) return null;
  const result = await publicRpc('dopmi_public_growth_destination', { p_token: token }, 1500, fetchFrom);
  const info = await result?.json();
  if (!info || !networks.has(info.network) || !media.has(info.channel)
      || !['adopter','rescuer'].includes(info.audience)
      || typeof info.campaign !== 'string' || !/^[a-z0-9_-]{1,60}$/.test(info.campaign)
      || typeof info.variant !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(info.variant)
      || typeof info.apple_campaign !== 'string' || !/^social_[a-f0-9]{20}$/.test(info.apple_campaign)) return null;
  return {
    token,
    variant: info.variant,
    audience: info.audience,
    isQa: info.is_qa === true,
    utmSource: info.network,
    utmMedium: media.get(info.channel),
    utmCampaign: 'dopmi_social_v1',
    appleCampaign: info.apple_campaign,
  };
}

const secret = () => {
  const value = process.env.DOPMI_GROWTH_INGEST_SECRET;
  return value && value.length >= 32 && value.length <= 256 ? value : undefined;
};
const signature = (body, key) => createHmac('sha256', key).update(body).digest('hex');

export function makeDownloadReceipt(token, now = Date.now()) {
  const key = secret();
  if (!key || !tokenPattern.test(token ?? '')) return null;
  const body = `${token}.${randomUUID()}.${now}`;
  return `${body}.${signature(body, key)}`;
}

export function readDownloadReceipt(value, now = Date.now()) {
  const key = secret();
  if (!key || typeof value !== 'string' || value.length > 160) return null;
  const parts = value.split('.');
  const [token, receipt, time, supplied] = parts;
  if (parts.length !== 4 || !tokenPattern.test(token) || !/^[a-f0-9-]{36}$/.test(receipt)
      || !/^\d{13}$/.test(time) || !/^[a-f0-9]{64}$/.test(supplied)
      || Number(time) > now || now - Number(time) > 30 * 60 * 1000) return null;
  const expected = signature(parts.slice(0, 3).join('.'), key);
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex')) ? { token, receipt } : null;
}

export async function recordGrowthTraffic({ token, receipt = randomUUID(), platform, kind }, fetchFrom = fetch) {
  const key = secret();
  if (!key) return;
  try {
    await publicRpc('dopmi_record_growth_traffic', {
      p_token: token, p_receipt: receipt, p_platform: platform, p_kind: kind, p_secret: key,
    }, 350, fetchFrom);
  } catch {
    // Outages in telemetry must not stop a download.
  }
}
