import type { Request, Response } from 'express';
import { DataType } from 'sequelize-typescript';

import Addon from '../models/Addon.js';
import { toAddonConfig } from '../services/counterMetricUtils.js';
import { ErrorWithMessage } from '../types/ErrorWithMessage.js';
import HttpError from '../errors/HttpError.js';
import {withCatalogCreate,withCatalogVersion} from '../services/catalogMutationGuard.js';

const buildAddonColumns = () => {
  const attributes = Addon.getAttributes();
  return Object.entries(attributes).map(([key, attribute]) => ({
    header: key.charAt(0).toUpperCase() + key.slice(1),
    accessorKey: key,
    type: attribute.type instanceof DataType.DATE ? 'date' : 'text',
  }));
};

const resolveFormat = (req: Request): string => {
  const raw = (req.query.format ?? req.query.view ?? '').toString().toLowerCase();
  return raw;
};

const normalizeNullableText = (value: unknown): string | null =>
  typeof value === 'string' ? value.trim() || null : null;

export const listAddons = async (req: Request, res: Response): Promise<void> => {
  try {
    const format = resolveFormat(req);

    if (format === 'table') {
      const data = await Addon.findAll({ order: [['name', 'ASC']] });
      res.status(200).json([{ data, columns: buildAddonColumns() }]);
      return;
    }

    const where: Record<string, unknown> = {};
    if ((req.query.active ?? '').toString().toLowerCase() === 'true') {
      where.isActive = true;
    }

    const addons = await Addon.findAll({ where, order: [['name', 'ASC']] });
    const payload = addons.map((addon, index) => ({
      ...toAddonConfig({
        addonId: addon.id,
        name: addon.name,
        maxPerAttendee: null,
        sortOrder: index,
      }),
      basePrice: addon.basePrice != null ? Number(addon.basePrice) : null,
      taxRate: addon.taxRate != null ? Number(addon.taxRate) : null,
      description: addon.description ?? null,
      imageUrl: addon.imageUrl ?? null,
      isActive: addon.isActive,
    }));

    res.status(200).json(payload);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json([{ message: errorMessage }]);
  }
};

export const getAddonById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const addon = await Addon.findByPk(id);

    if (!addon) {
      res.status(404).json([{ message: 'Addon not found' }]);
      return;
    }

    res.status(200).json([{ data: addon, columns: buildAddonColumns() }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(500).json([{ message: errorMessage }]);
  }
};

export const createAddon = async (req: Request, res: Response): Promise<void> => {
  try {
    const payload = {
      name: req.body.name,
      description: normalizeNullableText(req.body.description),
      imageUrl: normalizeNullableText(req.body.imageUrl),
      basePrice: req.body.basePrice ?? null,
      taxRate: req.body.taxRate ?? null,
      isActive: req.body.isActive ?? true,
    };

    const created = await withCatalogCreate(req,'catalog.addons.create',transaction=>Addon.create(payload,transaction?{transaction}:{}));
    res.status(201).json([created]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};

export const updateAddon = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const payload: Record<string, unknown> = {};
    const hasField = (field: string): boolean =>
      Object.prototype.hasOwnProperty.call(req.body, field);

    if (hasField('name')) payload.name = req.body.name;
    if (hasField('description')) {
      payload.description = normalizeNullableText(req.body.description);
    }
    if (hasField('imageUrl')) payload.imageUrl = normalizeNullableText(req.body.imageUrl);
    if (hasField('basePrice')) payload.basePrice = req.body.basePrice ?? null;
    if (hasField('taxRate')) payload.taxRate = req.body.taxRate ?? null;
    if (hasField('isActive')) payload.isActive = req.body.isActive ?? true;

    const addon=await withCatalogVersion(Addon,id,req.body,async transaction=>{
      const options=transaction?{transaction}:{};
      const [updated]=await Addon.update(payload,{where:{id},...options});
      return updated?Addon.findByPk(id,options):null;
    },{request:req,capability:'catalog.addons.update',response:'record'});
    if (!addon) {
      res.status(404).json([{ message: 'Addon not found' }]);
      return;
    }

    res.status(200).json([addon]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};

export const deleteAddon = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const deleted = await withCatalogVersion(Addon,id,req.body??{},transaction=>Addon.destroy({where:{id},...(transaction?{transaction}:{})}),{request:req,capability:'catalog.addons.delete',response:'no-content'});

    if (!deleted) {
      res.status(404).json([{ message: 'Addon not found' }]);
      return;
    }

    res.status(204).send();
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError?error.status:500).json([{ message: errorMessage }]);
  }
};
