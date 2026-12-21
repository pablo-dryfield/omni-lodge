import { QueryTypes, type Transaction } from 'sequelize';
import database from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import {
  parseProductGroups, publicProductGroups, type ProductGroups, type ProductGroupSettings,
} from '../utils/productGroups.js';

export async function readProductGroups(transaction?: Transaction): Promise<ProductGroupSettings> {
  const [revision] = await database.query<ProductGroupSettings>(
    `SELECT version, groups, success_rules AS "successRules", default_group_key AS "defaultGroupKey",
            email_rules AS "emailRules", email_default_group_key AS "emailDefaultGroupKey",
            success_promotion_id AS "successPromotionId", email_promotion_id AS "emailPromotionId"
     FROM storefront_product_group_revisions ORDER BY version DESC LIMIT 1`,
    { type: QueryTypes.SELECT, ...(transaction ? { transaction } : {}) },
  );
  if (!revision) throw new Error('Missing product group configuration.');
  return parseProductGroups(revision);
}

export async function readPublicProductGroups(): Promise<ProductGroups> {
  const config = await readProductGroups();
  const ids = config.groups.filter(group => group.enabled).flatMap(group => group.productIds);
  const active = ids.length ? await database.query<{ id: number }>(
    'SELECT id FROM products WHERE status = TRUE AND id = ANY($1::integer[])',
    { bind: [ids], type: QueryTypes.SELECT },
  ) : [];
  return publicProductGroups(config, new Set(active.map(row => row.id)));
}

const conflict = () => new HttpError(409, 'Product groups have changed. Reload before saving again.');

export async function saveProductGroups(input: unknown, userId: number, canViewPromotions = false): Promise<ProductGroupSettings> {
  const submitted = parseProductGroups(input);
  return database.transaction(async transaction => {
    // Older editors may omit email settings, promotion assignments or both.
    // Revalidate inherited group references against the edited groups.
    const current = await readProductGroups(transaction);
    if (current.version !== submitted.version) throw conflict();
    const config = parseProductGroups(input, current);
    const changes = (['successPromotionId', 'emailPromotionId'] as const)
      .filter(field => config[field] !== current[field]).map(field => config[field]);
    if (changes.length && !canViewPromotions) {
      throw new HttpError(403, 'Promotion viewing permission is required to change these assignments.');
    }
    const promotionIds = [...new Set(changes.filter(id => id != null))];
    if (promotionIds.length) {
      const promotions = await database.query<{ id: number }>(
        "SELECT id FROM storefront_promotions WHERE id = ANY($1::integer[]) AND NOT jsonb_exists(COALESCE(metadata, '{}'::jsonb), 'cartFollowup') FOR KEY SHARE",
        { bind: [promotionIds], transaction, type: QueryTypes.SELECT },
      );
      if (promotions.length !== promotionIds.length) {
        throw new HttpError(400, 'Choose an existing, reusable promotion or turn the discount off.');
      }
    }
    const ids = [...new Set(config.groups.flatMap(group => group.productIds))];
    if (ids.length) {
      // Inactive products may be prepared in advance. Public reads filter them at request time.
      const existing = await database.query<{ id: number }>(
        'SELECT id FROM products WHERE id = ANY($1::integer[]) FOR KEY SHARE',
        { bind: [ids], transaction, type: QueryTypes.SELECT },
      );
      if (existing.length !== ids.length) {
        throw new HttpError(400, 'A selected product no longer exists. Remove it before saving.');
      }
    }

    // One immutable revision per save keeps the complete ordered membership, rules and actor together.
    // The unique version also covers concurrent saves that read the same latest version.
    const [saved] = await database.query<{ version: number }>(
      `INSERT INTO storefront_product_group_revisions
         (version, groups, success_rules, default_group_key, created_by, email_rules, email_default_group_key,
          success_promotion_id, email_promotion_id)
       SELECT $1::integer + 1, $2::jsonb, $3::jsonb, $4, $5, $6::jsonb, $7, $8, $9
       WHERE $1::integer = (SELECT MAX(version) FROM storefront_product_group_revisions)
       ON CONFLICT (version) DO NOTHING RETURNING version`,
      { bind: [config.version, JSON.stringify(config.groups), JSON.stringify(config.successRules),
        config.defaultGroupKey, userId, JSON.stringify(config.emailRules), config.emailDefaultGroupKey,
        config.successPromotionId, config.emailPromotionId],
        transaction, type: QueryTypes.SELECT },
    );
    if (!saved) throw conflict();
    return { ...config, version: saved.version };
  });
}
