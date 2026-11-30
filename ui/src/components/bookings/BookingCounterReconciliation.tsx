import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Accordion, Alert, Badge, Button, Checkbox, Collapse, Group, Loader, Modal, Pagination, Paper, ScrollArea,
  Select, SimpleGrid, Stack, Table, Text, Textarea, Title } from '@mantine/core';
import { IconArrowsExchange, IconChevronDown, IconRefresh } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { applyCounterReconciliation, applyBulkCounterReconciliation, fetchCounterReconciliation, type CounterReconciliationChange,
  type CounterReconciliationReport, type CounterReconciliationRow } from '../../api/bookingCounterReconciliation';

type Props = { startDate: string; endDate: string; productTypeIds: number[]; enabled?: boolean;
  dateField?: string; refreshToken?: number | string; onDataChanged?: () => void };
const labels = { matched: 'Matching', difference: 'Saved counts changed', missing_counter: 'No counter yet', review: 'Review attendance / source' };
const colors = { matched: 'teal', difference: 'orange', missing_counter: 'blue', review: 'red' };
const signed = (n: number) => n > 0 ? `+${n}` : String(n);
const selectable = (row: CounterReconciliationRow) => row.status === 'difference'
  && row.counterId !== null && !!row.fingerprint && row.warnings.length === 0;
function errorText(error: unknown): string {
  const e = error as { response?: { data?: { message?: string } }; message?: string };
  return e.response?.data?.message ?? e.message ?? 'Unable to load the comparison.';
}
function Changes({ changes }: { changes: CounterReconciliationChange[] }) {
  return <ScrollArea><Table withTableBorder withColumnBorders style={{ textAlign: 'center', verticalAlign: 'middle' }}>
    <Table.Thead><Table.Tr>{['Channel', 'Guest / add-on', 'Booking time', 'Saved', 'Current', 'Change'].map(h =>
      <Table.Th key={h} style={{ textAlign: 'center' }}>{h}</Table.Th>)}</Table.Tr></Table.Thead>
    <Table.Tbody>{changes.map((c, i) => <Table.Tr key={i}>
      <Table.Td>{c.channel}</Table.Td><Table.Td>{c.item}</Table.Td><Table.Td>{c.period}</Table.Td>
      <Table.Td>{c.saved}</Table.Td><Table.Td fw={700}>{c.current}</Table.Td><Table.Td>{signed(c.current - c.saved)}</Table.Td>
    </Table.Tr>)}</Table.Tbody>
  </Table></ScrollArea>;
}

export default function BookingCounterReconciliation({ startDate, endDate, productTypeIds, enabled = true,
  dateField = 'experience_date', refreshToken = 0, onDataChanged }: Props) {
  const [data, setData] = useState<CounterReconciliationReport | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false), [filter, setFilter] = useState<string | null>('issues');
  const [page, setPage] = useState(1), [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<CounterReconciliationRow | null>(null);
  const [reason, setReason] = useState(''), [saving, setSaving] = useState(false), [saveError, setSaveError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [bulkPreview, setBulkPreview] = useState<CounterReconciliationRow[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const selection = productTypeIds.join(',');
  const validBasis = dateField === 'experience_date';
  const lastSignature = useRef<string | null>(null);
  const callbackRef = useRef(onDataChanged);
  callbackRef.current = onDataChanged;
  const reload = useCallback(() => setRefresh(n => n + 1), []);
  useEffect(() => {
    setSelected(null); setPage(1); setData(null); lastSignature.current = null;
    setSelectedKeys([]); setBulkPreview(null); setNotice(null);
  }, [startDate, endDate, selection, validBasis]);
  useEffect(() => {
    if (!enabled || !validBasis) return;
    const controller = new AbortController();
    setLoading(true); setError(null);
    void fetchCounterReconciliation(startDate, endDate, selection ? selection.split(',').map(Number) : [], controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        const signature = JSON.stringify([result.totals, result.rows.map(row => [row.key, row.fingerprint])]);
        if (lastSignature.current !== null && lastSignature.current !== signature) callbackRef.current?.();
        lastSignature.current = signature;
        setData(result);
      })
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled, validBasis, startDate, endDate, selection, refresh, refreshToken]);
  useEffect(() => {
    if (!expanded || !enabled || !validBasis) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 60000);
    return () => window.clearInterval(timer);
  }, [expanded, enabled, validBasis, reload]);
  const rows = useMemo(() => (data?.rows ?? []).filter(r => filter === 'all' || (filter === 'issues'
    ? r.status !== 'matched' || r.syncError : r.status === filter)), [data, filter]);
  const pageCount = Math.max(1, Math.ceil(rows.length / 8));
  const eligible = rows.filter(selectable);
  const selectedRows = eligible.filter(row => selectedKeys.includes(row.key));
  const bulkLimit = data?.bulkLimit ?? 100;
  useEffect(() => {
    const valid = new Set(data?.canReconcile ? data.rows.filter(selectable).map(row => row.key) : []);
    setSelectedKeys(keys => keys.filter(key => valid.has(key)));
  }, [data]);
  useEffect(() => { setPage(p => Math.min(p, pageCount)); }, [pageCount]);
  const openPreview = (row: CounterReconciliationRow) => { setSelected(row); setReason(''); setSaveError(null); };
  const apply = async () => {
    if (!selected) return;
    setSaving(true); setSaveError(null);
    try { await applyCounterReconciliation(selected, reason.trim()); setSelected(null); lastSignature.current = null; reload(); callbackRef.current?.(); }
    catch (e) { setSaveError(errorText(e)); }
    finally { setSaving(false); }
  };
  const applyBulk = async () => {
    if (!bulkPreview) return;
    setSaving(true); setSaveError(null); setNotice(null);
    try {
      const result = await applyBulkCounterReconciliation(bulkPreview, reason.trim());
      setBulkPreview(null); setSelectedKeys([]); lastSignature.current = null;
      setNotice(`Reconciled ${result.reconciled} counter(s). Each change is recorded in the reconciliation history.`);
      reload(); callbackRef.current?.();
    } catch (e) { setSaveError(errorText(e)); }
    finally { setSaving(false); }
  };
  if (!enabled) return null;
  if (!validBasis) return <Alert color="blue" title="Booking / counter comparison">
    Select Experience date to compare with Channel Numbers. Counters use the date of the activity, rather than the date a booking was received.
  </Alert>;
  const t = data?.totals;
  return <Paper withBorder radius="lg" p="md" aria-label="Booking and counter reconciliation">
    <Stack gap="sm">
      <Group justify="space-between" align="center">
        <Group gap="xs"><IconArrowsExchange size={20} /><Title order={4}>Bookings &amp; counters</Title>
          {t && !error && !data?.coverageWarnings?.length && <Badge color={t.differences || t.reviewRequired ? 'orange' : t.missingCounters ? 'blue' : 'teal'} variant="light">
            {t.differences || t.reviewRequired ? t.differences ? `${t.differences} with count differences` : `${t.reviewRequired} need review` : t.missingCounters ? `${t.missingCounters} without a counter` : 'Saved counts match'}
          </Badge>}</Group>
        <Group gap="xs"><Button variant="subtle" size="xs" leftSection={loading ? <Loader size={14} /> : <IconRefresh size={15} />}
          disabled={loading} onClick={reload}>Refresh</Button>
          <Button size="xs" variant="light" rightSection={<IconChevronDown size={15} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />}
            aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? 'Hide details' : 'View differences'}</Button></Group>
      </Group>
      <Text size="sm" c="dimmed">Same experience dates and product types as this report. Booking changes refresh saved counters automatically; recorded attendance and Walk-Ins stay intact.</Text>
      {data?.coverageWarnings?.map(w => <Alert key={w} color="orange" title="Comparison coverage">{w}</Alert>)}
      {data?.autoSync && <Text size="xs" c={data.autoSync.enabled ? 'dimmed' : 'orange'}>
        {data.autoSync.enabled ? `Automatic updates: every ${data.autoSync.intervalMinutes} minute(s).` : 'Automatic updates are paused. Changes remain queued for later processing.'}
      </Text>}
      {error && <Alert color="red" title="Comparison unavailable">{error}</Alert>}
      {notice && <Alert color="teal">{notice}</Alert>}
      {!data && loading && <Text ta="center" size="sm" c="dimmed">Comparing bookings with saved counters…</Text>}
      {t && <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
        {[['Current bookings + counter-only guests', t.currentGuests], ['Saved Channel Numbers', t.savedGuests],
          ['Saved minus current', signed(t.difference)], ['Dates / products without a counter', t.missingCounters]].map(([label, value]) =>
          <Paper key={label} withBorder radius="md" p="sm" bg="gray.0" ta="center"><Text size="xs" c="dimmed">{label}</Text>
            <Text size="xl" fw={700}>{value}</Text></Paper>)}
      </SimpleGrid>}
      {t && t.currentGuests >= t.bookingGuests && <Text size="xs" c="dimmed" ta="center">
        {t.bookingGuests} active booking guests + {t.currentGuests - t.bookingGuests} recorded Walk-Ins / eligible free guests
      </Text>}
      <Collapse in={expanded}><Stack gap="sm">
        <Text size="xs" c="dimmed">Current counts combine current active bookings with recorded counter-only guests, including eligible free tickets. Cocktails replace a normal guest; photos and other extras do not add people. A date without a counter is shown separately. Differences on different dates are never hidden by a net total of zero.</Text>
        <Group justify="space-between"><Select aria-label="Reconciliation filter" value={filter} w={{ base: '100%', sm: 300 }} styles={{ input: { textAlign: 'center' } }}
          onChange={value => { setFilter(value); setPage(1); setSelectedKeys([]); }} allowDeselect={false}
          data={[{ value: 'issues', label: 'Differences & missing counters' }, { value: 'difference', label: 'Count differences' },
            { value: 'review', label: 'Needs review' }, { value: 'missing_counter', label: 'No counter yet' }, { value: 'all', label: 'All dates with data' }]} />
          <Text size="xs" c="dimmed">{rows.length} results · Checked {data ? new Date(data.checkedAt).toLocaleTimeString() : '—'}</Text></Group>
        {data?.canReconcile && !error && <Paper withBorder p="sm" radius="md"><Stack gap="xs">
          <Group justify="space-between" align="center">
            <Checkbox label="Select all eligible differences" checked={eligible.length > 0 && selectedRows.length === eligible.length}
              indeterminate={selectedRows.length > 0 && selectedRows.length < eligible.length} disabled={loading || !eligible.length}
              onChange={e => setSelectedKeys(e.currentTarget.checked ? eligible.map(row => row.key) : [])} />
            <Group gap="xs"><Text size="sm">{selectedRows.length} selected</Text>
              {!!selectedRows.length && <Button size="xs" variant="subtle" onClick={() => setSelectedKeys([])}>Clear selection</Button>}
              <Button size="xs" disabled={loading || !selectedRows.length || selectedRows.length > bulkLimit}
                onClick={() => { setBulkPreview(selectedRows); setReason(''); setSaveError(null); }}>Preview selected</Button></Group>
          </Group>
          <Text size="xs" c="dimmed" ta="center">Selection includes every page in this filtered view. Missing counters and rows needing review are excluded.</Text>
          {selectedRows.length > bulkLimit && <Alert color="orange">Select up to {bulkLimit} counters per batch. Narrow the filter or deselect some counters.</Alert>}
        </Stack></Paper>}
        {!rows.length && data && <Text ta="center" c="dimmed" py="md">No differences in this view.</Text>}
        <Accordion variant="separated" radius="md">
          {rows.slice((page - 1) * 8, page * 8).map(row => <Group key={row.key} wrap="nowrap" gap="xs" align="flex-start">
            {data?.canReconcile && <Checkbox mt={17} aria-label={`Select ${row.date} ${row.product} counter ${row.counterId ?? 'missing'}`}
              disabled={loading || !selectable(row)} checked={selectedKeys.includes(row.key)}
              onChange={e => { const checked = e.currentTarget.checked; setSelectedKeys(keys => checked ? [...keys, row.key] : keys.filter(key => key !== row.key)); }} />}
            <Accordion.Item value={row.key} style={{ flex: 1, minWidth: 0 }}>
            <Accordion.Control><Group justify="space-between" wrap="wrap" gap="xs">
              <Stack gap={2}><Text size="sm" fw={600}>{row.date} · {row.product}</Text>
                <Text size="xs" c="dimmed">Current {row.currentGuests} · Saved {row.savedGuests} · Difference {signed(row.difference)}</Text></Stack>
              <Badge color={colors[row.status]}>{row.pendingSync && row.status === 'difference' ? 'Automatic update queued' : labels[row.status]}</Badge>
            </Group></Accordion.Control>
            <Accordion.Panel><Stack gap="sm">
              {row.status === 'missing_counter' && <Text size="sm">{row.bookingGuests} booked guests have no saved counter for this date and product. Today and future bookings can legitimately appear here.</Text>}
              {row.syncError && <Alert color="orange" title="Automatic update needs review">{row.syncError}</Alert>}
              {row.warnings.map(w => <Alert key={w} color="orange">{w}</Alert>)}
              {!!row.changes.length && <Changes changes={row.changes} />}
              {!!row.bookings?.length && <Stack gap={2}><Text size="xs" fw={600}>Booking source records (up to 30)</Text>
                {row.bookings.map(b => <Text key={b.id} size="xs">#{b.id} ? {b.reference} ? {b.platform} ? {b.guests} guests ? {b.status}</Text>)}
                <Text size="xs" c="dimmed">Cancelled bookings are excluded from current booked counts. The counter shows the saved channel totals; it does not retain a booking-by-booking snapshot of older manual entries.</Text>
              </Stack>}
              <Group justify="center">{row.counterId && <Button component={Link} to={`/counters?counterId=${row.counterId}&mode=edit&step=summary`} variant="default" size="xs">Open counter #{row.counterId}</Button>}
                {data?.canReconcile && !error && !loading && row.status === 'difference' && <Button size="xs" onClick={() => openPreview(row)}>Preview reconciliation</Button>}
              </Group>
            </Stack></Accordion.Panel>
          </Accordion.Item></Group>)}
        </Accordion>
        {pageCount > 1 && <Group justify="center"><Pagination value={page} total={pageCount} onChange={setPage} /></Group>}
        {!!data?.history.length && <Accordion variant="contained"><Accordion.Item value="history"><Accordion.Control>Recent reconciliation history</Accordion.Control>
          <Accordion.Panel><Stack gap="xs">{data.history.map(h => <Text key={h.id} size="xs">
            {new Date(h.at).toLocaleString()} · Counter #{h.counterId} · {h.mode === 'automatic' ? 'Automatic' : `User #${h.actorId}`} · {h.savedGuests} → {h.currentGuests} guests · {h.reason}
          </Text>)}</Stack></Accordion.Panel></Accordion.Item></Accordion>}
      </Stack></Collapse>
    </Stack>
    <Modal opened={!!selected} onClose={() => { if (!saving) setSelected(null); }} title="Review counter reconciliation" centered size="lg" closeOnClickOutside={!saving} closeOnEscape={!saving}>
      {selected && <Stack>
        <Text ta="center" fw={600}>{selected.date} · {selected.product} · Counter #{selected.counterId}</Text>
        <Text ta="center">Saved: {selected.savedGuests} → Current: {selected.currentGuests} guests</Text>
        <Changes changes={selected.changes} />
        <Text size="sm" c="dimmed">Updates booked counts only. Recorded attendance, cash, Walk-Ins and payments are preserved. Your reason and these changes will be saved in the audit history.</Text>
        <Textarea label="Reason for reconciliation" required minRows={2} maxLength={1000} value={reason} onChange={e => setReason(e.currentTarget.value)} />
        {saveError && <Alert color="red">{saveError}<Button mt="xs" size="xs" variant="light" onClick={() => { setSelected(null); reload(); }}>Refresh comparison</Button></Alert>}
        <Group justify="center"><Button variant="default" disabled={saving} onClick={() => setSelected(null)}>Cancel</Button>
          <Button loading={saving} disabled={reason.trim().length < 5} onClick={() => void apply()}>Reconcile counter</Button></Group>
      </Stack>}
    </Modal>
    <Modal opened={!!bulkPreview} onClose={() => { if (!saving) setBulkPreview(null); }} title="Review selected counter reconciliations" centered size="xl" closeOnClickOutside={!saving} closeOnEscape={!saving}>
      {bulkPreview && <Stack>
        <Text ta="center" fw={600}>{bulkPreview.length} selected counter(s)</Text>
        <Text size="sm" ta="center">All selected counters are applied together. If any comparison has changed or needs review, none are reconciled. Attendance, cash, Walk-Ins and payments are preserved.</Text>
        <ScrollArea.Autosize mah="min(40vh, 360px)" type="auto"><Accordion variant="separated" styles={{ label: { textAlign: 'center' } }}>{bulkPreview.map(row => <Accordion.Item key={row.key} value={row.key}>
          <Accordion.Control>{row.date} · {row.product} · #{row.counterId} · Saved {row.savedGuests} → Current {row.currentGuests}</Accordion.Control>
          <Accordion.Panel><Changes changes={row.changes} /></Accordion.Panel>
        </Accordion.Item>)}</Accordion></ScrollArea.Autosize>
        <Textarea label="Reason for bulk reconciliation" required minRows={2} maxLength={1000} value={reason} onChange={e => setReason(e.currentTarget.value)} />
        {saveError && <Alert color="red">{saveError}<Button mt="xs" size="xs" variant="light" onClick={() => { setBulkPreview(null); setSelectedKeys([]); reload(); }}>Refresh comparison</Button></Alert>}
        <Group justify="center"><Button variant="default" disabled={saving} onClick={() => setBulkPreview(null)}>Cancel</Button>
          <Button loading={saving} disabled={reason.trim().length < 5 || bulkPreview.length > bulkLimit} onClick={() => void applyBulk()}>Reconcile selected counters</Button></Group>
      </Stack>}
    </Modal>
  </Paper>;
}
