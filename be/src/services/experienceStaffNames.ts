import { QueryTypes } from 'sequelize';
import sequelize from '../config/database.js';

/** Counter staff are the people recorded as working that experience, not the entire roster. */
export async function experienceStaffFirstNames(productId: unknown, experienceDate: unknown): Promise<string | null> {
  if (!Number.isSafeInteger(Number(productId)) || Number(productId) <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(experienceDate))) return null;
  const people = await sequelize.query<{ first_name: string }>(`WITH matching AS (
    SELECT c.id,c."userId" FROM counters c WHERE c.date=CAST(:date AS date)
    AND (c.product_id=:product OR EXISTS(SELECT 1 FROM "counterProducts" p WHERE p."counterId"=c.id AND p."productId"=:product))
  ), team AS (SELECT "userId" user_id FROM matching UNION SELECT cu.user_id FROM "counterUsers" cu JOIN matching m ON m.id=cu.counter_id)
  SELECT u."firstName" first_name FROM users u JOIN team t ON t.user_id=u.id ORDER BY u."firstName",u.id`,
  { type: QueryTypes.SELECT, replacements: { date: String(experienceDate), product: Number(productId) } });
  const names = [...new Set(people.map(p => p.first_name?.trim().replace(/\s+/g, ' ')).filter(Boolean))];
  return names.length ? names.join(', ') : null;
}
