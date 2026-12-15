import { Badge, Box, Button, Card, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconUsers } from '@tabler/icons-react';
import type { PartnerSaleRow } from '../../api/partnerReports';
import { awaitingPartnerPayment, partnerExperienceDate, partnerBookingLabel } from '../../utils/partnerTableExport';
import portalStyles from './PartnerPortal.module.css';

const money = (value: number, currency: string) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value);
const bookingDate = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium', timeStyle: 'long', hourCycle: 'h23' }).format(new Date(value));
const status = (value: string) => value.replace(/_/g, ' ').replace(/\b[a-z]/g, character => character.toUpperCase());

export default function PartnerMobileBookingCard({ row, admin, onDetails }: { row: PartnerSaleRow; admin: boolean; onDetails?: () => void }) {
  const colour = row.status === 'cancelled' ? 'red' : row.source === 'affiliate' ? 'violet' : 'blue';
  const experiences = row.experiences?.length ? row.experiences : [{ product: row.products.join(', '), date: '', time: '', guests: row.guests }];
  return <Card withBorder radius="md" p={0} shadow="xs" className={portalStyles.mobileBookingCard} aria-label={`Booking ${partnerBookingLabel(row)}`} style={{ borderColor: `var(--mantine-color-${colour}-2)`, borderTop: `3px solid var(--mantine-color-${colour}-5)` }}>
    <Box bg={`${colour}.0`} px="sm" py="xs" style={{ borderBottom: `1px solid var(--mantine-color-${colour}-1)` }}><Stack gap={4} align="center">
      <Text fw={700} size="sm" ta="center" style={{ overflowWrap: 'anywhere' }}>{partnerBookingLabel(row)}</Text>
      <Text size="xs" c="dimmed" ta="center">{bookingDate(row.date)}</Text>
      <Group justify="center" gap={6}><Badge size="sm" variant="light" color={row.source === 'affiliate' ? 'violet' : 'blue'} tt="none">{row.source === 'affiliate' ? 'Affiliate Links Bookings' : 'Integration Bookings'}</Badge><Badge size="sm" variant="light" tt="none" color={row.status === 'cancelled' ? 'red' : row.status === 'confirmed' ? 'teal' : 'gray'}>{status(row.status)}</Badge>{awaitingPartnerPayment(row) && <Badge size="sm" color="orange" variant="light" tt="none">Awaiting Payment</Badge>}</Group>
    </Stack></Box>
    <Stack gap={6} px="sm" py="xs" style={{ flex: 1 }}>
      {experiences.map((item, index) => <Box key={index} className={portalStyles.mobileExperience}>
        <Group justify="center" gap="sm" align="center"><Text fw={600} size="sm" ta="center">{item.product}</Text><Group gap={4} wrap="nowrap" c="dimmed"><IconUsers size={14}/><Text size="xs">{item.guests} {item.guests === 1 ? 'Guest' : 'Guests'}</Text></Group></Group>
        <Text size="xs" c="dimmed" ta="center">{partnerExperienceDate(item)}</Text>
      </Box>)}
    </Stack>
    <Box px="sm" py="xs" style={{ borderTop: '1px solid var(--mantine-color-gray-2)' }}>
      {admin ? <SimpleGrid cols={2} spacing="sm"><div><Text size="xs" c="dimmed" ta="center">Booking Value</Text><Text size="sm" fw={700} ta="center">{money(row.total ?? 0, row.currency)}</Text></div><div><Text size="xs" c="dimmed" ta="center">Commission</Text><Text size="sm" fw={700} ta="center">{money(row.commission, row.currency)}</Text></div></SimpleGrid>
        : <Group justify="center" gap="xs"><Text size="xs" c="dimmed">Commission</Text><Text fw={700} size="sm">{money(row.commission, row.currency)}</Text></Group>}
      {onDetails && <Button variant="light" fullWidth mt="xs" onClick={onDetails}>View Details</Button>}
    </Box>
  </Card>;
}
