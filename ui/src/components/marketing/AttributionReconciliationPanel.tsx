import { useCallback, useEffect, useState } from 'react';
import { Accordion, Alert, Badge, Button, Group, Loader, Pagination, ScrollArea, Stack, Table, Text } from '@mantine/core';
import { useAppSelector } from '../../store/hooks';
import { fetchAttributionReport, runAttributionLookup, type AttributionReport } from '../../api/adsAttribution';

const labels: Record<string, string> = { utm_source: 'Source', utm_medium: 'Medium', utm_campaign: 'Campaign', utm_term: 'Matched keyword', utm_content: 'Content', google_ads_ad_id: 'Ad ID' };
const fieldLabel = (field: string) => labels[field] ?? field;
const dateLabel = (value: string | null) => value ? new Date(value).toLocaleString() : 'Not run yet';

export default function AttributionReconciliationPanel() {
  const role = useAppSelector(state => state.session.roleSlug);
  const allowed = role === 'admin' || role === 'owner';
  const [opened, setOpened] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AttributionReport | null>(null);
  const [loading, setLoading] = useState(false), [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null), [result, setResult] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true); setError(null);
    try { setData(await fetchAttributionReport(page)); }
    catch { setError('Unable to load attribution diagnostics. Try refreshing.'); }
    finally { setLoading(false); }
  }, [page]);
  useEffect(() => { if (allowed && opened) void refresh(); }, [allowed, opened, refresh]);
  if (!allowed) return null;
  return <Accordion variant="contained" radius="lg" value={opened} onChange={setOpened} mt="lg">
    <Accordion.Item value="attribution">
      <Accordion.Control>Attribution checks {data ? <Badge ml="sm" color={data.total ? 'orange' : 'green'}>{data.total} unresolved</Badge> : null}</Accordion.Control>
      <Accordion.Panel><Stack gap="md">
        {error && <Alert color="red" title="Attribution checks unavailable">{error}</Alert>}
        <Group justify="center" wrap="wrap">
          {data && <Text size="sm">{data.config.enabled ? `Daily at ${data.config.time} · ${data.config.timezone}` : 'Automatic lookup disabled'}</Text>}
          <Button variant="light" loading={loading} onClick={() => void refresh()}>Refresh</Button>
          <Button loading={running} disabled={!data?.config.enabled || data?.runs.some(run => !run.finished_at)} onClick={async () => {
            setRunning(true); setError(null); setResult(null);
            try {
              const run = await runAttributionLookup();
              setResult(run.status === 'already_claimed' ? 'A lookup is already running.' : run.status === 'disabled' ? 'Automatic lookup is disabled.' : `${run.scanned ?? 0} bookings checked · ${run.recovered ?? 0} fields recovered`);
              await refresh();
            } catch { setError('Lookup failed. Refresh to inspect the recorded run error.'); }
            finally { setRunning(false); }
          }}>Run now</Button>
          <Button component="a" href="/settings/control-panel" variant="subtle">Schedule settings</Button>
        </Group>
        {result && <Alert color="blue">{result}</Alert>}
        {loading && !data && <Loader mx="auto" />}
        {data && <>
          <Text size="sm" c="dimmed" ta="center">Bookings from {dateLabel(data.config.startedAt)}</Text>
          {data.runs[0]?.error && <Alert color="red" title="Last lookup failed">{data.runs[0].error}</Alert>}
          {data.bookings.length ? <>
            <ScrollArea><Table miw={620} striped withTableBorder>
              <Table.Thead><Table.Tr><Table.Th>Booking</Table.Th><Table.Th>Missing fields</Table.Th><Table.Th>Attempts</Table.Th><Table.Th>Result</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>{data.bookings.map(row => <Table.Tr key={row.id}>
                <Table.Td>#{row.id}</Table.Td><Table.Td>{row.missing_fields.map(fieldLabel).join(', ')}</Table.Td>
                <Table.Td>{row.attempts ?? 0}/{data.config.attempts}</Table.Td><Table.Td>{row.message ?? 'Waiting for lookup'}{(row.attempts ?? 0) >= data.config.attempts && <Badge color="orange" ml="xs">Retry limit reached</Badge>}</Table.Td>
              </Table.Tr>)}</Table.Tbody>
            </Table></ScrollArea>
            <Pagination mx="auto" total={Math.max(1, Math.ceil(data.total / data.pageSize))} value={page} onChange={setPage} />
          </> : <Text ta="center">No incomplete attribution in this period.</Text>}
          {data.recoveries.length > 0 && <><Text fw={600}>Recently recovered fields</Text><ScrollArea><Table miw={700} striped withTableBorder>
            <Table.Thead><Table.Tr><Table.Th>Booking</Table.Th><Table.Th>Field</Table.Th><Table.Th>Recovered value</Table.Th><Table.Th>Evidence</Table.Th><Table.Th>Recovered at</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>{data.recoveries.map((row, i) => <Table.Tr key={`${row.run_id}-${row.booking_id}-${row.field}-${i}`}>
              <Table.Td>#{row.booking_id}</Table.Td><Table.Td>{fieldLabel(row.field)}</Table.Td><Table.Td>{row.recovered_value}</Table.Td>
              <Table.Td>{row.evidence.source === 'google_ads_exact_click' ? 'Exact Google Ads click' : 'Verified ad configuration'}<Text size="xs">Account …{row.evidence.accountId.slice(-4)} · Ad {row.evidence.adId}</Text></Table.Td><Table.Td>{dateLabel(row.recovered_at)}</Table.Td>
            </Table.Tr>)}</Table.Tbody>
          </Table></ScrollArea></>}
          {data.runs.length > 0 && <><Text fw={600}>Lookup history</Text><ScrollArea><Table miw={620} withTableBorder>
            <Table.Thead><Table.Tr><Table.Th>Started</Table.Th><Table.Th>Status</Table.Th><Table.Th>Bookings checked</Table.Th><Table.Th>Fields recovered</Table.Th><Table.Th>Unresolved bookings</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>{data.runs.map(run => <Table.Tr key={run.id}><Table.Td>{dateLabel(run.started_at)}</Table.Td><Table.Td>{run.status}{run.error && <Text c="red" size="xs">{run.error}</Text>}</Table.Td><Table.Td>{run.scanned}</Table.Td><Table.Td>{run.recovered}</Table.Td><Table.Td>{run.unresolved}</Table.Td></Table.Tr>)}</Table.Tbody>
          </Table></ScrollArea></>}
        </>}
      </Stack></Accordion.Panel>
    </Accordion.Item>
  </Accordion>;
}
