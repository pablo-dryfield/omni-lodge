import {createHash} from 'node:crypto';
import HttpError from '../errors/HttpError.js';
export function canonicalJson(value:unknown,limits:{maxBytes?:number;maxItems?:number}={}):string{
  let items=0;
  const normalize=(v:unknown,depth:number):unknown=>{
    if(depth>30||++items>(limits.maxItems??10000))throw new HttpError(413,'The operation input is too complex.');
    if(v===undefined||v===null)return null;
    if(typeof v==='string'||typeof v==='boolean')return v;
    if(typeof v==='number'&&Number.isFinite(v))return v;
    if(Array.isArray(v))return v.map(item=>normalize(item,depth+1));
    if(typeof v==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(v))){
      const out:Record<string,unknown>=Object.create(null);
      for(const key of Object.keys(v).sort()){
        if(['__proto__','prototype','constructor'].includes(key))throw new HttpError(400,'Unsafe operation input key.');
        const child=(v as Record<string,unknown>)[key];if(child!==undefined)out[key]=normalize(child,depth+1);
      }
      return out;
    }
    throw new HttpError(400,'Use plain JSON operation inputs.');
  };
  const serialized=JSON.stringify(normalize(value,0));
  if(Buffer.byteLength(serialized)>(limits.maxBytes??100000))throw new HttpError(413,'The operation input is too large.');
  return serialized;
}
export const jsonDigest=(value:unknown)=>createHash('sha256').update(canonicalJson(value)).digest('hex');
export const resultDigest=(value:unknown)=>createHash('sha256').update(canonicalJson(value,{maxBytes:20971520,maxItems:100000})).digest('hex');
export const apiRequestDigest=(method:string,path:string,body:unknown)=>jsonDigest({method:method.toUpperCase(),path,body:['GET','HEAD'].includes(method.toUpperCase())?null:body??{}});
