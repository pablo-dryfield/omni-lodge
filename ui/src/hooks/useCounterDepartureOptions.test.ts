import { act, renderHook, waitFor } from '@testing-library/react';
import axiosInstance from '../utils/axiosInstance';
import { useCounterDepartureOptions } from './useCounterDepartureOptions';

jest.mock('../utils/axiosInstance', () => ({ __esModule: true, default: { get: jest.fn() } }));
const get = axiosInstance.get as jest.Mock;
beforeEach(() => get.mockReset());

test('loads product/date-specific booking departures and reloads when the date changes', async () => {
  get.mockResolvedValueOnce({ data: { times: ['17:00', '19:30', '21:00'], timeZone: 'Europe/Warsaw' } })
    .mockResolvedValueOnce({ data: { times: ['17:00', '19:30'], timeZone: 'Europe/Warsaw' } });
  const { result, rerender } = renderHook(({ date }) => useCounterDepartureOptions(true, date, 32), { initialProps: { date: '2026-12-31' } });
  await waitFor(() => expect(result.current.times).toEqual(['17:00', '19:30', '21:00']));
  expect(get).toHaveBeenCalledWith('/counters/departure-options', expect.objectContaining({ params: { date: '2026-12-31', productId: 32 } }));
  rerender({ date: '2027-01-01' });
  await waitFor(() => expect(result.current.times).toEqual(['17:00', '19:30']));
});

test('ignores a slow response for the old product/date after switching context', async () => {
  let resolveOld!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ data: { times: ['20:00'], timeZone: 'Europe/Lisbon' } });
  const { result, rerender } = renderHook(({ product }) => useCounterDepartureOptions(true, '2026-12-31', product), { initialProps: { product: 32 } });
  rerender({ product: 7 });
  await waitFor(() => expect(result.current.times).toEqual(['20:00']));
  await act(async () => resolveOld({ data: { times: ['21:00'], timeZone: 'Europe/Warsaw' } }));
  expect(result.current.times).toEqual(['20:00']);
  expect(result.current.timeZone).toBe('Europe/Lisbon');
});

test('blocks setup with an honest error instead of using stale or guessed times', async () => {
  get.mockRejectedValue(new Error('Unavailable'));
  const { result } = renderHook(() => useCounterDepartureOptions(true, '2026-12-31', 32));
  await waitFor(() => expect(result.current.error).toContain('Unable to load'));
  expect(result.current.times).toEqual([]);
});
