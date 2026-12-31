import { Chip } from '@mui/material';

export type EventCapacityRoute = {
  key: string; name: string; capacity: number | null; reserved: number;
  capacityScope?: 'event' | 'departure';
  colours?: Record<string, { name: string; hex: string }>;
  pools?: Array<{ departure: string | null; reserved: number }>;
};

export default function EventCapacitySummary({ routes, departure }: { routes: EventCapacityRoute[]; departure: string | null }) {
  return <>{routes.flatMap(route => {
    const pools = route.capacityScope === 'departure' && route.pools
      ? route.pools.filter(pool => !departure || pool.departure === departure)
      : [{ departure: null, reserved: route.reserved }];
    return pools.map(pool => <Chip key={`${route.key}/${pool.departure ?? 'event'}`}
      label={[route.name, ...(!departure && pool.departure ? [pool.departure] : []), `${route.capacity === null ? pool.reserved : `${pool.reserved} / ${route.capacity}`} reserved`].join(' · ')}
      color={route.capacity !== null && pool.reserved > route.capacity ? 'error' : 'default'} />);
  })}</>;
}
