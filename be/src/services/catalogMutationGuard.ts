import type {Identifier,Model,ModelStatic,Transaction} from 'sequelize';
import type {Request} from 'express';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import {jsonDigest} from '../utils/canonicalJson.js';
import {getVerifiedMcpWriteContext} from './mcp/delegation.js';
import {beginMcpBusinessMutation,recordMcpBusinessReceipt} from './mcp/businessReceipts.js';

/** Hash the same JSON representation delivered by the existing record API. */
export const catalogRecordDigest=(record:unknown)=>jsonDigest(JSON.parse(JSON.stringify(record)));
export function catalogMutationData(body:Record<string,unknown>){const {expectedRecordDigest:_,...data}=body;return data;}

type CatalogMutation = {request:Request;capability:string;response:'record'|'no-content'};

/** Record the exact native response in the same transaction as the catalog
 * insertion. Ordinary UI calls keep their existing transaction behaviour. */
export async function withCatalogCreate<T>(
  request:Request,capability:string,apply:(transaction?:Transaction)=>Promise<T>,
):Promise<T>{
  const context=getVerifiedMcpWriteContext(request,capability);
  if(!context)return apply();
  return sequelize.transaction(async transaction=>{
    await beginMcpBusinessMutation(context,transaction);
    const result=await apply(transaction);
    if(!result)throw new HttpError(500,'The catalog creation did not return its saved record.');
    await recordMcpBusinessReceipt(context,{status:201,data:[result]},transaction);
    return result;
  });
}

/** Existing UI requests retain their API behaviour. A reviewed MCP mutation
 * supplies an exact record digest; lock and compare before changing that row. */
export async function withCatalogVersion<T>(model:ModelStatic<Model>,key:Identifier,body:Record<string,unknown>,apply:(transaction?:Transaction)=>Promise<T>,mutation?:CatalogMutation):Promise<T>{
  const context=mutation?getVerifiedMcpWriteContext(mutation.request,mutation.capability):undefined;
  if(!Object.prototype.hasOwnProperty.call(body,'expectedRecordDigest')){
    if(context)throw new HttpError(400,'A reviewed catalog record revision is required.');
    return apply();
  }
  const expected=body.expectedRecordDigest;
  if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected))throw new HttpError(400,'Use a valid catalog record revision.');
  return sequelize.transaction(async transaction=>{
    if(context)await beginMcpBusinessMutation(context,transaction);
    const current=await model.findByPk(key,{transaction,lock:transaction.LOCK.UPDATE});
    if(!current)throw new HttpError(404,'The catalog record no longer exists.');
    if(catalogRecordDigest(current.get({plain:true}))!==expected)throw new HttpError(409,'This catalog record changed. Review a fresh preview before applying the action.');
    const result=await apply(transaction);
    if(context&&mutation){
      if(!result)throw new HttpError(404,'The catalog record no longer exists.');
      await recordMcpBusinessReceipt(context,mutation.response==='no-content'
        ?{status:204,data:null}:{status:200,data:[result]},transaction);
    }
    return result;
  });
}
