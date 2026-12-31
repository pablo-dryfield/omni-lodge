import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {callMcpApi} from './gateway.js';
import type {FixedApiRequest} from './delegation.js';

export type CapabilityPreview={summary:string;before:unknown;change:unknown;effects:string[];guard:unknown;request:FixedApiRequest};
export type Capability={name:string;version:number;module:string;description:string;permission:string;risk:'read'|'write'|'high-impact'|'destructive';
  recovery?:'transactional-database-receipt-v1'|'native-provider-journal-v1';
  /** Classify the native business outcome separately from HTTP transport. */
  resultState?:(data:unknown)=>'succeeded'|'failed'|'unknown';
  input:z.ZodType;output:z.ZodType;backend:string;roles?:readonly string[];moduleAction?:[string,string];moduleActions?:readonly (readonly [string,string])[];moduleActionsAnyOf?:readonly (readonly [string,string])[];pageAnyOf?:readonly string[];
  request?:(input:unknown)=>FixedApiRequest;projectRead?:(data:unknown,input:unknown)=>unknown;preview?:(accessToken:string,input:unknown)=>Promise<CapabilityPreview>;
  intent?:(input:unknown,preview:CapabilityPreview)=>unknown;
  /** Recheck native record/field authority before exposing a persisted action.
   * This is independent of whether the old business action remains executable. */
  authorizeStored?:(userId:number,input:unknown,preview:CapabilityPreview)=>Promise<void>};
export const positiveId=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const calendarDate=z.iso.date();
export const localTime=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const noInput=z.strictObject({});
export const managerRoles=['admin','owner','manager','assistant-manager'];
export function read<T extends z.ZodType>(options:Omit<Capability,'input'|'output'|'request'|'risk'|'version'>&{input:T;path:(input:z.infer<T>)=>string}):Capability{
  const {path,...rest}=options;
  return {...rest,version:1,risk:'read',output:z.json(),request:input=>({capability:rest.name,method:'GET',path:path(rest.input.parse(input)),write:false})};
}
export const query=(path:string,values:Record<string,unknown>)=>{const params=new URLSearchParams();for(const [k,v]of Object.entries(values))if(v!==undefined&&v!==null)params.set(k,Array.isArray(v)?v.join(','):String(v));return path+(params.size?'?'+params:'');};
export async function readData(accessToken:string,capability:string,path:string){const result=await callMcpApi(accessToken,{capability,method:'GET',path,write:false});if(result.status>=400)throw new HttpError(result.status,'The application did not authorize or could not prepare this action.');return result.data;}
