import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Badge, Box, Button, Group, Loader, Modal, Pagination, Paper, Stack, Table, Text, Tooltip } from '@mantine/core';
import { IconClock, IconEye, IconMail, IconSettings } from '@tabler/icons-react';
import { useAppSelector } from '../../store/hooks';
import axiosInstance from '../../utils/axiosInstance';

type Preview = { subject: string; htmlBody: string; textBody: string; to: string; previewVersion?: string; code?: string;
  due?: boolean; dueAt?: string; enabled?: boolean; deliveryAvailable?: boolean };
type History = { id: string; cartPublicId: string; status: string; dueAt: string; sentAt: string | null; createdAt: string; error: string | null; code: string | null };
const endpoint = '/storefront-ongoing-carts';
const errorText = (error: unknown) => (error as { response?: { data?: { message?: string; error?: string } } })?.response?.data?.message
  ?? (error as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'Could not load the follow-up. Please try again.';
const date = (value: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Warsaw' }).format(new Date(value));

function PreviewModal({ opened, close, preview, error, loading, send }: { opened: boolean; close: () => void; preview: Preview | null; error: string; loading: boolean; send?: () => void }) {
  const [sending, setSending] = useState(false);
  useEffect(() => { if (!opened) setSending(false); }, [opened]);
  return <Modal opened={opened} onClose={close} title="Personal Recovery Follow-up" size="xl" centered>
    <Stack ta="center">
      {loading && <Loader mx="auto" />}
      {error && <Alert color="red">{error}</Alert>}
      {preview && <>
        <Text size="sm">To: {preview.to}</Text><Text fw={700}>{preview.subject}</Text>
        {preview.dueAt && <Text size="sm" c="dimmed">Due {date(preview.dueAt)} (Kraków time)</Text>}
        {preview.deliveryAvailable === false && <Alert color="yellow">Outbound email is disabled in this environment.</Alert>}
        <Box component="iframe" title="Personal recovery email preview" sandbox="" srcDoc={preview.htmlBody} w="100%" h={620} style={{ border: 0, borderRadius: 12, maxWidth: '100%' }} />
        {send && <Group justify="center"><Button leftSection={<IconMail size={17} />} loading={sending} disabled={!preview.enabled || !preview.due || !preview.deliveryAvailable} onClick={() => { setSending(true); send(); }}>Send Follow-up</Button></Group>}
      </>}
    </Stack>
  </Modal>;
}

export function CartFollowupButton({ publicId }: { publicId: string }) {
  const role = useAppSelector(state => state.session.roleSlug);
  const [opened, setOpened] = useState(false); const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null); const [error, setError] = useState('');
  if (!['admin', 'owner'].includes(role ?? '')) return null;
  const load = async () => {
    setOpened(true); setPreview(null); setLoading(true); setError('');
    try { setPreview((await axiosInstance.get<{ data: Preview }>(`${endpoint}/${publicId}/followup-preview`)).data.data); }
    catch (error) { setError(errorText(error)); } finally { setLoading(false); }
  };
  const send = async () => {
    if (!preview?.previewVersion || !preview.code) return;
    try {
      const result = await axiosInstance.post<{ data: { status: string; error?: string }[] }>(`${endpoint}/followups/send`, { carts: [{ publicId, version: preview.previewVersion, code: preview.code }] });
      if (result.data.data[0]?.status !== 'sent') throw new Error(result.data.data[0]?.error ?? 'Delivery was not confirmed.');
      setOpened(false);
    } catch (error) { setError(error instanceof Error && !('response' in error) ? error.message : errorText(error)); setPreview(null); }
  };
  return <><Tooltip label="Preview personal discount follow-up"><ActionIcon variant="subtle" size="lg" aria-label="Preview personal discount follow-up" onClick={() => void load()}><IconClock size={18} /></ActionIcon></Tooltip>
    <PreviewModal opened={opened} close={() => setOpened(false)} loading={loading} preview={preview} error={error} send={() => void send()} /></>;
}

export function CartFollowupHistory() {
  const role = useAppSelector(state => state.session.roleSlug);
  const [opened, setOpened] = useState(false); const [page, setPage] = useState(1);
  const [data, setData] = useState<{ deliveries: History[]; total: number } | null>(null);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null); const [previewOpen, setPreviewOpen] = useState(false);
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController(); setLoading(true); setError('');
    axiosInstance.get<{ data: { deliveries: History[]; total: number } }>(`${endpoint}/followups`, { params: { page }, signal: controller.signal })
      .then(result => setData(result.data.data)).catch(error => { if (!controller.signal.aborted) setError(errorText(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [opened, page]);
  if (!['admin', 'owner'].includes(role ?? '')) return null;
  const show = async (id: string) => {
    setError('');
    try { setPreview((await axiosInstance.get<{ data: Preview }>(`${endpoint}/followups/${id}/preview`)).data.data); setPreviewOpen(true); }
    catch (error) { setError(errorText(error)); }
  };
  return <>
    <Group justify="center" mb="md"><Button variant="light" leftSection={<IconClock size={18} />} onClick={() => setOpened(true)}>Discount Follow-ups</Button></Group>
    <Modal opened={opened} onClose={() => setOpened(false)} title="Discount Follow-ups" size="xl" centered><Stack ta="center">
      <Group justify="center"><Button component="a" href="/settings/control-panel" variant="light" leftSection={<IconSettings size={17} />}>Configure in Control Panel</Button></Group>
      <Text size="sm" c="dimmed">Cart recovery: personal discount follow-up</Text>
      {error && <Alert color="red">{error}</Alert>}{loading && <Loader mx="auto" />}
      {!loading && data?.total === 0 && <Paper withBorder p="xl"><Text>No Follow-ups Sent</Text></Paper>}
      {!!data?.deliveries.length && <Table.ScrollContainer minWidth={620}><Table horizontalSpacing="sm" verticalSpacing="sm"><Table.Thead><Table.Tr><Table.Th ta="center">Created</Table.Th><Table.Th ta="center">Coupon</Table.Th><Table.Th ta="center">Status</Table.Th><Table.Th ta="center">Details</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>{data.deliveries.map(row => <Table.Tr key={row.id}><Table.Td>{date(row.createdAt)}</Table.Td><Table.Td>{row.code ?? '—'}</Table.Td><Table.Td><Badge color={row.status === 'sent' ? 'green' : row.status === 'unknown' ? 'orange' : 'gray'}>{row.status}</Badge>{row.sentAt && <Text size="xs">{date(row.sentAt)}</Text>}</Table.Td><Table.Td><ActionIcon aria-label="View saved follow-up" variant="light" onClick={() => void show(row.id)}><IconEye size={16} /></ActionIcon>{row.error && <Text size="xs" c="red" maw={260}>{row.error}</Text>}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>}
      {(data?.total ?? 0) > 25 && <Pagination mx="auto" total={Math.ceil(data!.total / 25)} value={page} onChange={setPage} />}
    </Stack></Modal>
    <PreviewModal opened={previewOpen} close={() => setPreviewOpen(false)} preview={preview} error="" loading={false} />
  </>;
}
