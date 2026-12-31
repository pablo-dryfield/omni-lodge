import HttpError from '../../errors/HttpError.js';
import {canonicalJson} from './canonicalJson.js';

const credentialKey=/(?:password|passwd|secret|authorization|cookie|privatekey|encryptionkey|accesstoken|refreshtoken|clientsecret|apikey|streamkey|rtmpurl|cardnumber|cardcvc|cardcvv|paymentmethodid|stripeclientsecret)/i;
const normalize=(key:string)=>key.replace(/[^a-z0-9]/gi,'');
// PaymentMethod.id is a positive PostgreSQL INTEGER catalog key. It is not a
// Stripe pm_* credential. Only this exact, typed key gets an exception; string
// values, provider-prefixed keys and credential-bearing URLs remain protected.
const nativePaymentMethodId=(key:string,value:unknown)=>normalize(key).toLowerCase()==='paymentmethodid'
  &&typeof value==='number'&&Number.isInteger(value)&&value>0&&value<=2147483647;
const secretValueFields=new Set(['value','rawvalue','effectivevalue','previousvalue','oldvalue','newvalue','defaultvalue','fallbackvalue']);
const redactCredentialUrls=(text:string)=>text.replace(/https?:\/\/[^\s<>"']+/gi,raw=>{
  try{
    const url=new URL(raw);
    if(url.username||url.password)return '[credential-bearing link removed]';
    for(const key of url.searchParams.keys())if(credentialKey.test(normalize(key))||['token','key','signature','xamzsignature','xamzcredential'].includes(normalize(key).toLowerCase())||key==='code'&&/oauth|authorize|callback|password|reset/i.test(url.pathname))return '[credential-bearing link removed]';
  }catch{return raw;}
  return raw;
});
const forbiddenSegments=new Set(['mcp','sql-helper','sqlhelper','database-workspace','system-management','pm2','maintenance-commands','session','login','logout','register']);
/** Additional defence for compiled adapters, not an arbitrary HTTP proxy. */
export function assertMcpApiRequest(method:string,path:string,body:unknown){
  if(!['GET','POST','PUT','PATCH','DELETE'].includes(method)||!path.startsWith('/api/')||/[\r\n#\\]/.test(path))throw new HttpError(500,'Invalid registered business operation.');
  const parsed=new URL(path,'http://127.0.0.1');
  if(parsed.origin!=='http://127.0.0.1'||parsed.pathname!==path.split('?')[0]||/%(?:2f|5c|2e|25)/i.test(parsed.pathname))throw new HttpError(500,'Invalid registered business route.');
  const segments=parsed.pathname.toLowerCase().split('/');
  if(segments.some(s=>forbiddenSegments.has(s))||/\/(?:reveal|oauth|secrets?|authenticate|heap-snapshot|explain)(?:\/|$)/i.test(parsed.pathname))throw new HttpError(403,'This security or infrastructure operation is unavailable through MCP.');
  const visit=(v:unknown)=>{
    if(Array.isArray(v)){v.forEach(visit);return;}
    if(v&&typeof v==='object')for(const [key,value]of Object.entries(v)){
      if((credentialKey.test(normalize(key))&&!nativePaymentMethodId(key,value))||['token','sql','shell','command','codeverifier','codechallenge'].includes(normalize(key)))throw new HttpError(400,'Credentials, SQL and host commands are not MCP business inputs.');
      visit(value);
    }
  };
  canonicalJson(body);visit(body);
  for(const key of parsed.searchParams.keys())if(credentialKey.test(normalize(key))||['token','sql','shell','command'].includes(normalize(key)))throw new HttpError(400,'Restricted query input.');
}
/** Keep authorized customer/payment totals intact. Remove credentials rather
 * than using telemetry's broad PII redactor on business results. */
export function redactMcpResult(value:unknown):unknown{
  let count=0;
  const visit=(v:unknown,depth:number):unknown=>{
    if(depth>30||++count>100000)throw new HttpError(413,'Narrow or paginate this result.');
    if(Array.isArray(v))return v.map(item=>visit(item,depth+1));
    if(v&&typeof v==='object'){
      const source=v as Record<string,unknown>,out:Record<string,unknown>=Object.create(null);
      for(const [key,child]of Object.entries(source)){
        const k=normalize(key);
        // The flag is safe metadata, and is needed to distinguish a masked
        // credential from an ordinary setting. Never expose a legacy/default
        // credential merely because it uses another generic value field.
        if(k.toLowerCase()==='issecret'&&typeof child==='boolean'){out[key]=child;continue;}
        if(nativePaymentMethodId(k,child)){out[key]=child;continue;}
        if(credentialKey.test(k)||['token','passwordhash','encryptedvalue','encryptioniv','encryptiontag','profilephotopath'].includes(k))continue;
        // Control Panel secret rows can use a generic value property.
        if((source.isSecret===true||source.is_secret===true)&&secretValueFields.has(k.toLowerCase()))continue;
        if(['__proto__','prototype','constructor'].includes(key))continue;
        out[key]=visit(child,depth+1);
      }
      return out;
    }
    if(typeof v==='string')return redactCredentialUrls(v).replace(/\bomc[pr]_[A-Za-z0-9_-]{43}\b/g,'[credential removed]').replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi,'[credential removed]').replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,'[credential removed]').replace(/\b(?:password|passwd|api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|private[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s<,;]+)/gi,'[credential removed]');
    return v;
  };
  return visit(value,0);
}
