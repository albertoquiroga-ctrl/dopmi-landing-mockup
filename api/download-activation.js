
import { knownPreview, readDownloadReceipt, recordGrowthTraffic } from '../lib/growth-download.js';

export function createDownloadActivation({ write = recordGrowthTraffic } = {}) {
  return async function handler(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    if (request.method !== 'POST') {
      response.statusCode = 405;
      response.setHeader('Allow', 'POST');
      return response.end();
    }
    response.statusCode = 204;
    if (request.headers.origin !== 'https://www.dopmi.org' || knownPreview(request.headers)) {
      return response.end();
    }
    const body = request.body;
    if (typeof body !== 'string' || body.length > 180) return response.end();
    const data = new URLSearchParams(body);
    if (data.size !== 2 || data.getAll('proof').length !== 1 || data.getAll('platform').length !== 1) {
      return response.end();
    }
    const claim = readDownloadReceipt(data.get('proof'));
    const platform = data.get('platform');
    if (claim && (platform === 'android' || platform === 'ios')) {
      await write({ ...claim, platform, kind: 'activation' });
    }
    return response.end();
  };
}

export default createDownloadActivation();
