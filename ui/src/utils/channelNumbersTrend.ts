import type { ChannelNumbersDetailEntry } from '../types/channelNumbers/ChannelNumbersSummary';
import dayjs from 'dayjs';

/** Use the same channel/product period aggregation as the summary table before clamping no-shows. */
export const aggregateChannelNumbersTrendEntries = (
  entries: ChannelNumbersDetailEntry[], granularity: 'year' | 'month' | 'week',
): ChannelNumbersDetailEntry[] => {
  const buckets = new Map<string, ChannelNumbersDetailEntry>();
  entries.forEach(entry => {
    const date = dayjs(entry.counterDate);
    const yearStart = date.startOf('year');
    const anchor = granularity === 'year' ? yearStart : granularity === 'month' ? date.startOf('month')
      : yearStart.add(Math.floor(date.diff(yearStart, 'day') / 7) * 7, 'day');
    const counterDate = anchor.format('YYYY-MM-DD');
    const key = `${counterDate}|${entry.productId}|${entry.channelId}|${entry.addonKey}`;
    const bucket = buckets.get(key) ?? { ...entry, counterDate, bookedBefore: 0, bookedAfter: 0, attended: 0, nonShow: 0, value: 0 };
    bucket.bookedBefore += entry.bookedBefore;
    bucket.bookedAfter += entry.bookedAfter;
    bucket.attended += entry.attended;
    bucket.nonShow = Math.max(0, bucket.bookedBefore + bucket.bookedAfter - bucket.attended);
    bucket.value = bucket.attended;
    buckets.set(key, bucket);
  });
  return [...buckets.values()];
};

export type ChannelNumbersTrendEntryGroups = {
  attendees: ChannelNumbersDetailEntry[];
  addonAttendees: ChannelNumbersDetailEntry[];
  noShows: ChannelNumbersDetailEntry[];
  addonNoShows: ChannelNumbersDetailEntry[];
};

export const isExcludedChannelNumbersTrendAddonName = (value?: string | null): boolean => {
  const normalized = (value ?? '').trim().toLowerCase();
  return normalized.includes('photo') || normalized.includes('t-shirt') || normalized.includes('tshirt');
};

/**
 * The bootstrap returns each counter/channel bucket once with both attendance values.
 * Derive the chart-specific views locally so changing a chart does not make API requests.
 */
export const groupChannelNumbersTrendEntries = (
  entries: ChannelNumbersDetailEntry[],
): ChannelNumbersTrendEntryGroups => {
  const attendees: ChannelNumbersDetailEntry[] = [];
  const addonAttendees: ChannelNumbersDetailEntry[] = [];
  const noShows: ChannelNumbersDetailEntry[] = [];
  const addonNoShows: ChannelNumbersDetailEntry[] = [];

  entries.forEach((entry) => {
    const isAddon = entry.addonKey !== null;
    if (isAddon && isExcludedChannelNumbersTrendAddonName(entry.addonName)) {
      return;
    }
    const attendedEntry = { ...entry, value: entry.attended };
    const noShowEntry = { ...entry, value: entry.nonShow };

    if (isAddon) {
      addonAttendees.push(attendedEntry);
      addonNoShows.push(noShowEntry);
      return;
    }

    attendees.push(attendedEntry);
    noShows.push(noShowEntry);
  });

  return { attendees, addonAttendees, noShows, addonNoShows };
};
