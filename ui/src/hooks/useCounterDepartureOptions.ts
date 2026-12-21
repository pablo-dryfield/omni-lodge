import { useEffect, useState } from 'react';
import axiosInstance from '../utils/axiosInstance';

type Options = { key: string; times: string[]; timeZone: string };

export function useCounterDepartureOptions(enabled: boolean, date: string, productId: number | null) {
  const key = `${productId ?? ''}|${date}`;
  const [options, setOptions] = useState<Options | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setOptions(null); setError(null);
    if (!enabled || !productId) { setLoading(false); return; }
    let active = true;
    const abort = new AbortController();
    setLoading(true);
    axiosInstance.get<{ times: string[]; timeZone: string }>('/counters/departure-options', {
      params: { date, productId }, signal: abort.signal,
    }).then(({ data }) => {
      if (!Array.isArray(data.times) || typeof data.timeZone !== 'string') throw new Error('Invalid departure options.');
      if (active) setOptions({ key, times: data.times, timeZone: data.timeZone });
    }).catch(() => {
      if (active) setError('Unable to load departure times. Reopen this counter setup to retry.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; abort.abort(); };
  }, [enabled, date, productId, key]);
  const current = enabled && options?.key === key ? options : null;
  return { times: current?.times ?? [], timeZone: current?.timeZone,
    loading: enabled && Boolean(productId) && (loading || (!current && !error)), error };
}
