import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request } from 'node:https';
import { listingUrl } from '../config/competitorReviewConfig.js';

const blocked = new BlockList();
for (const [ip, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]] as const) blocked.addSubnet(ip,prefix,'ipv4');
for (const [ip,prefix] of [['2001::',32],['2001:db8::',32],['2002::',16]] as const) blocked.addSubnet(ip,prefix,'ipv6');
export const publicReviewAddress = (ip: string): boolean => isIP(ip) === 4 ? !blocked.check(ip,'ipv4') : isIP(ip) === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !blocked.check(ip,'ipv6');
export const platformListingUrl = (value: string, platformUrl: string | null): URL => {
  const url = new URL(listingUrl(value));
  if (!platformUrl) throw new Error('Set the platform website in Review Platforms before enabling automatic checks.');
  const host = new URL(listingUrl(platformUrl)).hostname.replace(/^www\./,'').toLowerCase();
  if (!(url.hostname === host || url.hostname.endsWith('.'+host))) throw new Error('The listing must be on the configured review platform website.');
  return url;
};
const USER_AGENT = 'OmniLodgeCompetitorMonitor/1.0';
async function read(url: URL, timeout: number, maxBytes: number): Promise<{ body: string; status: number; location?: string }> {
  const expiresAt=Date.now()+timeout;
  let dnsDeadline:ReturnType<typeof setTimeout>|undefined;
  const addresses = await Promise.race([
    lookup(url.hostname,{all:true,verbatim:true}),
    new Promise<never>((_resolve,reject)=>{dnsDeadline=setTimeout(()=>reject(new Error('The platform DNS lookup timed out.')),timeout);}),
  ]).finally(()=>clearTimeout(dnsDeadline));
  if (!addresses.length || addresses.some(a=>!publicReviewAddress(a.address))) throw new Error('The review platform did not resolve to a public address.');
  const selected = addresses[0];
  return new Promise((resolve,reject)=>{
    const req = request(url,{method:'GET',family:selected.family,lookup:(_host,_options,callback)=>callback(null,selected.address,selected.family),headers:{'User-Agent':USER_AGENT,Accept:'text/html,text/plain;q=0.8','Accept-Encoding':'identity'}},res=>{
      let size=0; const chunks:Buffer[]=[];
      res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>maxBytes)req.destroy(new Error('The platform response exceeded the collection limit.'));else chunks.push(chunk);});
      res.on('end',()=>{clearTimeout(deadline);resolve({body:Buffer.concat(chunks).toString('utf8'),status:res.statusCode??0,location:res.headers.location});});
      res.on('error',error=>{clearTimeout(deadline);reject(error);});
    });
    const deadline=setTimeout(()=>req.destroy(new Error('The platform request timed out.')),Math.max(1,expiresAt-Date.now()));
    req.on('error',error=>{clearTimeout(deadline);reject(error);});req.end();
  });
}
export function robotsAllows(text: string, path: string): boolean {
  let agents:string[]=[];let rules:Array<{allow:boolean;path:string}>=[];const groups:Array<{agents:string[];rules:Array<{allow:boolean;path:string}>}>=[];
  for(const raw of text.split(/\r?\n/)){
    const line=raw.split('#')[0].trim();const colon=line.indexOf(':');if(colon<0)continue;
    const key=line.slice(0,colon).trim().toLowerCase(),value=line.slice(colon+1).trim();
    if(key==='user-agent'){if(rules.length){groups.push({agents,rules});agents=[];rules=[];}agents.push(value.toLowerCase());}
    else if((key==='allow'||key==='disallow')&&agents.length&&value)rules.push({allow:key==='allow',path:value});
  }groups.push({agents,rules});
  const specific=groups.filter(g=>g.agents.some(a=>a!=='*'&&USER_AGENT.toLowerCase().startsWith(a)));
  const selected=specific.length?specific:groups.filter(g=>g.agents.includes('*'));
  const matches=selected.flatMap(g=>g.rules).filter(r=>new RegExp('^'+r.path.split('*').map(s=>s.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*').replace(/\\\$$/,'$')).test(path));
  matches.sort((a,b)=>b.path.replace(/\*/g,'').length-a.path.replace(/\*/g,'').length||Number(b.allow)-Number(a.allow));
  return matches[0]?.allow??true;
}
/** RFC 9309 section 2.3.1.3: a 4xx robots response is unavailable, not a Disallow rule. */
export function robotsPolicyForResponse(status:number,body:string):string|null {
  if(status===200)return body;
  if(status>=400&&status<500&&status!==429)return null;
  if(status===429)throw new Error('The platform rate-limited the robots request (HTTP 429). Retry later; the previous observation is preserved.');
  throw new Error(`The platform's robots policy could not be checked (HTTP ${status}). Retry later; no observation was saved.`);
}
async function readRobots(url:URL,platformUrl:string|null,timeout:number):Promise<string|null>{
  let policyUrl=new URL('/robots.txt',url);
  for(let redirects=0;redirects<=5;redirects++){
    const response=await read(policyUrl,timeout,512000);
    if(response.status>=300&&response.status<400&&response.location){
      if(redirects===5)throw new Error('The robots policy redirected too many times. No observation was saved.');
      policyUrl=platformListingUrl(new URL(response.location,policyUrl).toString(),platformUrl);
      continue;
    }
    return robotsPolicyForResponse(response.status,response.body);
  }
  throw new Error('The robots policy could not be checked.');
}
/** One listing only; no pagination, review text, cookies, browser automation or challenge bypass. */
export async function fetchCompetitorListing(value:string,platformUrl:string|null,timeout:number):Promise<string>{
  let url=platformListingUrl(value,platformUrl);
  const policies=new Map<string,string|null>();
  for(let hop=0;hop<4;hop++){
    if(!policies.has(url.origin)){
      policies.set(url.origin,await readRobots(url,platformUrl,timeout));
    }
    const policy=policies.get(url.origin);
    if(policy!==null&&policy!==undefined&&!robotsAllows(policy,url.pathname+url.search))throw new Error('Automatic collection is unavailable under this platform’s robots policy.');
    const page=await read(url,timeout,2500000);
    if(page.status>=300&&page.status<400&&page.location){url=platformListingUrl(new URL(page.location,url).toString(),platformUrl);continue;}
    if(page.status!==200)throw new Error(`The platform returned HTTP ${page.status}; the previous observation is preserved.`);
    return page.body;
  }
  throw new Error('The platform redirected too many times.');
}
