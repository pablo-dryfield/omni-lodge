import { useState } from 'react';
import { Alert, Button, Card, Group, Modal, Select, Stack, Text, Textarea, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconLink, IconPlus } from '@tabler/icons-react';
import { partnerApi, partnerError, type PartnerOverview } from '../../api/partners';
import portalStyles from './PartnerPortal.module.css';

export default function PartnerTrackingLinkSetup({ overview, onEnabled }: { overview: PartnerOverview; onEnabled: (userId: number) => void }) {
  const [opened, setOpened] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mobile = useMediaQuery('(max-width: 48em)');
  const accounts = overview.affiliateAccounts ?? [];
  const members = overview.members.filter(member => member.active && ['owner', 'agent'].includes(member.role) && !accounts.some(account => account.userId === member.userId));
  if (!overview.admin || (accounts.length > 0 && !members.length)) return null;
  return <>
    <Card withBorder radius="lg" p="md" className={portalStyles.centeredSettings}>
      <Group justify={mobile ? 'center' : 'space-between'} align="center">
        <Stack gap={4}><Title order={4}>Tracking Links Access</Title><Text size="sm" c="dimmed">{accounts.length ? 'Enable tracking links for another partner user.' : 'Enable tracking links on an existing partner login.'}</Text></Stack>
        <Button variant="light" leftSection={<IconPlus size={17}/>} disabled={!members.length || overview.partner.status !== 'active'} onClick={() => { setUserId(members.length === 1 ? String(members[0].userId) : null); setReason(''); setError(''); setOpened(true); }}>Enable Tracking Links</Button>
      </Group>
      {!members.length && !accounts.length && <Text size="sm" c="dimmed" mt="sm">Add an active owner or agent in Team first.</Text>}
    </Card>
    <Modal opened={opened} onClose={() => { if (!busy) setOpened(false); }} closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} title="Enable Tracking Links" centered size="lg" fullScreen={Boolean(mobile)} className={`${portalStyles.portal} ${portalStyles.centeredSettings}`}>
      <form onSubmit={async event => { event.preventDefault(); if (!userId || !reason.trim()) return; setBusy(true); setError(''); try { await partnerApi.post(overview.partner.id, 'tracking-links/enable', { userId: Number(userId), version: overview.partner.version, reason }); setOpened(false); onEnabled(Number(userId)); } catch (cause) { setError(partnerError(cause)); } finally { setBusy(false); } }}><Stack>
        <Select label="Partner User" required searchable allowDeselect={false} value={userId} onChange={setUserId} classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} data={members.map(member => ({ value: String(member.userId), label: member.user ? `${member.user.firstName} ${member.user.lastName}` : `User #${member.userId}` }))}/>
        <Text size="sm" c="dimmed">The same login will manage its links here. New referral bookings use this partner’s commission agreement.</Text>
        <Textarea label="Reason" required maxLength={1000} value={reason} onChange={event => setReason(event.currentTarget.value)}/>
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="center"><Button variant="default" disabled={busy} onClick={() => setOpened(false)}>Cancel</Button><Button type="submit" loading={busy} disabled={!userId || !reason.trim()} leftSection={<IconLink size={17}/>}>Enable Tracking Links</Button></Group>
      </Stack></form>
    </Modal>
  </>;
}
