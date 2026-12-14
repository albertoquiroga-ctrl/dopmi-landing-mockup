
const nav = document.querySelector('[data-download-proof]');
let sent = false;
nav?.addEventListener('click', event => {
  const link = event.target.closest('a[data-download-platform]');
  if (!event.isTrusted || sent || !link) return;
  const body = new URLSearchParams({ proof: nav.dataset.downloadProof, platform: link.dataset.downloadPlatform });
  // CORS mode preserves the same-origin proof on an opaque-referrer page.
  sent = true;
  void fetch('/api/download-activation', {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: body.toString(),
  }).catch(() => {});
});
