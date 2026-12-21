import { QueryTypes } from 'sequelize';
import sequelize from '../../config/database.js';

/** Old internal IDs and exact platform ticket references remain scanner aliases after a merge. */
export async function mergedBookingSearchIds(search: string): Promise<number[]> {
  const parsed = Number(search.replace(/^#/, ''));
  const id = /^#?\d+$/.test(search) && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  const rows = await sequelize.query<{ id: string }>(`WITH RECURSIVE aliases(id,depth,path) AS (
    SELECT b.id,0,ARRAY[b.id] FROM bookings b
    WHERE (b.id=:id OR lower(b.platform_booking_id)=lower(:reference))
      AND EXISTS(SELECT 1 FROM booking_merges m WHERE m.source_booking_id=b.id)
    UNION ALL SELECT m.primary_booking_id,a.depth+1,a.path||m.primary_booking_id
      FROM aliases a JOIN booking_merges m ON m.source_booking_id=a.id
      WHERE a.depth<32 AND NOT m.primary_booking_id=ANY(a.path)
    ) SELECT DISTINCT id FROM aliases a WHERE NOT EXISTS(SELECT 1 FROM booking_merges m WHERE m.source_booking_id=a.id)`,
  { replacements: { id, reference: search.trim() }, type: QueryTypes.SELECT });
  return rows.map(row => Number(row.id));
}

export async function mergedBookingMemberIds(id: number): Promise<number[]> {
  const rows = await sequelize.query<{ id: string }>(`WITH RECURSIVE members(id,depth,path) AS (
    SELECT CAST(:id AS bigint),0,ARRAY[CAST(:id AS bigint)]
    UNION ALL SELECT m.source_booking_id,a.depth+1,a.path||m.source_booking_id
      FROM members a JOIN booking_merges m ON m.primary_booking_id=a.id
      WHERE a.depth<32 AND NOT m.source_booking_id=ANY(a.path)
    ) SELECT DISTINCT id FROM members`, { replacements: { id }, type: QueryTypes.SELECT });
  return rows.map(row => Number(row.id));
}
