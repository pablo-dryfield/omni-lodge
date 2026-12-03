import { request } from 'node:https';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { CACHE_REFRESH_TARGETS } from '../config/storefrontCacheRefreshConfig.js';

const blocked = new BlockList();
for (const [ip, bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]] as const) blocked.addSubnet(ip, bits, 'ipv4');
export const isPublicCacheAddress = (address: string): boolean => isIP(address) === 4
  ? !blocked.check(address, 'ipv4')
  : isIP(address) === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !/^2001:(?:0*:|db8:)|^2002:/i.test(address);
export type JsonReply = { status: number; body: Record<string, unknown> | null };
export async function cacheJsonPost(urlString: string, body: string, headers: Record<string, string>): Promise<JsonReply> {
  const allowed = [...Object.values(CACHE_REFRESH_TARGETS), 'https://api.cloudflare.com/client/v4/zones/4303f6a45f815c5570bb4bba5f86a423/purge_cache'];
  if (!allowed.includes(urlString as typeof allowed[number]) || Buffer.byteLength(body) > 1024 * 1024) throw new Error('Cache destination or size outside allowlist');
  const url = new URL(urlString);
  let dnsTimer: ReturnType<typeof setTimeout> | undefined;
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true, verbatim: true }),
    new Promise<never>((_resolve,reject) => { dnsTimer=setTimeout(()=>reject(new Error('Cache DNS deadline exceeded')),5000); }),
  ]).finally(()=>{ if(dnsTimer)clearTimeout(dnsTimer); });
  if (!addresses.length || addresses.some(a => !isPublicCacheAddress(a.address))) throw new Error('Non-public cache destination');
  const selected = addresses[0];
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'POST', family: selected.family,
      lookup: (_host, _options, callback) => callback(null, selected.address, selected.family),
      headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'OmniLodge-KTK-Cache/1' },
    }, response => {
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 262144) req.destroy(new Error('Cache response too large'));
        else chunks.push(chunk);
      });
      response.on('error', error => { clearTimeout(deadline); reject(error); });
      response.on('end', () => {
        clearTimeout(deadline);
        let value: Record<string, unknown> | null = null;
        try { const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') value = parsed; } catch { /* No response bodies are logged or stored. */ }
        resolve({ status: response.statusCode || 0, body: value });
      });
    });
    const deadline = setTimeout(() => req.destroy(new Error('Cache delivery deadline exceeded')), 25000);
    req.on('error', error => { clearTimeout(deadline); reject(error); });
    req.end(body);
  });
}
