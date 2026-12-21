import { useState } from 'react';
import { Alert, Button, Group, NumberInput, Paper, Radio, Select, SimpleGrid, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import { IconSearch, IconArrowsExchange } from '@tabler/icons-react';
import dayjs from 'dayjs';
import axiosInstance from '../../utils/axiosInstance';
import { apiErrorMessage } from '../../utils/apiErrorMessage';

type OriginalBooking = {
  id: number; reference: string; platform: string; product: string; date: string; startAt: string;
  guests: number; status: string; paymentStatus: string; currency: string; recordedValue: number; recordedCommission: number;
  customer: { fullName: string; email: string; phone: string; phoneCountry: string };
};
export type BookingUpgradeDraft = {
  bookingId: number | null; principal: 'existing' | 'new'; priorPaymentAmount: number | string;
  priorCommissionAmount: number | string; reason: string; original?: OriginalBooking;
};
export const PreparedBookingUpgradeFields = ({ value, onChange, onCustomer }: {
  value: BookingUpgradeDraft | null;
  onChange: (value: BookingUpgradeDraft | null) => void;
  onCustomer: (customer: OriginalBooking['customer']) => void;
}) => {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<OriginalBooking[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const lookup = async () => {
    setLoading(true); setError('');
    try {
      const response = await axiosInstance.get<{ data: OriginalBooking[] }>('/storefront-saved-carts/upgrade-bookings', { params: { search } });
      setResults(response.data.data);
      if (!response.data.data.length) setError('No matching bookings found.');
    } catch (error) { setError(apiErrorMessage(error, 'Unable to load matching bookings. Check your booking permissions and try again.')); }
    finally { setLoading(false); }
  };
  return <Paper withBorder p="md" radius="md"><Stack gap="md">
    <Switch label="Merge / Upgrade an existing booking" checked={Boolean(value)} onChange={event => onChange(event.currentTarget.checked
      ? { bookingId: null, principal: 'existing', priorPaymentAmount: '', priorCommissionAmount: '', reason: '' } : null)} />
    {value && <>
      <Group align="flex-end" wrap="nowrap">
        <TextInput label="Find original booking" placeholder="Booking ID, reference or customer" value={search}
          onChange={event => setSearch(event.currentTarget.value)} style={{ flex: 1 }} />
        <Button aria-label="Find original booking" loading={loading} disabled={!search.trim()} onClick={() => void lookup()}><IconSearch size={18} /></Button>
      </Group>
      {error && <Alert color="red">{error}</Alert>}
      {results.length > 0 && <Select label="Original booking" searchable value={value.bookingId ? String(value.bookingId) : null}
        data={results.map(booking => ({ value: String(booking.id), label: `#${booking.id} · ${booking.customer.fullName} · ${booking.product} · ${booking.date}` }))}
        onChange={id => {
          const original = results.find(booking => String(booking.id) === id);
          onChange({ ...value, bookingId: original?.id ?? null, original, priorPaymentAmount: '', priorCommissionAmount: original?.recordedCommission ?? '' });
          if (original) onCustomer(original.customer);
        }} />}
      {value.original && <Paper bg="var(--mantine-color-gray-0)" p="sm" radius="sm" ta="center">
        <Group justify="center" gap="xs"><IconArrowsExchange size={18} /><Text fw={700}>#{value.original.id} · {value.original.reference}</Text></Group>
        <Text size="sm">{value.original.product} · {dayjs(value.original.startAt).format('D MMM YYYY, HH:mm')} · {value.original.guests} guests</Text>
        <Text size="sm" c="dimmed">{value.original.platform} · {value.original.paymentStatus}</Text>
      </Paper>}
      <Radio.Group label="Keep as principal booking" value={value.principal} onChange={principal => onChange({ ...value, principal: principal as BookingUpgradeDraft['principal'] })}>
        <Group mt="xs"><Radio value="existing" label="Original booking and its channel" /><Radio value="new" label="New booking — OmniLodge" /></Group>
      </Radio.Group>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <NumberInput required label="Customer amount already paid (PLN)" description="Verified gross payment, before platform commission" min={0} max={1000000} decimalScale={2}
          value={value.priorPaymentAmount} onChange={priorPaymentAmount => onChange({ ...value, priorPaymentAmount })} />
        <NumberInput required label="Original platform commission (PLN)" min={0} max={1000000} decimalScale={2}
          value={value.priorCommissionAmount} onChange={priorCommissionAmount => onChange({ ...value, priorCommissionAmount })} />
      </SimpleGrid>
      <Textarea required label="Payment evidence and upgrade reason" value={value.reason} minRows={2}
        onChange={event => onChange({ ...value, reason: event.currentTarget.value })} />
    </>}
  </Stack></Paper>;
};
