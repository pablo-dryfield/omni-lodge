import { Request, Response } from 'express';
import { Op } from 'sequelize';
import FinanceClient from '../models/FinanceClient.js';
import { financeDirectoryMutationHandler } from '../services/directoryMutationService.js';

export const listClients = async (req: Request, res: Response): Promise<void> => {
  try {
    const onlyActive = (req.query.active ?? '').toString().toLowerCase() === 'true';
    const clients = await FinanceClient.findAll({
      where: onlyActive ? { isActive: true } : undefined,
      order: [['name', 'ASC']],
    });
    res.status(200).json(clients);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

export const searchClients = async (req: Request, res: Response): Promise<void> => {
  try {
    const query = req.query.q?.toString() ?? '';
    const clients = await FinanceClient.findAll({
      where: {
        name: { [Op.iLike]: `%${query}%` },
      },
      order: [['name', 'ASC']],
      limit: 25,
    });
    res.status(200).json(clients);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

export const getClient = async (req: Request, res: Response): Promise<void> => {
  try {
    const client = await FinanceClient.findByPk(req.params.id);
    if (!client) {
      res.status(404).json([{ message: 'Client not found' }]);
      return;
    }
    res.status(200).json(client);
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

const directory = { resource: 'clients' as const, entity: 'finance_client', label: 'Client', model: FinanceClient };

export const createClient = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'create')(req, res);
};
export const updateClient = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'update')(req, res);
};
export const deleteClient = async (req: Request, res: Response): Promise<void> => {
  await financeDirectoryMutationHandler(directory, 'delete')(req, res);
};
