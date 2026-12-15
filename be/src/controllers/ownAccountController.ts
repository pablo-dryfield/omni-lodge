import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { getOwnAccount, saveOwnAccount } from '../services/ownAccountService.js';

export async function readOwnAccount(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try { res.setHeader('Cache-Control', 'private, no-store'); res.json(await getOwnAccount(req.authContext!.id)); }
  catch (error) { next(error); }
}
export async function updateOwnAccount(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try { res.setHeader('Cache-Control', 'private, no-store'); res.json(await saveOwnAccount(req.authContext!.id, req.body, req.file)); }
  catch (error) { next(error); }
}
