import { Op, literal, type WhereOptions } from "sequelize";

/** A merged source remains an intact financial/audit record, but is not a second visit. */
export function excludeMergedBookings(where: WhereOptions = {}): WhereOptions {
  const source = where as Record<symbol, unknown>;
  const existing = source[Op.and];
  return {
    ...where,
    [Op.and]: [
      ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
      {
        id: {
          [Op.notIn]: literal("(SELECT source_booking_id FROM booking_merges)"),
        },
      },
    ],
  };
}
// For fixed, repository-owned SQL aliases only. Never pass request text here.
export const canonicalBookingSql = (alias: "b" | "booking") =>
  `NOT EXISTS (SELECT 1 FROM booking_merges merge_record WHERE merge_record.source_booking_id=${alias}.id)`;
