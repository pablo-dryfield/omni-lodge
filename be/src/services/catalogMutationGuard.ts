import type {Identifier,Model,ModelStatic,Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import {jsonDigest} from '../utils/canonicalJson.js';

/** Hash the same JSON representation delivered by the existing record API. */
export const catalogRecordDigest=(record:unknown)=>jsonDigest(JSON.parse(JSON.stringify(record)));
export function catalogMutationData(body:Record<string,unknown>){const {expectedRecordDigest:_,...data}=body;return data;}

/** Existing UI requests retain their API behaviour. A reviewed MCP mutation
 * supplies an exact record digest; lock and compare before changing that row. */
export async function withCatalogVersion<T>(model:ModelStatic<Model>,key:Identifier,body:Record<string,unknown>,apply:(transaction?:Transaction)=>Promise<T>):Promise<T>{
  if(!Object.prototype.hasOwnProperty.call(body,'expectedRecordDigest'))return apply();
  const expected=body.expectedRecordDigest;
  if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected))throw new HttpError(400,'Use a valid catalog record revision.');
  return sequelize.transaction(async transaction=>{
    const current=await model.findByPk(key,{transaction,lock:transaction.LOCK.UPDATE});
    if(!current)throw new HttpError(404,'The catalog record no longer exists.');
    if(catalogRecordDigest(current.get({plain:true}))!==expected)throw new HttpError(409,'This catalog record changed. Review a fresh preview before applying the action.');
    return apply(transaction);
  });
}
