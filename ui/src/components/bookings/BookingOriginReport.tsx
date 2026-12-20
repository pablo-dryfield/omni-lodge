import { useCallback, useMemo, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Collapse, Group, Loader, MultiSelect, Paper, Popover, SegmentedControl,
  SimpleGrid, Stack, Text, Tooltip } from '@mantine/core';
import { IconArrowDown, IconChartBar, IconFilter, IconInfoCircle, IconSettings } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MantineReactTable, useMantineReactTable, type MRT_ColumnDef, type MRT_SortingState } from 'mantine-react-table';
import type { RevenueBookingRow } from './RevenueBookingsTable';
import { buildOriginReport, cloneOriginFilters, cloneOriginRules, describeOriginRule, emptyOriginFilters, formatOriginMoney, ORIGIN_FIELDS, originCurrency, originValue,
  originValueKey, originValueLabel, resolveBookingOrigin, selectOriginBookings, type OriginFilters, type OriginGroupField,
  type OriginGroup, type OriginRule, type OriginSelection } from '../../utils/bookingOriginReport';
import { fetchBookingOriginRules } from '../../api/bookingOriginReport';
import BookingOriginRulesEditor from './BookingOriginRulesEditor';
import BookingReportPagination from './BookingReportPagination';
import { centeredReportMultiSelect as centeredSelect } from './bookingReportStyles';
import classes from './BookingReportLayout.module.css';

type Props = { rows: RevenueBookingRow[]; onViewBookings: (selection: OriginSelection) => void };
const statusLabel = (value: string) => value.replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const MONEY_METRICS = [
  { key: 'revenue', label: 'Revenue' }, { key: 'discounts', label: 'Discount Amount' },
  { key: 'platformCommissions', label: 'Platform Commission' },
  { key: 'processingFees', label: 'Processing Fees' }, { key: 'tips', label: 'Tips' }, { key: 'refunded', label: 'Refunded' },
] as const;
const EMPTY_RULES: OriginRule[] = [];
const RULES_QUERY_KEY = ['booking-origin-rules'];

const BookingOriginReport = ({ rows, onViewBookings }: Props) => {
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [filters, setFilters] = useState<OriginFilters>(emptyOriginFilters);
  const [groupBy, setGroupBy] = useState<OriginGroupField[]>(['origin']);
  const [chosenOrigins, setChosenOrigins] = useState<Array<{ value: string; label: string }>>([]);
  const [editingOrigins, setEditingOrigins] = useState(false);
  const queryClient = useQueryClient();
  const rulesQuery = useQuery({ queryKey: RULES_QUERY_KEY, queryFn: ({ signal }) => fetchBookingOriginRules(signal), staleTime: 30000 });
  const rules = rulesQuery.data?.rules ?? EMPTY_RULES;
  const [sorting, setSorting] = useState<MRT_SortingState>([{ id: 'bookings', desc: true }]);
  const originChoices = useMemo(() => {
    const recorded = new Map(rows.map(row => {
      const origin = resolveBookingOrigin(row, []);
      return [origin.id, { value: origin.id, label: origin.label }] as const;
    }));
    const combined = new Map(rules.filter(rule => rule.enabled)
      .map(rule => [`rule:${rule.id}`, { value: `rule:${rule.id}`, label: `${rule.name} (Combined)` }]));
    // Keep selections visible across date changes or rule edits; zero matches
    // must not silently broaden the report back to every origin.
    chosenOrigins.forEach(choice => {
      const options = choice.value.startsWith('rule:') ? combined : recorded;
      if (!options.has(choice.value)) options.set(choice.value, choice);
    });
    return [
      { group: 'Origins', items: [...recorded.values()].sort((a, b) => a.label.localeCompare(b.label)) },
      { group: 'Combined Origins', items: [...combined.values()].sort((a, b) => a.label.localeCompare(b.label)) },
    ];
  }, [rows, rules, chosenOrigins]);
  const selectedOrigins = useMemo(() => chosenOrigins.length ? {
    ids: chosenOrigins.map(choice => choice.value),
    labels: chosenOrigins.map(choice => originChoices.flatMap(group => group.items)
      .find(option => option.value === choice.value)?.label ?? choice.label), rules,
  } : undefined, [chosenOrigins, originChoices, rules]);
  const snapshotSelection = useCallback((): OriginSelection => ({ filters: cloneOriginFilters(filters),
    ...(selectedOrigins ? { origins: { ...selectedOrigins, ids: [...selectedOrigins.ids],
      labels: [...selectedOrigins.labels], rules: cloneOriginRules(rules) } } : {}) }), [filters, selectedOrigins, rules]);
  const choices = useMemo(() => Object.fromEntries(ORIGIN_FIELDS.map(({ key }) => {
    const values = [...new Set(rows.map(row => originValue(row, key)))].sort((a, b) => (a ?? '').localeCompare(b ?? ''));
    // Keep an applied choice visible even if the Summary scope no longer contains it.
    const options = new Map(values.map(value => [originValueKey(value), originValueLabel(value)]));
    (filters.values[key] ?? []).forEach(value => {
      if (!options.has(value)) options.set(value, originValueLabel(JSON.parse(value) as string | null));
    });
    return [key, [...options].map(([value, label]) => ({ value, label }))];
  })), [rows, filters.values]);
  const statuses = useMemo(() => [...new Set([...rows.map(row => row.status), ...filters.statuses])].sort()
    .map(value => ({ value, label: statusLabel(value) })), [rows, filters.statuses]);
  const currencies = useMemo(() => [...new Set([...rows.map(row => originCurrency(row.currency)), ...filters.currencies])].sort(),
    [rows, filters.currencies]);
  const selectedRows = useMemo(() => selectOriginBookings(rows, { filters, origins: selectedOrigins }), [rows, filters, selectedOrigins]);
  const report = useMemo(() => buildOriginReport(selectedRows, groupBy, rules), [selectedRows, groupBy, rules]);
  const filterCount = ORIGIN_FIELDS.filter(({ key }) => filters.values[key]?.length).length
    + Number(filters.statuses.length > 0) + Number(filters.currencies.length > 0) + Number(chosenOrigins.length > 0);
  const columns = useMemo<MRT_ColumnDef<OriginGroup>[]>(() => [
    ...groupBy.map((field): MRT_ColumnDef<OriginGroup> => field === 'origin' || field === 'recordedOrigin' ? {
      id: field, header: field === 'origin' ? 'Combined Origin' : 'Origin', accessorFn: row => row[field].label, size: 220,
      Cell: ({ row }) => <Tooltip multiline maw={380} label={row.original[field].rule ? describeOriginRule(row.original[field].rule!) : 'Recorded source or discount code'}>
        <Text size="sm" fw={700} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{row.original[field].label}</Text>
      </Tooltip>,
    } : ({
      id: field, header: ORIGIN_FIELDS.find(item => item.key === field)!.label,
      accessorFn: row => originValueLabel(row.dimensions[field] ?? null), size: 200,
      Cell: ({ cell }) => <Text size="sm" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{cell.getValue<string>()}</Text>,
    })),
    { accessorKey: 'currency', header: 'Currency', size: 110 },
    ...([
      ['bookings', 'Bookings'], ['guests', 'Guests'], ['cancelled', 'Cancelled'],
    ] as const).map(([accessorKey, header]): MRT_ColumnDef<OriginGroup> => ({
      accessorKey, header, size: 130,
      Cell: ({ cell }) => <Text size="sm" fw={600}>{cell.getValue<number>().toLocaleString()}</Text>,
    })),
    ...MONEY_METRICS.map(({ key, label }): MRT_ColumnDef<OriginGroup> => ({
      id: key, header: label, size: 185,
      accessorFn: row => key === 'processingFees' || key === 'refunded'
        ? formatOriginMoney(row[key], row.currency) : row[key][row.currency] ?? 0,
      Cell: ({ row }) => <Stack gap={2} align="center"><Text size="sm" fw={key === 'revenue' ? 700 : 400} style={{ whiteSpace: 'normal' }}>
        {formatOriginMoney(row.original[key], row.original.currency, key === 'processingFees' ? row.original.missingProcessingFees : key === 'platformCommissions' ? row.original.missingPlatformCommissions : 0)}
      </Text>{key === 'processingFees' && row.original.missingProcessingFees > 0 && <Text size="xs" c="dimmed">
        {row.original.missingProcessingFees} not recorded</Text>}
        {key === 'platformCommissions' && row.original.missingPlatformCommissions > 0 && <Text size="xs" c="dimmed">
          {row.original.missingPlatformCommissions} not recorded</Text>}</Stack>,
    })),
    { id: 'actions', header: 'Details', columnDefType: 'display', size: 150, enableHiding: false,
      Cell: ({ row }) => <Button size="xs" variant="light"
        aria-label={`View ${row.original.bookings} bookings for ${groupBy.map(field => field === 'origin' || field === 'recordedOrigin' ? row.original[field].label : originValueLabel(row.original.dimensions[field] ?? null)).join(', ')} ${row.original.currency}`}
        onClick={() => onViewBookings({ ...snapshotSelection(), group: { ...row.original.dimensions }, currency: row.original.currency,
          ...(groupBy.includes('recordedOrigin') ? { recordedOrigin: { id: row.original.recordedOrigin.id, label: row.original.recordedOrigin.label } } : {}),
          ...(groupBy.includes('origin') ? { origin: { id: row.original.origin.id, label: row.original.origin.label, rules: cloneOriginRules(rules) } } : {}) })}>
        View Bookings
      </Button> },
  ], [groupBy, snapshotSelection, onViewBookings, rules]);
  const table = useMantineReactTable({
    columns, data: report.groups, enableGlobalFilter: false, enableColumnFilters: false,
    state: { sorting }, onSortingChange: setSorting,
    enableColumnActions: false, enableSorting: true, enableMultiSort: true, enableColumnResizing: true,
    enableStickyHeader: true, enableColumnOrdering: false, enableHiding: false,
    enableDensityToggle: false, enableFullScreenToggle: false, enableTopToolbar: false,
    paginationDisplayMode: 'pages', initialState: { density: 'xs', sorting: [{ id: 'bookings', desc: true }],
      pagination: { pageIndex: 0, pageSize: 10 } },
    mantineTableProps: { 'aria-label': 'Origin Report grouped bookings', striped: true, highlightOnHover: true, withColumnBorders: true },
    mantineTableHeadCellProps: { className: classes.headerCell, align: 'center', style: { textAlign: 'center', verticalAlign: 'middle' } },
    mantineTableBodyCellProps: { align: 'center', style: { textAlign: 'center', verticalAlign: 'middle' } },
    mantineTableContainerProps: { style: { maxHeight: 520 } }, mantinePaperProps: { withBorder: false, shadow: undefined },
    mantinePaginationProps: { rowsPerPageOptions: ['10', '25', '50', '100'], showRowsPerPage: false },
    renderBottomToolbar: ({ table }) => <BookingReportPagination table={table} pageSizes={[10, 25, 50, 100]} rowLabel="groups" />,
    renderEmptyRowsFallback: () => <Text ta="center" p="xl" c="dimmed">No bookings found for these origin filters.</Text>,
  });
  const countCards = (['bookings', 'guests', 'cancelled'] as const).map(key => ({ key,
    label: key === 'bookings' ? 'Bookings' : key === 'guests' ? 'Guests' : 'Cancelled',
    value: report.totals[key].toLocaleString() }));
  const cards = [...countCards.slice(0, 2), ...MONEY_METRICS.map(({ key, label }) => ({ key, label, value: formatOriginMoney(report.totals[key], undefined,
    key === 'processingFees' ? report.totals.missingProcessingFees : key === 'platformCommissions' ? report.totals.missingPlatformCommissions : 0) })), countCards[2]];
  const patch = (change: Partial<OriginFilters>) => setFilters(current => ({ ...current, ...change }));
  return <Paper className={classes.section} withBorder radius="lg" p={{ base: 'sm', sm: 'md' }} shadow="sm" aria-label="Origin Report">
    <Stack gap="md">
      <Stack gap="xs">
        <Group justify="center" align="center" gap="xs">
          <Tooltip label={filtersVisible ? 'Hide Origin Report filters' : 'Show Origin Report filters'}>
            <ActionIcon size="lg" variant={filtersVisible || filterCount ? 'filled' : 'light'}
              aria-label="Toggle Origin Report filters" aria-expanded={filtersVisible} onClick={() => setFiltersVisible(value => !value)}>
              <IconFilter size={18} />
            </ActionIcon>
          </Tooltip>
          <IconChartBar size={21} aria-hidden />
          <Text fw={800} size="lg" component="h3" m={0}>Origin Report</Text>
          {!!filterCount && <Badge variant="light">{filterCount} filters</Badge>}
          <Popover width={380} position="bottom" withArrow shadow="md">
            <Popover.Target><ActionIcon variant="subtle" aria-label="How Origin Report is calculated"><IconInfoCircle size={19} /></ActionIcon></Popover.Target>
            <Popover.Dropdown style={{ maxWidth: 'calc(100vw - 32px)' }}><Stack gap="xs">
              <Text fw={700}>Origin Report</Text>
              <Text size="sm">Uses every booking in the Summary’s selected dates, date basis and product types. Each booking is counted once; merged source bookings remain excluded.</Text>
              <Text size="sm">Combined origins bring different routes into one row. For example, Nomadtable can match Source = Nomadtable OR Discount Code = NOMADTABLE. Matching both still counts once. Rules run in priority order, with the first matching enabled origin receiving the booking. Unmatched bookings retain their source or discount label.</Text>
              <Text size="sm">Select individual origins, combined origins or both to filter the cards and table. Multiple selections match any selected origin and still count each booking once. Group By controls how those results are split into rows: Origin uses the recorded source or discount, while Combined Origin applies your configured rules.</Text>
              <Text size="sm">Bookings includes cancellations. Guests and Revenue exclude cancellations. Revenue uses the same booking base after channel commission as the Summary, before tips and processing fees. Explicitly unpaid bookings contribute no revenue. Discounts, supplier deductions or refunds already reflected in that base are not deducted again.</Text>
              <Text size="sm">Platform Commission uses the configured channel amount when available, otherwise the saved supplier amount, for noncancelled bookings. Missing commission amounts and processing fees are identified. Discounts, fees, tips and refunds remain separate recorded amounts, including cancelled bookings. Currencies are never converted or added together.</Text>
              <Text size="sm">“Not recorded” means no saved value. View Bookings applies these exact filters to the table below without changing the Summary totals above.</Text>
            </Stack></Popover.Dropdown>
          </Popover>
        </Group>
        <Group justify="center" align="center" gap="xs">
          {rulesQuery.data?.canManage && <Button size="sm" variant="subtle" leftSection={<IconSettings size={16} />}
            onClick={() => setEditingOrigins(true)}>Configure Origins</Button>}
          <Button size="sm" variant="light" leftSection={<IconArrowDown size={16} />} disabled={!selectedRows.length || !rulesQuery.data || rulesQuery.isError}
            onClick={() => onViewBookings(snapshotSelection())}>View Matching Bookings</Button>
        </Group>
      </Stack>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <MultiSelect className={classes.multiSelect} label="Origins" aria-label="Origin Report origins" placeholder={chosenOrigins.length ? undefined : 'All origins'} data={originChoices}
          value={chosenOrigins.map(choice => choice.value)} searchable clearable styles={centeredSelect}
          disabled={!rulesQuery.data || rulesQuery.isError} nothingFoundMessage="No origins found"
          onChange={values => {
            const options = originChoices.flatMap(group => group.items);
            setChosenOrigins(values.map(value => options.find(option => option.value === value)!));
            table.setPageIndex(0);
          }} />
        <MultiSelect className={classes.multiSelect} label="Group By" aria-label="Origin Report grouping" placeholder={groupBy.length ? undefined : 'Total by currency'} value={groupBy}
          data={[{ value: 'recordedOrigin', label: 'Origin' }, { value: 'origin', label: 'Combined Origin' },
            ...ORIGIN_FIELDS.map(({ key, label }) => ({ value: key, label }))]} clearable styles={centeredSelect}
          onChange={values => {
            setSorting([{ id: 'bookings', desc: true }]); setGroupBy(values as OriginGroupField[]); table.setPageIndex(0);
          }} />
      </SimpleGrid>
      <Collapse in={filtersVisible}>
        <Stack gap="sm" p="sm" style={{ background: 'var(--mantine-color-default-hover)', borderRadius: 'var(--mantine-radius-md)' }}>
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
            {ORIGIN_FIELDS.map(({ key, label }) => <MultiSelect className={classes.multiSelect} key={key} label={label} aria-label={`Origin Report ${label}`}
              placeholder={`All ${label.toLowerCase()} values`} data={choices[key]} value={filters.values[key] ?? []} searchable clearable
              nothingFoundMessage="No values in this Summary scope" styles={centeredSelect}
              onChange={values => patch({ values: { ...filters.values, [key]: values } })} />)}
            <MultiSelect className={classes.multiSelect} label="Booking Status" placeholder="All statuses" data={statuses} value={filters.statuses}
              onChange={values => patch({ statuses: values })} searchable clearable styles={centeredSelect} />
            <MultiSelect className={classes.multiSelect} label="Currency" placeholder="All currencies" data={currencies} value={filters.currencies}
              onChange={values => patch({ currencies: values })} searchable clearable styles={centeredSelect} />
            <Stack gap={5} justify="flex-end"><Text size="sm" fw={500}>Attribution Conditions</Text>
              <SegmentedControl fullWidth value={filters.match} onChange={value => patch({ match: value === 'any' ? 'any' : 'all' })}
                data={[{ value: 'all', label: 'All (AND)' }, { value: 'any', label: 'Any (OR)' }]} />
            </Stack>
          </SimpleGrid>
          <Group justify="center"><Button size="xs" variant="subtle" onClick={() => {
            setFilters(emptyOriginFilters()); setChosenOrigins([]); table.setPageIndex(0);
          }} disabled={!filterCount}>Clear Filters</Button></Group>
        </Stack>
      </Collapse>
      {rulesQuery.isLoading ? <Group justify="center" py="xl"><Loader size="sm" /><Text c="dimmed">Loading combined origins…</Text></Group>
        : rulesQuery.isError ? <Alert color="red" title="Origin Report unavailable">Combined origin rules could not be loaded.
          <Button size="xs" variant="subtle" onClick={() => void rulesQuery.refetch()}>Retry</Button></Alert>
        : <><SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
        {cards.map(card => <Paper key={card.key} withBorder radius="md" p="sm" ta="center">
          <Text size="xs" c="dimmed" fw={600}>{card.label}</Text>
          <Text size="lg" fw={700} mt={4} style={{ overflowWrap: 'anywhere' }}>{card.value}</Text>
          {card.key === 'processingFees' && report.totals.missingProcessingFees > 0 && <Text size="xs" c="dimmed">
            {report.totals.missingProcessingFees} fees not recorded</Text>}
          {card.key === 'platformCommissions' && report.totals.missingPlatformCommissions > 0 && <Text size="xs" c="dimmed">
            {report.totals.missingPlatformCommissions} not recorded</Text>}
        </Paper>)}
      </SimpleGrid>
      <Group justify="center">
        <Text size="xs" c="dimmed">{report.groups.length.toLocaleString()} groups · {report.totals.bookings.toLocaleString()} bookings</Text>
      </Group>
      <MantineReactTable table={table} /></>}
      {editingOrigins && rulesQuery.data?.canManage && <BookingOriginRulesEditor rules={rules} configKey={rulesQuery.data.configKey}
        rows={rows} onClose={() => setEditingOrigins(false)} onSaved={() => {
          setEditingOrigins(false); void queryClient.invalidateQueries({ queryKey: RULES_QUERY_KEY });
        }} />}
    </Stack>
  </Paper>;
};

export default BookingOriginReport;
