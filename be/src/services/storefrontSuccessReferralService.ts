import { createHash } from 'node:crypto';
import type { Sequelize } from 'sequelize';
import HttpError from '../errors/HttpError.js';
import { successGroupFor, type ProductGroups } from '../utils/productGroups.js';

type Receipt = {
  id: number | string;
  items?: Array<{ productId: number; quantity: number }>;
};

const tokenHash = (token: unknown) =>
  typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
    ? createHash('sha256').update(token).digest('hex') : null;

// A checkout may already have copied a pending hash when the user turns off
// measurement. Invalidate the matching proof without reading or mutating an order.
export async function withdrawSuccessReferral(db: Sequelize, token: unknown): Promise<void> {
  const hash = tokenHash(token);
  if (!hash) return;
  await db.query(
    'UPDATE storefront_success_referrals SET click_token_hash = NULL WHERE click_token_hash = $hash AND child_order_id IS NULL',
    { bind: { hash } },
  );
}

// This is only an untrusted candidate. The paid-order join below is authoritative.
export function referralMetadata(value: unknown, attribution: Record<string, unknown> | null) {
  const hash = tokenHash(value);
  if (!hash || attribution?.utm_source !== 'success_page'
    || attribution.utm_medium !== 'internal' || attribution.utm_campaign !== 'post_booking'
    || attribution.ad_id || attribution.gclid || attribution.gbraid || attribution.wbraid) return {};
  return { successReferralHash: hash };
}

// Called only after the normal receipt confirmation check. No receipt credentials,
// client-supplied campaign identity, or personal details are written to this table.
export async function observeSuccessReferral(
  db: Sequelize, receipt: Receipt, config: ProductGroups, input: Record<string, unknown>,
): Promise<void> {
  const items = receipt.items ?? [];
  const group = successGroupFor(config, Math.max(1, ...items.map(item => Number(item.quantity) || 1)));
  const eligible = group?.productIds.filter(id => !items.some(item => Number(item.productId) === id));
  const click = input.action === 'click';
  const content = click && typeof input.content === 'string' ? input.content : '';
  const token = click ? tokenHash(input.token) : null;
  const targetId = Number(content.match(/-(\d+)$/)?.[1]);
  if (input.measurement !== true || !items.length || !group || !eligible?.length || group.key !== input.groupKey
    || (!click && input.action !== 'view')
    || (click && (!token || (content !== 'all_activities' && (!eligible.includes(targetId)
      || !/^[a-z0-9-]{1,255}$/.test(content)))))) {
    throw new HttpError(400, 'Invalid activity recommendation.');
  }

  await db.query(`
    INSERT INTO storefront_success_referrals AS r
      (parent_order_id, root_order_id, group_key, first_clicked_at, last_clicked_at, clicked_content, click_token_hash)
    SELECT parent.id, COALESCE(previous.root_order_id, parent.id), $groupKey,
      CASE WHEN $clicked THEN now() END, CASE WHEN $clicked THEN now() END, $content, $token
    FROM storefront_orders parent
    LEFT JOIN storefront_success_referrals previous ON previous.child_order_id = parent.id
    WHERE parent.id = $parentId AND parent.status = 'confirmed' AND parent.payment_status = 'paid'
      AND parent.order_source = 'storefront' AND parent.paid_at BETWEEN now() - interval '24 hours' AND now()
    ON CONFLICT (parent_order_id) DO UPDATE SET
      first_clicked_at = COALESCE(r.first_clicked_at, EXCLUDED.first_clicked_at),
      last_clicked_at = EXCLUDED.last_clicked_at,
      group_key = EXCLUDED.group_key, clicked_content = EXCLUDED.clicked_content,
      click_token_hash = EXCLUDED.click_token_hash
    WHERE r.child_order_id IS NULL AND EXCLUDED.first_clicked_at IS NOT NULL
  `, { bind: { parentId: receipt.id, groupKey: group.key, clicked: click, content: content || null, token } });
}

// Attach the next eligible purchase once. Webhook retries and receipt reloads are
// safe. Only the original order supplies acquisition values for Marketing.
export async function linkPaidSuccessReferral(
  db: Sequelize, order: { id: string | number; metadata?: Record<string, unknown> | null },
): Promise<void> {
  const hash = order.metadata?.successReferralHash;
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return;
  await db.query(`
    UPDATE storefront_success_referrals AS r
    SET child_order_id = child.id, converted_at = child.paid_at, click_token_hash = NULL
    FROM storefront_orders parent, storefront_orders child
    WHERE r.parent_order_id = parent.id AND r.click_token_hash = $hash
      AND r.first_clicked_at IS NOT NULL AND r.child_order_id IS NULL
      AND child.id = $orderId AND child.id <> parent.id AND child.id <> r.root_order_id
      AND child.metadata->>'successReferralHash' = $hash
      AND parent.order_source = 'storefront' AND child.order_source = 'storefront'
      AND parent.status = 'confirmed' AND parent.payment_status = 'paid'
      AND child.status = 'confirmed' AND child.payment_status = 'paid' AND child.total > 0
      AND child.currency = parent.currency
      AND lower(trim(child.customer_email)) = lower(trim(parent.customer_email))
      AND trim(parent.customer_email) <> ''
      AND parent.paid_at <= r.first_clicked_at
      AND child.created_at >= r.last_clicked_at
      AND child.paid_at BETWEEN r.last_clicked_at AND parent.paid_at + interval '24 hours'
      AND child.attribution->>'utm_source' = 'success_page'
      AND child.attribution->>'utm_medium' = 'internal'
      AND child.attribution->>'utm_campaign' = 'post_booking'
      AND child.attribution->>'utm_content' = r.clicked_content
      AND EXISTS (
        SELECT 1 FROM storefront_order_items ci WHERE ci.order_id = child.id
        AND (r.clicked_content = 'all_activities' OR ci.product_slug = r.clicked_content)
        AND NOT EXISTS (SELECT 1 FROM storefront_order_items pi
          WHERE pi.order_id = parent.id AND pi.product_id = ci.product_id)
      )
  `, { bind: { hash, orderId: order.id } });
}
