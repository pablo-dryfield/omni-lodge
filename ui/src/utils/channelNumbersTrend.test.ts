import type { ChannelNumbersDetailEntry } from '../types/channelNumbers/ChannelNumbersSummary';
import { aggregateChannelNumbersTrendEntries, groupChannelNumbersTrendEntries } from './channelNumbersTrend';

const entry = (
  overrides: Partial<ChannelNumbersDetailEntry>,
): ChannelNumbersDetailEntry => ({
  counterId: 1,
  counterDate: '2026-08-01',
  channelId: 2,
  channelName: 'Test channel',
  productId: 3,
  productName: 'Pub Crawl',
  addonKey: null,
  addonName: null,
  bookedBefore: 8,
  bookedAfter: 1,
  attended: 7,
  nonShow: 2,
  value: 999,
  note: null,
  ...overrides,
});

describe('groupChannelNumbersTrendEntries', () => {
  it('matches monthly summary aggregation instead of adding nightly clamped no-shows', () => {
    const rows = [entry({ counterDate: '2025-11-01', bookedBefore: 10, bookedAfter: 0, attended: 8, nonShow: 2 }),
      entry({ counterId: 2, counterDate: '2025-11-02', bookedBefore: 5, bookedAfter: 0, attended: 8, nonShow: 0 })];
    expect(aggregateChannelNumbersTrendEntries(rows, 'month')).toEqual([expect.objectContaining({ counterDate: '2025-11-01', bookedBefore: 15, attended: 16, nonShow: 0 })]);
  });

  it('keeps products, channels and calendar periods separate when clamping', () => {
    const rows = [entry({ counterDate: '2025-11-30' }), entry({ counterDate: '2025-12-01' }),
      entry({ channelId: 5, counterDate: '2025-11-30' }), entry({ productId: 99, counterDate: '2025-11-30' })];
    expect(aggregateChannelNumbersTrendEntries(rows, 'month')).toHaveLength(4);
    expect(aggregateChannelNumbersTrendEntries(rows, 'year')).toHaveLength(3);
  });

  it('groups fixed seven-day weeks within each year and retains leap-year boundaries', () => {
    const rows = ['2024-01-07', '2024-01-08', '2024-12-31', '2025-01-01'].map(counterDate => entry({ counterDate }));
    expect(aggregateChannelNumbersTrendEntries(rows, 'week').map(r => r.counterDate)).toEqual(['2024-01-01', '2024-01-08', '2024-12-30', '2025-01-01']);
  });

  it('derives attendee and no-show chart values from one people bucket', () => {
    const groups = groupChannelNumbersTrendEntries([entry({})]);

    expect(groups.attendees).toHaveLength(1);
    expect(groups.attendees[0].value).toBe(7);
    expect(groups.noShows).toHaveLength(1);
    expect(groups.noShows[0].value).toBe(2);
    expect(groups.addonAttendees).toEqual([]);
    expect(groups.addonNoShows).toEqual([]);
  });

  it('keeps add-on buckets separate while reusing the same source entry', () => {
    const groups = groupChannelNumbersTrendEntries([
      entry({ addonKey: 'cocktails', addonName: 'Cocktails', attended: 4, nonShow: 1 }),
    ]);

    expect(groups.addonAttendees[0]).toMatchObject({ addonKey: 'cocktails', value: 4 });
    expect(groups.addonNoShows[0]).toMatchObject({ addonKey: 'cocktails', value: 1 });
    expect(groups.attendees).toEqual([]);
    expect(groups.noShows).toEqual([]);
  });

  it.each(['Photos', 'T-Shirt', 'tshirt package'])(
    'excludes %s from both add-on chart groups',
    (addonName) => {
      const groups = groupChannelNumbersTrendEntries([
        entry({ addonKey: 'excluded-addon', addonName, attended: 4, nonShow: 1 }),
      ]);

      expect(groups.addonAttendees).toEqual([]);
      expect(groups.addonNoShows).toEqual([]);
    },
  );
});
