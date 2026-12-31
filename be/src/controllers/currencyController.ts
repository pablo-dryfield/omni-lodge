import type { Request, Response } from 'express';
import { DataType } from 'sequelize-typescript';
import Currency from '../models/Currency.js';
import CurrencyExchangeRate from '../models/CurrencyExchangeRate.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import type {Transaction} from 'sequelize';
import HttpError from '../errors/HttpError.js';
import {mutateCurrency,previewCurrencyDeletion} from '../services/currencyMutationService.js';

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

const normalizeCode = (value: unknown): string => String(value ?? '').trim().toUpperCase();

const parseCurrencyPayload = (body: Record<string, unknown>) => {
  const code = normalizeCode(body.code);
  if (!CURRENCY_PATTERN.test(code)) {
    throw new Error('Currency code must be a three-letter ISO code.');
  }
  const name = String(body.name ?? code).trim().slice(0, 120) || code;
  const exchangeRateToPln = code === 'PLN' ? 1 : Number(body.exchangeRateToPln);
  if (!Number.isFinite(exchangeRateToPln) || exchangeRateToPln <= 0) {
    throw new Error('Exchange rate to PLN must be greater than zero.');
  }
  const isActive = body.isActive === undefined ? true : Boolean(body.isActive);
  return { code, name, exchangeRateToPln, isActive };
};

const buildColumns = () => {
  const attributes = Currency.getAttributes();
  return Object.entries(attributes).map(([key, attribute]) => ({
    header: key.charAt(0).toUpperCase() + key.slice(1),
    accessorKey: key,
    type: attribute.type instanceof DataType.DATE ? 'date' : 'text',
  }));
};

const actorId = (request: Request): number | null => {
  const value = Number((request as AuthenticatedRequest).authContext?.id);
  return Number.isInteger(value) && value > 0 ? value : null;
};

const recordExchangeRate = async (
  currency: Currency,
  request: Request,
  note?: string,
  transaction?:Transaction,
): Promise<void> => {
  await CurrencyExchangeRate.create({
    currencyCode: currency.code,
    exchangeRateToPln: Number(currency.exchangeRateToPln),
    effectiveAt: currency.lastRateUpdatedAt ?? new Date(),
    source: 'manual',
    note: note || null,
    createdBy: actorId(request),
  },transaction?{transaction}:{});
};

export const listCurrencies = async (_req: Request, res: Response): Promise<void> => {
  const data = await Currency.findAll({ order: [['code', 'ASC']] });
  res.json([{ data, columns: buildColumns() }]);
};

export const listCurrencyOptions = async (_req: Request, res: Response): Promise<void> => {
  const data = await Currency.findAll({
    where: { isActive: true },
    attributes: ['code', 'name', 'exchangeRateToPln', 'isActive', 'lastRateUpdatedAt'],
    order: [['code', 'ASC']],
  });
  res.json({ data });
};

export const createCurrency = async (req: Request, res: Response): Promise<void> => {
  try {
    const now = new Date();
    const payload = parseCurrencyPayload(req.body ?? {});
    const created=await mutateCurrency(req,'create',payload.code,async(_currency,transaction)=>{
      const currency=await Currency.create({...payload,lastRateUpdatedAt:now},{transaction});
      await recordExchangeRate(currency,req,'Initial rate',transaction);
      return currency;
    });
    res.status(201).json(created);
  } catch (error) {
    res.status(error instanceof HttpError?error.status:400).json({ message: (error as Error).message });
  }
};

export const updateCurrency = async (req: Request, res: Response): Promise<void> => {
  const code = normalizeCode(req.params.code);
  try {
    const updated=await mutateCurrency(req,'update',code,async(currency,transaction)=>{
      if(!currency)throw new HttpError(404,'Currency not found.');
      const payload = parseCurrencyPayload({ ...req.body, code });
      const previousRate = Number(currency.exchangeRateToPln);
      const nextRate = Number(payload.exchangeRateToPln);
      const rateChanged = previousRate.toFixed(6) !== nextRate.toFixed(6);
      await currency.update({
        name: payload.name,
        exchangeRateToPln: nextRate,
        isActive: payload.isActive,
        lastRateUpdatedAt: rateChanged ? new Date() : currency.lastRateUpdatedAt,
      },{transaction});
      if (rateChanged) {
        await recordExchangeRate(currency, req, String(req.body?.note ?? '').trim().slice(0, 1000),transaction);
      }
      return currency;
    });
    res.json(updated);
  } catch (error) {
    res.status(error instanceof HttpError?error.status:400).json({ message: (error as Error).message });
  }
};

export const deleteCurrency = async (req: Request, res: Response): Promise<void> => {
  const code = normalizeCode(req.params.code);
  if (code === 'PLN') {
    res.status(400).json({ message: 'PLN cannot be deleted.' });
    return;
  }
  try{
    await mutateCurrency(req,'delete',code,async(currency,transaction)=>{
      if(!currency)throw new HttpError(404,'Currency not found.');
      await currency.destroy({transaction});
      return null;
    });
    res.status(204).send();
  }catch(error){
    res.status(error instanceof HttpError?error.status:500).json({message:(error as Error).message});
  }
};

export const currencyDeletionPreview=async(req:Request,res:Response):Promise<void>=>{
  try{res.json(await previewCurrencyDeletion(normalizeCode(req.params.code)));}
  catch(error){res.status(error instanceof HttpError?error.status:500).json({message:(error as Error).message});}
};

export const listCurrencyExchangeRateHistory = async (req: Request, res: Response): Promise<void> => {
  const code = normalizeCode(req.params.code);
  const parsePage=(value:unknown,fallback:number,min:number,max:number)=>{
    if(value===undefined)return fallback;
    if(typeof value!=='string'||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)throw new HttpError(400,'Use a valid currency history page.');
    return Number(value);
  };
  try{
    const limit=parsePage(req.query.limit,200,1,200),offset=parsePage(req.query.offset,0,0,1000000);
    const rows = await CurrencyExchangeRate.findAll({
      where: { currencyCode: code },
      order: [['effectiveAt', 'DESC'], ['id', 'DESC']],
      limit:limit+1,offset,
    });
    const hasMore=rows.length>limit;
    res.json({data:rows.slice(0,limit),limit,offset,hasMore,nextOffset:hasMore?offset+limit:null});
  }catch(error){res.status(error instanceof HttpError?error.status:500).json({message:(error as Error).message});}
};
