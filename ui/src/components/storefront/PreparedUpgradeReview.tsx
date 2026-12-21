import { useState } from 'react';
import { Alert, Button, Group, Loader, Modal, Paper, SimpleGrid, Stack, Text, Textarea } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import dayjs from 'dayjs';
import axiosInstance from '../../utils/axiosInstance';
import { apiErrorMessage } from '../../utils/apiErrorMessage';

type Booking = { id: number; reference: string; platform: string; product: string; startAt: string;
  guests: number; addons: Array<{ name: string; quantity: number }> };
type Review = { fingerprint: string; original: Booking; final: Booking; principal: 'existing' | 'new';
  priorPaymentAmount: number; priorCommissionAmount: number; amountReceived: number; newTotal: number; reason: string };
const money = (value: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'PLN' }).format(value);
const details = (booking: Booking) => <Stack gap={4} ta="center">
  <Text fw={700}>#{booking.id} · {booking.product}</Text>
  <Text size="sm">{dayjs(booking.startAt).format('D MMM YYYY, HH:mm')} · {booking.guests} guests</Text>
  <Text size="sm" c="dimmed">{booking.platform} · {booking.reference}</Text>
  <Text size="sm">{booking.addons.length ? booking.addons.map(addon => `${addon.name} × ${addon.quantity}`).join(', ') : 'No add-ons'}</Text>
</Stack>;
export const PreparedUpgradeReview = ({ publicId, onResolved }: { publicId: string; onResolved: () => void }) => {
  const [opened, setOpened] = useState(false), [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [review, setReview] = useState<Review | null>(null), [reason, setReason] = useState(''), [error, setError] = useState('');
  const load = async () => {
    setOpened(true); setLoading(true); setReview(null); setError(''); setReason('');
    try { setReview((await axiosInstance.get<{ data: Review }>(`/storefront-saved-carts/${publicId}/upgrade-review`)).data.data); }
    catch (error) { setError(apiErrorMessage(error, 'Unable to load the upgrade review. Refresh and check your booking permissions.')); }
    finally { setLoading(false); }
  };
  const save = async () => {
    if (!review) return;
    setSaving(true); setError('');
    try {
      const response = await axiosInstance.post<{ warning: string | null }>(`/storefront-saved-carts/${publicId}/upgrade-review`, { fingerprint: review.fingerprint, reason });
      if (response.data.warning) { setError(response.data.warning); onResolved(); }
      else { setOpened(false); onResolved(); }
    } catch (error) { setError(apiErrorMessage(error, 'The upgrade could not be applied. Refresh the review and verify the booking, payment and refund status.')); }
    finally { setSaving(false); }
  };
  return <>
    <Button color="orange" size="xs" leftSection={<IconAlertTriangle size={16} />} onClick={() => void load()}>Review paid upgrade</Button>
    <Modal opened={opened} onClose={() => { if (!saving) setOpened(false); }} title="Review paid booking upgrade" centered size="lg">
      <Stack gap="md">
        {loading ? <Group justify="center"><Loader /></Group> : review && <>
          <Alert color="orange">The original booking changed during payment. Review its current details before applying the customer’s final selection.</Alert>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Paper withBorder p="md"><Text fw={700} ta="center" mb="sm">Current original booking</Text>{details(review.original)}</Paper>
            <Paper withBorder p="md"><Text fw={700} ta="center" mb="sm">Customer’s final selection</Text>{details(review.final)}</Paper>
          </SimpleGrid>
          <Paper withBorder p="md" ta="center"><Stack gap={4}>
            <Text>New total: <strong>{money(review.newTotal)}</strong></Text>
            <Text>Previously paid: <strong>{money(review.priorPaymentAmount)}</strong></Text>
            <Text>Upgrade payment received: <strong>{money(review.amountReceived)}</strong></Text>
            <Text size="sm">Principal: {review.principal === 'existing' ? `Original booking #${review.original.id}` : `New booking #${review.final.id}`}</Text>
          </Stack></Paper>
          <Textarea required label="Review reason and payment verification" value={reason} onChange={event => setReason(event.currentTarget.value)} minRows={2} />
          <Button loading={saving} disabled={reason.trim().length < 3} onClick={() => void save()}>Apply final selection and send confirmation</Button>
        </>}
        {error && <Alert color="red">{error}</Alert>}
      </Stack>
    </Modal>
  </>;
};
