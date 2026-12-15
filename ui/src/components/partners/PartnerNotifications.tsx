import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Divider, Group, Loader, Select, SimpleGrid, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { IconBell, IconCheck, IconCreditCard, IconDeviceFloppy, IconLink, IconMail, IconPlug } from '@tabler/icons-react';
import { partnerApi, partnerError } from '../../api/partners';
import portalStyles from './PartnerPortal.module.css';

type Preferences = { version: number; secondaryEmail: string; trackingBookings: boolean; integrationBookings: boolean; paymentsReceived: boolean };
type Data = { userId: number; recipient: { name: string; email: string }; members: Array<{ id: number; name: string; email: string }>; preferences: Preferences; recent: Array<{ id: number; kind: string; status: string; sentAt: string | null; createdAt: string; failureReason: string | null }> };
const options = [
  { key: 'trackingBookings' as const, label: 'New Tracking Link Bookings', description: 'When a booking from your affiliate links is confirmed.', icon: IconLink },
  { key: 'integrationBookings' as const, label: 'New Integration Bookings', description: 'When a partner portal, booking link, widget or API booking is confirmed.', icon: IconPlug },
  { key: 'paymentsReceived' as const, label: 'Payments Received', description: 'When your commission or another payment to you is recorded.', icon: IconCreditCard },
];
const status = (value: string) => ({ unknown: 'Needs Review', pending: 'Queued', sending: 'Sending', sent: 'Sent', skipped: 'Skipped' }[value] || value);

export default function PartnerNotifications({ partnerId, readOnly }: { partnerId: number; readOnly: boolean }) {
  const [data, setData] = useState<Data | null>(null), [draft, setDraft] = useState<Preferences | null>(null), [userId, setUserId] = useState<string | null>(null);
  const [error, setError] = useState(''), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true; setData(null); setDraft(null); setError(''); setSaved(false);
    partnerApi.get<Data>(partnerId, 'notifications', userId ? { userId } : {}).then(value => { if (active) { setData(value); setDraft(value.preferences); } }).catch(e => { if (active) setError(partnerError(e)); });
    return () => { active = false; };
  }, [partnerId, userId, revision]);
  const change = <K extends keyof Preferences>(key: K, value: Preferences[K]) => { setDraft(current => current ? { ...current, [key]: value } : current); setSaved(false); };
  const save = async () => {
    if (!data || !draft || readOnly) return;
    setBusy(true); setError(''); setSaved(false);
    try { const next = await partnerApi.put(partnerId, 'notifications', { ...draft, userId: data.userId }) as Data; setData(next); setDraft(next.preferences); setSaved(true); }
    catch (e) { setError(partnerError(e)); } finally { setBusy(false); }
  };
  return <Stack gap="lg">
    {error && <Alert color="red"><Group justify="center"><Text size="sm" ta="center">{error}</Text><Button size="xs" variant="subtle" disabled={busy} onClick={() => setRevision(value => value + 1)}>Reload</Button></Group></Alert>}
    {!data && !error && <Loader mx="auto"/>}
    {data && draft && <>
      <Card withBorder radius="lg" p={{ base: 'md', sm: 'lg' }}><Stack gap="lg">
        <Group justify="center"><Group justify="center" gap="sm"><IconBell size={24}/><Title order={3}>Notifications</Title></Group><Badge variant="light" leftSection={<IconMail size={13}/>}>Email</Badge></Group>
        <SimpleGrid cols={{ base: 1, sm: data.members.length > 1 ? 2 : 1 }} maw={data.members.length > 1 ? 1000 : 560} w="100%" mx="auto">
        {data.members.length > 1 && <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} styles={{ label: { width: '100%', textAlign: 'center' } }} label="Partner User" value={String(data.userId)} onChange={setUserId} allowDeselect={false} disabled={busy} data={data.members.map(member => ({ value: String(member.id), label: `${member.name} · ${member.email}` }))}/>}
        <TextInput classNames={{ input: portalStyles.centeredInput }} styles={{ label: { width: '100%', textAlign: 'center' }, description: { textAlign: 'center' } }} label="Secondary Email (Optional)" type="email" placeholder={data.recipient.email} description={`Leave blank to use ${data.recipient.email}`} value={draft.secondaryEmail} maxLength={254} disabled={readOnly || busy} leftSection={<IconMail size={18}/>} onChange={event => change('secondaryEmail', event.currentTarget.value)}/>
        </SimpleGrid>
        <Divider/>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">{options.map(option => <Card key={option.key} withBorder radius="md" p="md" bg="gray.0"><Stack gap="sm" align="center" h="100%"><Group justify="center" gap="sm" wrap="nowrap" mih={48}><option.icon size={22} style={{ flexShrink: 0, color: 'var(--mantine-color-blue-6)' }}/><Text component="label" htmlFor={`partner-notification-${partnerId}-${option.key}`} fw={600} ta="center">{option.label}</Text></Group><Text c="dimmed" size="sm" ta="center" style={{ flex: 1 }}>{option.description}</Text><Switch id={`partner-notification-${partnerId}-${option.key}`} aria-label={option.label} checked={draft[option.key]} disabled={readOnly || busy} onChange={event => change(option.key, event.currentTarget.checked)}/></Stack></Card>)}</SimpleGrid>
        <Stack align="center" gap="sm">{saved ? <Group justify="center" gap={5} c="teal"><IconCheck size={18}/><Text size="sm">Preferences Saved</Text></Group> : <Text size="sm" c="dimmed" ta="center" style={{ overflowWrap: 'anywhere' }}>{draft.secondaryEmail.trim() || data.recipient.email}</Text>}<Button leftSection={<IconDeviceFloppy size={17}/>} loading={busy} disabled={readOnly || JSON.stringify(data.preferences) === JSON.stringify(draft)} onClick={() => void save()}>Save Preferences</Button></Stack>
      </Stack></Card>
      {!!data.recent.length && <Card withBorder radius="lg" p={{ base: 'md', sm: 'lg' }}><Stack><Title order={4} ta="center">Recent Email Notifications</Title>{data.recent.map(row => <div key={row.id}><Group justify="center" gap="sm"><Text size="sm" fw={600} ta="center">{options.find(option => option.key === row.kind)?.label ?? row.kind}</Text><Badge color={row.status === 'sent' ? 'teal' : row.status === 'unknown' ? 'red' : row.status === 'skipped' ? 'gray' : 'blue'}>{status(row.status)}</Badge></Group><Text size="xs" c="dimmed" ta="center">{new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.sentAt || row.createdAt))}</Text>{row.failureReason && <Text size="xs" ta="center" c={row.status === 'unknown' ? 'red' : 'dimmed'}>{row.failureReason}</Text>}</div>)}</Stack></Card>}
    </>}
  </Stack>;
}
