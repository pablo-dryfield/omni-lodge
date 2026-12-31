import { Request, Response } from 'express';
import { DataType } from 'sequelize-typescript';
import ProductType from '../models/ProductType.js';
import { ErrorWithMessage } from '../types/ErrorWithMessage.js';
import HttpError from '../errors/HttpError.js';
import {withCatalogCreate,withCatalogVersion,catalogMutationData} from '../services/catalogMutationGuard.js';

// Get All ProductTypes
export const getAllProductTypes = async (req: Request, res: Response): Promise<void> => {
  try {
    const data = await ProductType.findAll();
    const attributes = ProductType.getAttributes();
    const columns = Object.entries(attributes)
      .map(([key, attribute]) => {
        return {
          header: key.charAt(0).toUpperCase() + key.slice(1),
          accessorKey: key,
          type: attribute.type instanceof DataType.DATE ? 'date' : 'text',
        };
      });
    res.status(200).json([{ data, columns }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(500).json([{ message: errorMessage }]);
  }
};

// Get ProductType by ID
export const getProductTypeById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const data = await ProductType.findByPk(id);
    const attributes = ProductType.getAttributes();
    const columns = Object.entries(attributes)
      .map(([key, attribute]) => {
        return {
          header: key.charAt(0).toUpperCase() + key.slice(1),
          accessorKey: key,
          type: attribute.type instanceof DataType.DATE ? 'date' : 'text',
        };
      });
    if (!data) {
      res.status(404).json([{ message: 'ProductType not found' }]);
      return;
    }
    res.status(200).json([{ data, columns }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(500).json([{ message: errorMessage }]);
  }
};

// Create New ProductType
export const createProductType = async (req: Request, res: Response): Promise<void> => {
  try {
    const newProductType = await withCatalogCreate(req,'catalog.product_types.create',transaction=>ProductType.create(req.body,transaction?{transaction}:{}));
    res.status(201).json([newProductType]);
  } catch (error) {
    const e = error as ErrorWithMessage;
    res.status(error instanceof HttpError?error.status:500).json([{ message: e.message }]);
  }
};

// Update ProductType
export const updateProductType = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const updatedProductType=await withCatalogVersion(ProductType,id,req.body,async transaction=>{
      const options=transaction?{transaction}:{};
      const [updated]=await ProductType.update(catalogMutationData(req.body),{where:{id},...options});
      return updated?ProductType.findByPk(id,options):null;
    },{request:req,capability:'catalog.product_types.update',response:'record'});
    if (!updatedProductType) {
      res.status(404).json([{ message: 'ProductType not found' }]);
      return;
    }

    res.status(200).json([updatedProductType]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};

// Delete ProductType
export const deleteProductType = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const deleted = await withCatalogVersion(ProductType,id,req.body??{},transaction=>ProductType.destroy({where:{id},...(transaction?{transaction}:{})}),{request:req,capability:'catalog.product_types.delete',response:'no-content'});

    if (!deleted) {
      res.status(404).json([{ message: 'ProductType not found' }]);
      return;
    }

    res.status(204).send(); // Properly using send() for a 204 response
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};
