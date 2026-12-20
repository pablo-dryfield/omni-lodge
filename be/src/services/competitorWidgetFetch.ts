/** Fixed public widget services only. Never fetch arbitrary destinations or execute widget JS. */
export async function readCompetitorWidget(url: URL, timeoutMs: number, provider: 'Tripadvisor' | 'GetYourGuide'): Promise<string> {
  const allowed = url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
    && ((url.hostname === 'www.tripadvisor.com' && /^\/WidgetEmbed-[A-Za-z0-9_-]+$/.test(url.pathname))
      || (url.hostname === 'widget.getyourguide.com' && /^\/default\/[A-Za-z0-9_-]+\.frame$/.test(url.pathname)));
  if (!allowed) throw new Error('Unsupported competitor widget service.');
  const response = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'OmniLodgeCompetitorMonitor/1.0', Accept: 'text/html,text/javascript,text/plain;q=0.8' }, signal: AbortSignal.timeout(timeoutMs) });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`${provider} rating widget returned HTTP ${response.status}; the previous observation is preserved.`);
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (!response.body) throw new Error(`${provider} rating widget returned no content.`);
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 512000) { await reader.cancel(); throw new Error(`${provider} rating widget exceeded the collection limit.`); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString('utf8');
}
