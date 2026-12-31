import { Request, Response } from 'express';
import FinanceBudget from '../models/FinanceBudget.js';
import { financeDirectoryMutationHandler } from '../services/directoryMutationService.js';

const definition = { resource: 'budgets' as const, label: 'Budget', entity: 'finance_budget', model: FinanceBudget };

export const listBudgets = async (req: Request, res: Response): Promise<void> => {
  try {
    const period = req.query.period?.toString();
    const budgets = await FinanceBudget.findAll({
      where: period ? { period } : undefined,
      order: [
        ['period', 'DESC'],
        ['categoryId', 'ASC'],
      ],
    });
    res.status(200).json(budgets);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

export const getBudget = async (req: Request, res: Response): Promise<void> => {
  try {
    const budget = await FinanceBudget.findByPk(req.params.id);
    if (!budget) {
      res.status(404).json([{ message: 'Budget not found' }]);
      return;
    }
    res.status(200).json(budget);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

export const createBudget = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(definition, 'create')(req, res);
};

export const updateBudget = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(definition, 'update')(req, res);
};

export const deleteBudget = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(definition, 'delete')(req, res);
};

