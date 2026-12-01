import { bookingCocktailGuestCounts, type CocktailGuestInput } from '../bookingCocktailGuestCounts';

const booking = (overrides: Partial<CocktailGuestInput> = {}): CocktailGuestInput => ({
  id: 1, groupKey: 'ecwid|guest@example.test', partySize: 1, attendedTotal: 1,
  bookedCocktails: 2, attendedCocktails: 1, ...overrides,
});

it.each([0, 1, 2, 20])('never creates more cocktail guests than the party (%i purchased)', quantity => {
  const input = booking({ bookedCocktails: quantity, attendedCocktails: quantity });
  const original = { ...input };
  expect(bookingCocktailGuestCounts([input]).get(1)).toEqual({ booked: Math.min(quantity, 1), attended: Math.min(quantity, 1) });
  expect(input).toEqual(original);
});

it('keeps real cocktail no-shows without counting surplus purchases as missing people', () => {
  expect(bookingCocktailGuestCounts([booking({ partySize: 3, attendedTotal: 1, bookedCocktails: 5 })]).get(1))
    .toEqual({ booked: 3, attended: 1 });
});

it('caps an overpurchase on its own booking without consuming another booking’s normal guests', () => {
  const result = bookingCocktailGuestCounts([booking(), booking({ id: 2, partySize: 4, attendedTotal: 4, bookedCocktails: 0, attendedCocktails: 0 })]);
  expect([...result.values()]).toEqual([{ booked: 1, attended: 1 }, { booked: 0, attended: 0 }]);
});

it('supports separate cocktail upgrades, bounded by the matching customer and channel', () => {
  const base = booking({ partySize: 3, attendedTotal: 2, bookedCocktails: 1, attendedCocktails: 1 });
  const upgrade = booking({ id: 2, partySize: 0, attendedTotal: 0, bookedCocktails: 5, attendedCocktails: 5 });
  const unrelated = booking({ ...upgrade, id: 3, groupKey: 'other-channel|guest@example.test' });
  const result = bookingCocktailGuestCounts([upgrade, unrelated, base]);
  expect(result.get(1)).toEqual({ booked: 1, attended: 1 });
  expect(result.get(2)).toEqual({ booked: 2, attended: 1 });
  expect(result.get(3)).toEqual({ booked: 5, attended: 5 });
});

it('allocates competing upgrades consistently regardless of query order', () => {
  const base = booking({ bookedCocktails: 0, attendedCocktails: 0 });
  const upgrades = [2, 3].map(id => booking({ id, partySize: 0, attendedTotal: 0 }));
  for (const inputs of [[base, ...upgrades], [...upgrades].reverse().concat(base)]) {
    const result = bookingCocktailGuestCounts(inputs);
    expect(result.get(2)).toEqual({ booked: 1, attended: 1 });
    expect(result.get(3)).toEqual({ booked: 0, attended: 0 });
  }
});
