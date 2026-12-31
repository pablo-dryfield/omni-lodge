import { Request, Response } from 'express';
import { DataType } from 'sequelize-typescript';

import PaymentMethod from '../models/PaymentMethod.js';
import { ErrorWithMessage } from '../types/ErrorWithMessage.js';
import HttpError from '../errors/HttpError.js';
import {withCatalogCreate,withCatalogVersion} from '../services/catalogMutationGuard.js';

const buildPaymentMethodColumns = () => {
  const attributes = PaymentMethod.getAttributes();
  return Object.entries(attributes).map(([key, attribute]) => ({
    header: key.charAt(0).toUpperCase() + key.slice(1),
    accessorKey: key,
    type: attribute.type instanceof DataType.DATE ? 'date' : 'text',
  }));
};

export const getAllPaymentMethods = async (req: Request, res: Response): Promise<void> => {
  try {
    const data = await PaymentMethod.findAll({ order: [['name', 'ASC']] });
    res.status(200).json([{ data, columns: buildPaymentMethodColumns() }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(500).json([{ message: errorMessage }]);
  }
};

export const getPaymentMethodById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const data = await PaymentMethod.findByPk(id);

    if (!data) {
      res.status(404).json([{ message: 'Payment method not found' }]);
      return;
    }

    res.status(200).json([{ data, columns: buildPaymentMethodColumns() }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(500).json([{ message: errorMessage }]);
  }
};

export const createPaymentMethod = async (req: Request, res: Response): Promise<void> => {
  try {
    const created = await withCatalogCreate(req,'catalog.payment_methods.create',transaction=>PaymentMethod.create({
      name: req.body.name,
      description: req.body.description ?? null,
    },transaction?{transaction}:{}));
    res.status(201).json([created]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};

export const updatePaymentMethod = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const data=await withCatalogVersion(PaymentMethod,id,req.body,async transaction=>{
    const options=transaction?{transaction}:{};
    const [updated] = await PaymentMethod.update(
      {
        name: req.body.name,
        description: req.body.description ?? null,
      },
      { where: { id },...options },
    );
    return updated?PaymentMethod.findByPk(id,options):null;
    },{request:req,capability:'catalog.payment_methods.update',response:'record'});
    if (!data) {
      res.status(404).json([{ message: 'Payment method not found' }]);
      return;
    }

    res.status(200).json([data]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};

export const deletePaymentMethod = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const deleted = await withCatalogVersion(PaymentMethod,id,req.body??{},transaction=>PaymentMethod.destroy({where:{id},...(transaction?{transaction}:{})}),{request:req,capability:'catalog.payment_methods.delete',response:'no-content'});

    if (!deleted) {
      res.status(404).json([{ message: 'Payment method not found' }]);
      return;
    }

    res.status(204).send();
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};

