jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn() } }));
import sequelize from '../../config/database';
import { experienceStaffFirstNames } from '../experienceStaffNames';
it('uses only the matching date/product counter team, including its manager; removes duplicate names', async () => {
  jest.mocked(sequelize.query).mockResolvedValue([{ first_name: 'Jamie' },{ first_name: ' Veronica ' },{ first_name: 'Jamie' }] as never);
  expect(await experienceStaffFirstNames(28,'2026-12-14')).toBe('Jamie, Veronica');
  expect(sequelize.query).toHaveBeenCalledWith(expect.stringContaining('counterUsers'),expect.objectContaining({ replacements: { date: '2026-12-14', product: 28 } }));
});
it('does not invent staff names or look up a different product/date', async () => {
  jest.mocked(sequelize.query).mockResolvedValue([] as never);
  expect(await experienceStaffFirstNames(28,'2026-12-14')).toBeNull();
  expect(await experienceStaffFirstNames(null,'2026-12-14')).toBeNull();
});
