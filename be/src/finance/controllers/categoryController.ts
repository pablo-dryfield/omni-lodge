import { Request, Response } from 'express';
import { Op } from 'sequelize';
import FinanceCategory from '../models/FinanceCategory.js';
import { financeDirectoryMutationHandler } from '../services/directoryMutationService.js';

export const listCategories = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = req.query.kind?.toString();
    const onlyActive = (req.query.active ?? '').toString().toLowerCase() === 'true';
    const categories = await FinanceCategory.findAll({
      where: {
        ...(kind ? { kind } : {}),
        ...(onlyActive ? { isActive: true } : {}),
      },
      order: [
        ['kind', 'ASC'],
        ['parentId', 'ASC'],
        ['name', 'ASC'],
      ],
    });
    res.status(200).json(categories);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

export const searchCategories = async (req: Request, res: Response): Promise<void> => {
  try {
    const query = req.query.q?.toString() ?? '';
    const categories = await FinanceCategory.findAll({
      where: {
        name: { [Op.iLike]: `%${query}%` },
      },
      order: [['name', 'ASC']],
      limit: 25,
    });
    res.status(200).json(categories);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

export const getCategory = async (req: Request, res: Response): Promise<void> => {
  try {
    const category = await FinanceCategory.findByPk(req.params.id);
    if (!category) {
      res.status(404).json([{ message: 'Category not found' }]);
      return;
    }
    res.status(200).json(category);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

const directory = { resource: 'categories' as const, entity: 'finance_category', label: 'Category', model: FinanceCategory };

export const createCategory = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'create')(req, res);
};
export const updateCategory = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'update')(req, res);
};
export const deleteCategory = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'delete')(req, res);
};
