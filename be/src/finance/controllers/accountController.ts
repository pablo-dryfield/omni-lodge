import { Request, Response } from 'express';
import FinanceAccount from '../models/FinanceAccount.js';
import { ErrorWithMessage } from '../../types/ErrorWithMessage.js';
import { financeDirectoryMutationHandler } from '../services/directoryMutationService.js';

export const listAccounts = async (req: Request, res: Response): Promise<void> => {
  try {
    const onlyActive = (req.query.active ?? '').toString().toLowerCase() === 'true';
    const accounts = await FinanceAccount.findAll({
      where: onlyActive ? { isActive: true } : undefined,
      order: [['name', 'ASC']],
    });
    res.status(200).json(accounts);
  } catch (error) {
    const message = (error as ErrorWithMessage).message;
    res.status(500).json([{ message }]);
  }
};

export const getAccount = async (req: Request, res: Response): Promise<void> => {
  try {
    const account = await FinanceAccount.findByPk(req.params.id);
    if (!account) {
      res.status(404).json([{ message: 'Account not found' }]);
      return;
    }
    res.status(200).json(account);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

const directory = { resource: 'accounts' as const, entity: 'finance_account', label: 'Account', model: FinanceAccount };

export const createAccount = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'create')(req, res);
};
export const updateAccount = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'update')(req, res);
};
export const deleteAccount = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'delete')(req, res);
};
