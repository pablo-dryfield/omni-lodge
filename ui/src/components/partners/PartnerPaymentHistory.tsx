import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Button, Card, FileButton, Group, Image, Loader, Modal, Pagination, ScrollArea, SimpleGrid, Stack, Table, Text, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconDownload, IconFileInvoice, IconUpload } from '@tabler/icons-react';
import { partnerApi, partnerError } from '../../api/partners';
import portalStyles from './PartnerPortal.module.css';

type Payment = { key: string; date: string; source: string; type: string; reference: string; currency: string; amount: number; appliedAmount: number | null; invoice: { name: string; mimeType: string; path: string } | null; billing?: { invoiceRequested: boolean; net: number; vat: number; vatPercent: number } };
type History = { rows: Payment[]; count: number; page: number; limit: number };
const amount = (value: number, currency: string) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value);
const paymentDate = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium' }).format(new Date(value));

export default function PartnerPaymentHistory({ partnerId, params, canManageInvoices, readOnly }: {
  partnerId: number; params: Record<string, string>; canManageInvoices: boolean; readOnly: boolean;
}) {
  const compact = useMediaQuery('(max-width: 64em)'), mobile = useMediaQuery('(max-width: 48em)');
  const [history, setHistory] = useState<History | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState('');
  const [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [viewer, setViewer] = useState<{ url: string; name: string; type: string } | null>(null);
  const query = JSON.stringify(params);
  useEffect(() => { setPage(1); }, [query]);
  useEffect(() => {
    let active = true; setHistory(null); setError('');
    partnerApi.get<History>(partnerId, 'payment-history', { ...JSON.parse(query), page }).then(value => { if (active) setHistory(value); }).catch(e => { if (active) setError(partnerError(e)); });
    return () => { active = false; };
  }, [partnerId, query, page, revision]);
  useEffect(() => () => { if (viewer) URL.revokeObjectURL(viewer.url); }, [viewer]);
  const openInvoice = async (row: Payment, download = false) => {
    if (!row.invoice) return;
    setBusy(row.key); setError('');
    try {
      const file = await partnerApi.invoice(partnerId, row.key);
      const previewable = row.invoice.mimeType === 'application/pdf' || ['image/png', 'image/jpeg', 'image/webp'].includes(row.invoice.mimeType);
      const url = URL.createObjectURL(new Blob([file], { type: previewable ? row.invoice.mimeType : 'application/octet-stream' }));
      if (download || !previewable) {
        const link = document.createElement('a'); link.href = url; link.download = row.invoice.name; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else setViewer({ url, name: row.invoice.name, type: row.invoice.mimeType });
    } catch { setError('Unable to load this invoice. Please try again.'); } finally { setBusy(''); }
  };
  const attach = async (row: Payment, file: File | null) => {
    if (!file || readOnly || !canManageInvoices) return;
    setBusy(row.key); setError('');
    try {
      await partnerApi.uploadPaymentInvoice(partnerId, row.key, file);
      setRevision(value => value + 1);
    } catch (e) { setError(partnerError(e)); } finally { setBusy(''); }
  };
  const invoiceControls = (row: Payment) => <Group gap="xs" wrap="wrap" justify="center" align="center">
    {row.invoice ? <><Button size="sm" variant="light" leftSection={<IconFileInvoice size={17}/>} loading={busy === row.key} onClick={() => void openInvoice(row)}>View Invoice</Button><Tooltip label="Download Invoice"><ActionIcon size={40} variant="subtle" aria-label={`Download invoice for ${row.reference}`} disabled={!!busy} onClick={() => void openInvoice(row, true)}><IconDownload size={18}/></ActionIcon></Tooltip></> : <Text size="sm" c="dimmed">No Invoice</Text>}
    {canManageInvoices && <FileButton accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" onChange={file => void attach(row, file)}>{props => <Button {...props} size="sm" variant="subtle" leftSection={<IconUpload size={16}/>} disabled={readOnly || !!busy}>{row.invoice ? 'Replace Invoice' : 'Upload Invoice'}</Button>}</FileButton>}
  </Group>;
  const value = (row: Payment) => <div style={{ textAlign: 'center' }}><Text fw={700} size="sm">{amount(row.amount, row.currency)}</Text>{row.billing?.invoiceRequested && <Text size="xs" c="dimmed">Net {amount(row.billing.net, row.currency)} · VAT {row.billing.vatPercent}% {amount(row.billing.vat, row.currency)} included</Text>}{row.appliedAmount == null ? <Text size="xs" c="dimmed">Statement allocation unavailable</Text> : row.appliedAmount !== row.amount ? <Text size="xs" c="dimmed">This statement: {amount(row.appliedAmount, row.currency)}</Text> : null}</div>;
  return <Stack gap="md">
    {error && <Alert color="red">{error}</Alert>}{!history && !error && <Loader mx="auto"/>}
    {history && (!history.count ? <Text ta="center" c="dimmed" py="lg">No payments recorded for this statement.</Text> : compact ? <SimpleGrid cols={{ base: 1, sm: 2 }}>{history.rows.map(row => <Card withBorder radius="md" key={row.key} className={portalStyles.recordCard}><Stack gap="sm" align="center"><Text fw={600} size="sm" ta="center">{row.type}</Text><Text c="dimmed" size="xs" ta="center">{paymentDate(row.date)}</Text>{value(row)}<Text size="sm" ta="center">{row.reference}</Text>{invoiceControls(row)}</Stack></Card>)}</SimpleGrid> : <ScrollArea><Table withTableBorder highlightOnHover miw={760} styles={{ th: { textAlign: 'center' }, td: { textAlign: 'center', verticalAlign: 'middle' } }}><Table.Thead><Table.Tr>{['Payment Date', 'Type', 'Reference', 'Amount', 'Invoice'].map(title => <Table.Th key={title}>{title}</Table.Th>)}</Table.Tr></Table.Thead><Table.Tbody>{history.rows.map(row => <Table.Tr key={row.key}><Table.Td>{paymentDate(row.date)}</Table.Td><Table.Td>{row.type}</Table.Td><Table.Td>{row.reference}</Table.Td><Table.Td>{value(row)}</Table.Td><Table.Td>{invoiceControls(row)}</Table.Td></Table.Tr>)}</Table.Tbody></Table></ScrollArea>)}
    {history && history.count > history.limit && <Pagination siblings={mobile ? 0 : 1} value={history.page} onChange={setPage} total={Math.ceil(history.count / history.limit)} mx="auto"/>}
    <Modal opened={!!viewer} onClose={() => setViewer(null)} title={viewer?.name ?? 'Invoice'} className={portalStyles.portal} fullScreen={Boolean(mobile)} size="xl" centered>
      {viewer && (viewer.type === 'application/pdf' ? <iframe title="Payment invoice" src={viewer.url} style={{ width: '100%', height: '72vh', border: 0 }}/> : <Image src={viewer.url} alt="Payment invoice" fit="contain" mah="75vh"/>)}
    </Modal>
  </Stack>;
}
