import type {Request} from 'express';
import {Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import Currency from '../models/Currency.js';
import CurrencyExchangeRate from '../models/CurrencyExchangeRate.js';
import ProductPrice from '../models/ProductPrice.js';
import FinanceAccount from '../finance/models/FinanceAccount.js';
import {jsonDigest} from '../utils/canonicalJson.js';
import {getVerifiedMcpWriteContext} from './mcp/delegation.js';
import {beginMcpBusinessMutation,recordMcpBusinessReceipt} from './mcp/businessReceipts.js';

export const currencyRecordDigest=(currency:unknown)=>jsonDigest(JSON.parse(JSON.stringify(currency)));

async function deletionImpact(currency:Currency,transaction:Transaction){
  const rateHistory=await CurrencyExchangeRate.count({where:{currencyCode:currency.code},transaction});
  const financeAccounts=await FinanceAccount.count({where:{currency:currency.code},transaction});
  const productPrices=await ProductPrice.count({where:{currencyCode:currency.code},transaction});
  const record=currency.toJSON();
  const blockers=[...(currency.code==='PLN'?['PLN cannot be deleted.']:[]),
    ...(financeAccounts?[`${financeAccounts} finance account(s) use this currency.`]:[]),
    ...(productPrices?[`${productPrices} product price(s) use this currency.`]:[])];
  const source={currency:record,rateHistory,financeAccounts,productPrices};
  return {...source,sourceHash:currencyRecordDigest(source),canDelete:blockers.length===0,blockers,
    effects:[`Deletes ${rateHistory} saved exchange-rate history row(s) through the existing database cascade.`,
      'Existing finance accounts and product prices prevent deletion. No booking, payment or historical amount is converted.']};
}

export async function previewCurrencyDeletion(code:string){
  return sequelize.transaction({isolationLevel:Transaction.ISOLATION_LEVELS.REPEATABLE_READ},async transaction=>{
    const currency=await Currency.findByPk(code,{transaction});
    if(!currency)throw new HttpError(404,'Currency not found.');
    return deletionImpact(currency,transaction);
  });
}

/** Currency and rate history form one native business operation. A delegated
 * action also commits its encrypted receipt in that very same transaction. */
export async function mutateCurrency<T>(request:Request,action:'create'|'update'|'delete',code:string,
  apply:(currency:Currency|null,transaction:Transaction)=>Promise<T>):Promise<T>{
  const context=getVerifiedMcpWriteContext(request,'catalog.currencies.'+action);
  return sequelize.transaction(async transaction=>{
    if(context)await beginMcpBusinessMutation(context,transaction);
    const currency=action==='create'?null:await Currency.findByPk(code,{transaction,lock:transaction.LOCK.UPDATE});
    if(action!=='create'&&!currency)throw new HttpError(404,'Currency not found.');
    if(currency){
      const expected=request.body?.expectedRecordDigest;
      if(context||expected!==undefined){
        if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected))throw new HttpError(400,'A reviewed currency revision is required.');
        if(currencyRecordDigest(currency)!==expected)throw new HttpError(409,'This currency changed. Review a fresh preview before applying the action.');
      }
      if(action==='delete'&&context){
        const impact=await deletionImpact(currency,transaction);
        if(request.body?.expectedDeletionSourceHash!==impact.sourceHash)throw new HttpError(409,'The currency dependencies changed. Review a fresh deletion preview.');
        if(!impact.canDelete)throw new HttpError(409,impact.blockers.join(' '));
      }
    }
    const result=await apply(currency,transaction);
    if(context)await recordMcpBusinessReceipt(context,{status:action==='create'?201:action==='delete'?204:200,data:action==='delete'?null:result},transaction);
    return result;
  });
}
