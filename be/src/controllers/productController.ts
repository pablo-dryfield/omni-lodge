import { Response } from 'express';
import { Op, type WhereOptions } from 'sequelize';
import { DataType } from 'sequelize-typescript';
import Product from '../models/Product.js';
import ProductAddon from '../models/ProductAddon.js';
import Addon from '../models/Addon.js';
import { ErrorWithMessage } from '../types/ErrorWithMessage.js';
import { toAddonConfig } from '../services/counterMetricUtils.js';
import type { ProductImage } from '../types/productMedia.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import HttpError from '../errors/HttpError.js';
import { getAllowedProductTypeIds, requireProductAccess, requireProductTypeAccess, scopeProductWhere } from '../services/productScopeService.js';
import { deleteProductMedia, uploadProductMedia } from '../services/storefrontMediaService.js';
import type { StorefrontBookingSection } from '../types/storefront.js';
import type { StorefrontProductConfig } from '../types/storefront.js';
import { validateMeetingPointPhoto } from '../services/productMeetingPointService.js';
import { verifyProductVideo } from '../services/productVideoAccess.js';
import { kickStorefrontCacheRefresh } from '../jobs/storefrontCacheRefresh.cron.js';

const DEFAULT_STOREFRONT_SECTION_ORDER: StorefrontBookingSection[] = [
  'date_time',
  'group_size',
  'contact_details',
  'addons',
];

const normalizeStorefrontSectionOrder = (value: unknown): StorefrontBookingSection[] => {
  const seen = new Set<StorefrontBookingSection>();
  const normalized = (Array.isArray(value) ? value : [])
    .filter((section): section is StorefrontBookingSection =>
      DEFAULT_STOREFRONT_SECTION_ORDER.includes(section as StorefrontBookingSection),
    )
    .filter((section) => {
      if (seen.has(section)) return false;
      seen.add(section);
      return true;
    });

  return [
    ...normalized,
    ...DEFAULT_STOREFRONT_SECTION_ORDER.filter((section) => !seen.has(section)),
  ];
};

const isDefaultStorefrontSectionOrder = (sections: StorefrontBookingSection[]): boolean =>
  sections.length === DEFAULT_STOREFRONT_SECTION_ORDER.length
  && sections.every((section, index) => section === DEFAULT_STOREFRONT_SECTION_ORDER[index]);

function buildProductColumns() {
  const attributes = Product.getAttributes();
  return Object.entries(attributes).map(([key, attribute]) => ({
    header: key.charAt(0).toUpperCase() + key.slice(1),
    accessorKey: key,
    type: attribute.type instanceof DataType.DATE ? 'date' : 'text',
  }));
}

function normalizeProductPayload(
  payload: Record<string, unknown>,
  options: { isCreate?: boolean } = {},
) {
  const normalized = { ...payload };

  if ('storefrontConfig' in normalized) {
    const config = normalized.storefrontConfig;
    if (config === null || Array.isArray(config) || typeof config !== 'object') {
      throw new HttpError(400, 'storefrontConfig must be a JSON object');
    }
    // Reject JSON numbers that JavaScript parsed as Infinity (e.g. 1e400),
    // rather than letting JSONB reject them or silently changing them to null.
    JSON.stringify(config, (_key, value: unknown) => {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new HttpError(400, 'storefrontConfig numbers must be finite');
      }
      return value;
    });
    const storefrontConfig = { ...(config as Record<string, unknown>) };
    validateMeetingPointPhoto((storefrontConfig as StorefrontProductConfig).content?.meetingPoint);
    if ('sectionOrder' in storefrontConfig) {
      const sectionOrder = normalizeStorefrontSectionOrder(storefrontConfig.sectionOrder);
      if (isDefaultStorefrontSectionOrder(sectionOrder)) delete storefrontConfig.sectionOrder;
      else storefrontConfig.sectionOrder = sectionOrder;
    }
    normalized.storefrontConfig = storefrontConfig;
  } else if (options.isCreate) {
    normalized.storefrontConfig = {};
  }

  if ('imageUrl' in normalized) {
    if (normalized.imageUrl !== null && typeof normalized.imageUrl !== 'string') {
      throw new Error('imageUrl must be a string or null');
    }
    if (typeof normalized.imageUrl === 'string') {
      normalized.imageUrl = normalized.imageUrl.trim() || null;
    }
  } else if (options.isCreate) {
    normalized.imageUrl = null;
  }

  if ('images' in normalized) {
    if (!Array.isArray(normalized.images)) {
      throw new Error('images must be an array');
    }
    normalized.images = normalized.images
      .map((image, index): ProductImage => {
        if (!image || typeof image !== 'object' || Array.isArray(image)) {
          throw new Error(`images[${index}] must be an object`);
        }
        const entry = image as Record<string, unknown>;
        const url = typeof entry.url === 'string' ? entry.url.trim() : '';
        const alt = typeof entry.alt === 'string' ? entry.alt.trim() : '';
        const order = Number(entry.order);
        if (!url) {
          throw new Error(`images[${index}].url is required`);
        }
        if (!Number.isInteger(order) || order < 1) {
          throw new Error(`images[${index}].order must be a positive integer`);
        }
        return { url, alt, order };
      })
      .sort((left, right) => left.order - right.order);
  } else if (options.isCreate) {
    normalized.images = [];
  }

  return normalized;
}

export const getAllProducts = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const allowedProductTypeIds = await getAllowedProductTypeIds(req);
    const format = (req.query.format ?? req.query.view ?? '').toString().toLowerCase();

    if (format === 'compact') {
      let where: WhereOptions = {};
      if ((req.query.active ?? '').toString().toLowerCase() === 'true') {
        where.status = { [Op.ne]: false };
      }
      where = scopeProductWhere(allowedProductTypeIds, where);

      const products = await Product.findAll({
        where,
        order: [['name', 'ASC']],
        include: [
          {
            model: ProductAddon,
            as: 'productAddons',
            include: [{ model: Addon, as: 'addon' }],
            required: false,
            separate: true,
            order: [['sortOrder', 'ASC']],
          },
        ],
      });

      const payload = products.map((product) => {
        const productAddons = (product as unknown as { productAddons?: ProductAddon[] }).productAddons ?? [];
        const allowedAddOns = productAddons
          .filter((record) => {
            const addon = record.addon as { isActive?: boolean; name?: string } | undefined;
            return addon?.isActive !== false;
          })
          .map((record, index) => {
            const addon = record.addon as { isActive?: boolean; name?: string } | undefined;
            return {
              ...toAddonConfig({
                addonId: record.addonId,
                name: addon?.name ?? `Addon ${record.addonId}`,
                maxPerAttendee: record.maxPerAttendee ?? null,
                sortOrder: record.sortOrder ?? index,
              }),
              priceOverride: record.priceOverride ?? null,
              storefrontConfig: record.storefrontConfig ?? {},
            };
          });

        return {
          id: product.id,
          name: product.name,
          status: product.status,
          productTypeId: product.productTypeId,
          price: product.price,
          storefrontConfig: product.storefrontConfig ?? {},
          allowedAddOns,
        };
      });

      res.status(200).json(payload);
      return;
    }

    const data = await Product.findAll({ where: scopeProductWhere(allowedProductTypeIds) });
    res.status(200).json([{ data, columns: buildProductColumns() }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};

export const getAllActiveProducts = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const allowed = await getAllowedProductTypeIds(req);
    const data = await Product.findAll({ where: scopeProductWhere(allowed, { status: true }) });
    res.status(200).json([{ data, columns: buildProductColumns() }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};

export const getProductById = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const data = await requireProductAccess(req, Number(id));

    if (!data) {
      res.status(404).json([{ message: 'Product not found' }]);
      return;
    }

    res.status(200).json([{ data, columns: buildProductColumns() }]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};

export const createProduct = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const payload = normalizeProductPayload(req.body, { isCreate: true });
    await requireProductTypeAccess(req, Number(payload.productTypeId));
    await verifyProductVideo(req, payload);
    const newProduct = await Product.create(payload);
    kickStorefrontCacheRefresh();
    res.status(201).json([newProduct]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};

export const updateProduct = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const current = await requireProductAccess(req, Number(id));
    const payload = normalizeProductPayload(req.body);
    if (payload.productTypeId !== undefined) await requireProductTypeAccess(req, Number(payload.productTypeId));
    await verifyProductVideo(req, payload, current?.storefrontConfig);
    const [updated] = await Product.update(payload, { where: { id } });

    if (!updated) {
      res.status(404).json([{ message: 'Product not found' }]);
      return;
    }

    const updatedProduct = await Product.findByPk(id);
    kickStorefrontCacheRefresh();
    res.status(200).json([updatedProduct]);
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};

export const deleteProduct = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    await requireProductAccess(req, Number(id));
    const deleted = await Product.destroy({ where: { id } });

    if (!deleted) {
      res.status(404).json([{ message: 'Product not found' }]);
      return;
    }

    kickStorefrontCacheRefresh();
    res.status(204).send();
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};

export const uploadProductImage = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const product = await requireProductAccess(req, Number(req.params.id));
    if (!req.file) {
      res.status(400).json([{ message: 'Choose an image to upload.' }]);
      return;
    }

    const image = await uploadProductMedia({
      productId: product.id,
      productName: product.name,
      file: req.file,
    });
    res.status(201).json({ image });
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};

export const removeProductImage = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const product = await requireProductAccess(req, Number(req.params.id));
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url) {
      res.status(400).json([{ message: 'Image URL is required.' }]);
      return;
    }

    await deleteProductMedia({ productId: product.id, url });
    res.status(204).send();
  } catch (error) {
    const errorMessage = (error as ErrorWithMessage).message;
    res.status(error instanceof HttpError ? error.status : 500).json([{ message: errorMessage }]);
  }
};
