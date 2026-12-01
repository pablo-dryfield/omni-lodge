export type CocktailGuestInput = {
  id: number;
  groupKey: string;
  partySize: number;
  attendedTotal: number;
  bookedCocktails: number;
  attendedCocktails: number;
};

const count = (value: number): number => Math.max(0, Math.round(Number(value) || 0));

/** Counter cocktail metrics classify guests, not purchased drink units.
 * Keep the original booking/add-on quantities intact, and allow separate
 * add-on-only purchases to upgrade existing guests without creating people.
 */
export function bookingCocktailGuestCounts(inputs: CocktailGuestInput[]): Map<number, { booked: number; attended: number }> {
  const result = new Map<number, { booked: number; attended: number }>();
  const groups = new Map<string, { booked: number; attended: number }>();
  for (const input of inputs) {
    const partySize = count(input.partySize);
    if (!partySize) continue;
    const attendedTotal = Math.min(partySize, count(input.attendedTotal));
    const booked = Math.min(partySize, count(input.bookedCocktails));
    const attended = Math.min(attendedTotal, count(input.attendedCocktails));
    result.set(input.id, { booked, attended });
    const available = groups.get(input.groupKey) ?? { booked: 0, attended: 0 };
    available.booked += partySize - booked;
    available.attended += attendedTotal - attended;
    groups.set(input.groupKey, available);
  }
  // Use stable booking order when several upgrades compete for the same guests.
  for (const input of [...inputs].filter(input => !count(input.partySize)).sort((a, b) => a.id - b.id)) {
    const available = groups.get(input.groupKey);
    // An unlinked add-on-only order has no known party limit. Preserve its
    // existing classification rather than assuming that no guest exists.
    if (!available) {
      result.set(input.id, { booked: count(input.bookedCocktails), attended: count(input.attendedCocktails) });
      continue;
    }
    const booked = Math.min(available.booked, count(input.bookedCocktails));
    const attended = Math.min(available.attended, count(input.attendedCocktails));
    result.set(input.id, { booked, attended });
    available.booked -= booked;
    available.attended -= attended;
  }
  return result;
}
