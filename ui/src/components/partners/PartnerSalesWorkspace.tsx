import PartnerPaymentHistory from './PartnerPaymentHistory';
import PartnerMobileBookingCard from './PartnerMobileBookingCard';
import portalStyles from './PartnerPortal.module.css';
import { Fragment, useEffect, useId, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { ActionIcon, Alert, Badge, Box, Button, Card, Collapse, Group, Loader, Modal, Pagination, ScrollArea, Select, SimpleGrid, Stack, Table, Tabs, Text, TextInput, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks';
import { IconArrowDown, IconArrowUp, IconArrowsSort, IconChevronDown, IconDownload, IconFilter, IconPlus, IconSearch, IconWallet } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { partnerApi, partnerError, type PartnerBookingRow, type PartnerOverview, type PartnerStatement } from '../../api/partners';
import type { PartnerFinanceRow, PartnerMonthlyRow, PartnerSaleRow, PartnerSalesReport } from '../../api/partnerReports';
import PartnerSalesTrend from './PartnerSalesTrend';
import AffiliatesPage from '../../pages/AffiliatesPage';
import { awaitingPartnerPayment, partnerExperienceDate, partnerBookingLabel, partnerTableCsv } from '../../utils/partnerTableExport';

type Mode = 'overview' | 'finance';
type TrendSnapshot = { scope: string; series: PartnerSalesReport['dailySeries']; currencies: PartnerSalesReport['summary']['currencies'] };
type SortColumn = { title: string; field: string };
const bookingSortFields = ['date', 'reference', 'source', 'experience', 'experience_date', 'guests', 'status', 'total', 'commission'];
const monthlySortFields = ['date', 'bookings', 'guests', 'total', 'refunded', 'commission', 'paid', 'outstanding', 'partner_owes', 'partner_credit'];

const label = (value: string) => value.replace(/_/g, ' ').replace(/\b[a-z]/g, character => character.toUpperCase());
const money = (value: number, currency = 'PLN') => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value);
const date = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium' }).format(new Date(value));
const bookingDate = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium', timeStyle: 'long', hourCycle: 'h23' }).format(new Date(value));
const monthLabel = (value: string) => dayjs(`${value}-01`).format('MMMM YYYY');
const centered = { input: { textAlign: 'center' as const }, option: { justifyContent: 'center' } };
const tableStyles = { th: { textAlign: 'center' as const }, td: { textAlign: 'center' as const, verticalAlign: 'middle' } };
const queryValue = (key: string, fallback = '') => new URLSearchParams(window.location.search).get(key) ?? fallback;

export default function PartnerSalesWorkspace({ mode, overview, version, onRefresh, onNewBooking, renderPartnerBooking, renderSettlementActions }: {
  mode: Mode; overview: PartnerOverview; version: string; onRefresh: () => void;
  onNewBooking?: () => void;
  renderPartnerBooking?: (row: PartnerBookingRow) => ReactNode; renderSettlementActions?: (row: PartnerStatement) => ReactNode;
}) {
  const mobile = useMediaQuery('(max-width: 48em)');
  const stackedFooter = useMediaQuery('(max-width: 64em)');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mobileSortOpen, setMobileSortOpen] = useState(false);
  const [report, setReport] = useState<PartnerSalesReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [trendSnapshot, setTrendSnapshot] = useState<TrendSnapshot | null>(null);
  const [source, setSource] = useState(() => queryValue('salesSource', 'all'));
  const [search, setSearch] = useState(() => queryValue('salesSearch'));
  const [filtersOpen, setFiltersOpen] = useState(() => queryValue('tableFilters') === '1' || Boolean(queryValue('salesSearch') || queryValue('salesPayment')));
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [status, setStatus] = useState(() => { const value = queryValue(mode === 'finance' ? 'statementStatus' : 'bookingStatus'); return value === 'all' ? '' : value; });
  const [paymentMode, setPaymentMode] = useState(() => queryValue('salesPayment'));
  const [productId, setProductId] = useState(() => queryValue('salesProduct'));
  const [currency, setCurrency] = useState(() => queryValue('salesCurrency'));
  const [sort, setSort] = useState(() => {
    const value = queryValue('salesSort', 'date_desc').replace(/^name_/, 'reference_');
    const match = /^(.+)_(asc|desc)$/.exec(value), fields = mode === 'finance' ? monthlySortFields : bookingSortFields;
    if (!match || !fields.includes(match[1])) return 'date_desc';
    return match[1] === 'total' && !overview.admin ? value.replace('total_', 'commission_') : value;
  });
  const [page, setPage] = useState(() => { const value = Number(queryValue(mode === 'finance' ? 'statementPage' : 'salesPage', '1')); return Number.isSafeInteger(value) && value > 0 ? value : 1; });
  const [limit, setLimit] = useState(() => { const value = Number(queryValue('salesLimit', '25')); return [10, 25, 50, 100].includes(value) ? value : 25; });
  const [startDate, setStartDate] = useState(() => queryValue('reportStart'));
  const [endDate, setEndDate] = useState(() => queryValue('reportEnd'));
  const [period, setPeriod] = useState(() => startDate || endDate ? 'custom' : 'all');
  const [range, setRange] = useState<[Date | null, Date | null]>(() => [startDate ? dayjs(startDate).toDate() : null, endDate ? dayjs(endDate).toDate() : null]);
  const [paying, setPaying] = useState<string | null>(null);
  const [managingPayouts, setManagingPayouts] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState<PartnerSaleRow | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<PartnerMonthlyRow | null>(null);
  const [paymentMonth, setPaymentMonth] = useState<PartnerMonthlyRow | null>(null);
  const [paymentSource, setPaymentSource] = useState<string | null>('partner');
  const view = mode === 'finance' ? 'monthly' : 'bookings';
  const appliedSearch = filtersOpen || stackedFooter ? debouncedSearch : '';
  const appliedPayment = filtersOpen || stackedFooter ? paymentMode : '';
  const historyId = useId();
  const monthHistoryId = (row: PartnerMonthlyRow) => `payment-history-${historyId}-${row.key}`;
  const toggleMonth = (row: PartnerMonthlyRow) => setSelectedMonth(current => current?.key === row.key ? null : row);
  const monthRowClick = (event: MouseEvent<HTMLElement>, row: PartnerMonthlyRow) => {
    if ((event.target as Element).closest('button,a,input,select,textarea,[role="button"]') || window.getSelection()?.toString()) return;
    toggleMonth(row);
  };
  useEffect(() => { setSelectedMonth(null); }, [source, appliedSearch, status, appliedPayment, productId, currency, startDate, endDate, page, limit]);
  const monthHistory = (row: PartnerMonthlyRow) => <Stack gap="md" onClick={event => event.stopPropagation()}>
    <Stack align="center" gap="sm"><Title order={5} ta="center">Payment History</Title>{overview.admin && <Button variant="light" leftSection={<IconWallet size={16}/>} disabled={Boolean(overview.preview)} onClick={() => { setPaymentMonth(row); setPaymentSource(source === 'affiliate' ? 'affiliate' : 'partner'); setPaying(String(overview.affiliateAccounts?.[0]?.userId ?? '')); }}>Record Payment</Button>}</Stack>
    <PartnerPaymentHistory partnerId={overview.partner.id} params={{ month: row.month, currency: row.currency, source, search: appliedSearch, status, paymentMode: appliedPayment, productId, startDate, endDate }} canManageInvoices={overview.admin} readOnly={Boolean(overview.preview)}/>
  </Stack>;
  const filtersId = `partner-table-filters-${overview.partner.id}-${mode}`;
  const trendScope = JSON.stringify([overview.partner.id, version, source, productId, currency, startDate, endDate, mode === 'overview' ? status : '']);
  const trend = trendSnapshot?.scope === trendScope ? trendSnapshot : null;
  const chartData = useMemo(() => trend?.series.map(point => ({ ...point, revenue: point.revenue ?? 0 })) ?? [], [trend]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const values: Record<string, string> = { salesSource: source === 'all' ? '' : source, salesSearch: filtersOpen || stackedFooter ? search : '', tableFilters: filtersOpen ? '1' : '',
      [mode === 'finance' ? 'statementStatus' : 'bookingStatus']: status, salesPayment: filtersOpen || stackedFooter ? paymentMode : '', salesProduct: productId,
      salesCurrency: currency, salesSort: sort === 'date_desc' ? '' : sort, salesLimit: limit === 25 ? '' : String(limit),
      reportStart: startDate, reportEnd: endDate, [mode === 'finance' ? 'statementPage' : 'salesPage']: page > 1 ? String(page) : '' };
    for (const [key, value] of Object.entries(values)) { if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); }
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [source, search, status, paymentMode, productId, currency, sort, limit, startDate, endDate, mode, page, filtersOpen, stackedFooter]);
  useEffect(() => {
    let active = true; setError(''); setLoading(true);
    partnerApi.get<PartnerSalesReport>(overview.partner.id, 'sales-report', { view, source, search: appliedSearch, status: status || undefined,
      paymentMode: appliedPayment || undefined, productId: productId || undefined, currency: currency || undefined, sort,
      page, limit, startDate: startDate || undefined, endDate: endDate || undefined })
      .then(value => { if (active) {
        setReport(value); if (page !== value.page) setPage(value.page);
        const nextTrend = { scope: trendScope, series: value.dailySeries, currencies: value.trendCurrencies ?? value.summary.currencies };
        setTrendSnapshot(current => current?.scope === nextTrend.scope && JSON.stringify(current) === JSON.stringify(nextTrend) ? current : nextTrend);
      } })
      .catch(e => { if (active) { setError(partnerError(e)); setReport(null); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [overview.partner.id, version, view, source, appliedSearch, status, appliedPayment, productId, currency, sort, page, limit, startDate, endDate, trendScope]);
  const change = <T,>(setter: (value: T) => void, value: T) => { setPage(1); setter(value); };
  const applyPeriod = (value: string | null) => {
    const next = value ?? 'all'; setPeriod(next); setPage(1); if (next === 'custom') return;
    const from = next === 'month' ? dayjs().startOf('month') : next === 'last_month' ? dayjs().subtract(1, 'month').startOf('month') : null;
    const to = next === 'last_month' ? dayjs().subtract(1, 'month').endOf('month') : dayjs();
    setStartDate(from?.format('YYYY-MM-DD') ?? ''); setEndDate(from ? to.format('YYYY-MM-DD') : ''); setRange(from ? [from.toDate(), to.toDate()] : [null, null]);
  };
  const monthlyRows = (report?.rows ?? []) as PartnerMonthlyRow[];
  const saleRows = (report?.rows ?? []) as PartnerSaleRow[];
  const statusOptions = mode === 'finance' ? ['outstanding', 'partially_paid', 'settled', 'paid', 'awaiting_payment', 'no_commission']
    : ['requested', 'approved', 'pending', 'pending_payment', 'confirmed', 'amended', 'rebooked', 'completed', 'no_show', 'cancelled', 'refunded', 'disputed', 'expired', 'rejected', 'unknown'];
  const statusControl = <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} style={{ gridColumn: mobile ? '1 / -1' : undefined }} aria-label="Sales status" styles={centered} allowDeselect={false} value={status || 'all'} onChange={value => change(setStatus, value === 'all' ? '' : value ?? '')} data={[{ value: 'all', label: 'All Statuses' }, ...statusOptions.map(value => ({ value, label: label(value) }))]}/>;
  const columns: SortColumn[] = mode === 'finance'
    ? [{ title: 'Month', field: 'date' }, { title: 'Bookings', field: 'bookings' }, { title: 'Guests', field: 'guests' },
      ...(overview.admin ? [{ title: 'Booking Value', field: 'total' }, { title: 'Refunded', field: 'refunded' }] : []),
      { title: 'Commission', field: 'commission' }, { title: 'Paid', field: 'paid' }, { title: 'Outstanding', field: 'outstanding' },
      { title: 'Partner Owes', field: 'partner_owes' }, { title: 'Partner Credit', field: 'partner_credit' }]
    : [{ title: 'Booking', field: 'reference' }, { title: 'Booking Date', field: 'date' }, { title: 'Source', field: 'source' },
      { title: 'Experience', field: 'experience' }, { title: 'Experience Date & Time', field: 'experience_date' }, { title: 'Guests', field: 'guests' },
      { title: 'Status', field: 'status' }, ...(overview.admin ? [{ title: 'Booking Value', field: 'total' }] : []), { title: 'Commission', field: 'commission' }];
  const changeSort = (field: string) => change(setSort, `${field}_${sort === `${field}_asc` ? 'desc' : 'asc'}`);
  const toggleFilters = () => {
    setFiltersOpen(current => !current);
    if (filtersOpen) { setSearch(''); setPaymentMode(''); setPage(1); }
  };
  const exportVisible = () => {
    if (!report || loading) return;
    const content = partnerTableCsv(mode, report.rows as Array<PartnerSaleRow | PartnerMonthlyRow>, overview.admin);
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url;
    link.download = mode === 'finance' ? 'partner-monthly-statements.csv' : 'partner-bookings.csv';
    link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const countControl = report && <Text ta="center" size="xs" c="dimmed" style={{ minWidth: 0, flex: mobile ? '1 1 0' : undefined }}>{report.count ? Math.min((report.page - 1) * report.limit + 1, report.count) : 0}-{Math.min(report.page * report.limit, report.count)} of {report.count} {mode === 'finance' ? 'monthly statements' : 'bookings'}</Text>;
  const paginationControl = report && report.count > 0 && <Pagination siblings={mobile ? 0 : 1} boundaries={1} value={report.page} onChange={setPage} disabled={loading} total={Math.max(1, Math.ceil(report.count / report.limit))}/>;
  const pageSizeControl = <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} aria-label="Sales rows per page" styles={centered} value={String(limit)} allowDeselect={false} onChange={value => change(setLimit, Number(value ?? 25))} data={[10, 25, 50, 100].map(value => ({ value: String(value), label: String(value) }))} w={110} style={{ flexShrink: 0 }}/>;
  return <Stack gap="md">
    {stackedFooter && <Group justify="center" gap="sm"><Button w={mobile ? "100%" : 112} variant={mobileFiltersOpen ? 'filled' : 'light'} leftSection={<IconFilter size={17}/>} aria-expanded={mobileFiltersOpen} aria-controls={`${filtersId}-general`} onClick={() => setMobileFiltersOpen(value => !value)}>Filters</Button></Group>}
    <Collapse in={!stackedFooter || mobileFiltersOpen}><Card id={`${filtersId}-general`} withBorder radius="lg" p={{ base: 'sm', sm: 'md' }}>
      <SimpleGrid cols={{ base: 2, lg: 4 + (period === 'custom' ? 1 : 0) + ((report?.currencies.length ?? 0) > 1 ? 1 : 0) }}>
        <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} aria-label="Sales source" styles={centered} value={source} onChange={value => change(setSource, value ?? 'all')} allowDeselect={false} data={[{ value: 'all', label: 'All sales' }, { value: 'partner', label: 'Integration Bookings' }, { value: 'affiliate', label: 'Affiliate Links Bookings' }]}/>
        <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} aria-label="Sales period" styles={centered} value={period} onChange={applyPeriod} allowDeselect={false} data={[{ value: 'all', label: 'All time' }, { value: 'month', label: 'This month' }, { value: 'last_month', label: 'Last month' }, { value: 'custom', label: 'Custom dates' }]}/>
        {period === 'custom' && <DatePickerInput style={{ gridColumn: mobile ? '1 / -1' : undefined }} aria-label="Report dates" valueFormat="D MMM YYYY" type="range" value={range} styles={centered} clearable placeholder="Choose dates" onChange={value => {
          setRange(value); if (value.every(date => date != null)) { setStartDate(dayjs(value[0]).format('YYYY-MM-DD')); setEndDate(dayjs(value[1]).format('YYYY-MM-DD')); setPage(1); }
          else if (value.every(date => date == null)) { setStartDate(''); setEndDate(''); setPage(1); }
        }}/>}
        <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} style={{ gridColumn: mobile ? '1 / -1' : undefined }} aria-label="Sales product" placeholder="All experiences" clearable searchable styles={centered} value={productId || null} onChange={value => change(setProductId, value ?? '')} data={(report?.products ?? overview.catalog).map(product => ({ value: String(product.id), label: product.name }))}/>
        {statusControl}
        {(report?.currencies.length ?? 0) > 1 && <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} style={{ gridColumn: mobile ? '1 / -1' : undefined }} aria-label="Sales currency" placeholder="All currencies" styles={centered} clearable value={currency || null} onChange={value => change(setCurrency, value ?? '')} data={report?.currencies ?? []}/>}

      </SimpleGrid>
      {stackedFooter && <SimpleGrid cols={{ base: 1, sm: 2 }} mt="md"><TextInput aria-label="Search partner sales" placeholder="Booking ID or experience" styles={centered} leftSection={<IconSearch size={16}/>} value={search} onChange={event => { setFiltersOpen(true); change(setSearch, event.currentTarget.value); }}/><Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} aria-label="Sales payment arrangement" placeholder="All payment arrangements" styles={centered} clearable value={paymentMode || null} onChange={value => { setFiltersOpen(true); change(setPaymentMode, value ?? ''); }} data={[{ value: 'platform', label: 'Customer pays OmniLodge' }, { value: 'partner', label: 'Customer paid partner' }, { value: 'arrival', label: 'Pay at arrival' }, { value: 'affiliate', label: 'Affiliate Links Bookings' }]}/></SimpleGrid>}
    </Card></Collapse>
    {mode === 'overview' && trend && <PartnerSalesTrend data={chartData} currencies={trend.currencies}/>}
    {mode === 'overview' && !trend && !error && <Loader mx="auto"/>}
    <Card withBorder radius="lg" p={{ base: 'xs', sm: 'md' }}><Stack>
      <Box style={{ display: 'grid', gridTemplateColumns: stackedFooter ? '36px minmax(0, 1fr) 36px' : 'minmax(112px, 1fr) auto minmax(112px, 1fr)', alignItems: 'center', gap: 8 }}>
        {stackedFooter ? <Tooltip label="Sort"><ActionIcon size={36} variant={mobileSortOpen ? 'filled' : 'light'} aria-label="Sort" aria-expanded={mobileSortOpen} aria-controls={`${filtersId}-sort`} onClick={() => setMobileSortOpen(value => !value)}><IconArrowsSort size={19}/></ActionIcon></Tooltip> : <Tooltip label={filtersOpen ? 'Hide Table Filters' : 'Show Table Filters'}><ActionIcon size={36} variant={filtersOpen ? 'filled' : 'light'} aria-label="Toggle Table Filters" aria-pressed={filtersOpen} aria-expanded={filtersOpen} aria-controls={filtersId} onClick={toggleFilters}><IconFilter size={19}/></ActionIcon></Tooltip>}
        <Title order={3} size={mode === 'finance' ? 'h4' : 'h3'} ta="center">{mode === 'finance' ? 'Monthly Statements' : 'Bookings'}</Title>
        <Tooltip label="Export Visible Data">{stackedFooter ? <ActionIcon size={36} variant="light" aria-label="Export Visible Data" disabled={loading || !report?.count || (filtersOpen && search !== debouncedSearch)} onClick={exportVisible}><IconDownload size={19}/></ActionIcon>
          : <Button variant="light" radius="md" h={36} miw={112} px={12} aria-label="Export Visible Data" style={{ justifySelf: 'end' }}
            styles={{ inner: { gap: 8 }, section: { marginInlineEnd: 0, flexShrink: 0 }, label: { flexShrink: 0 } }}
            leftSection={<IconDownload size={17}/>} disabled={loading || !report?.count || (filtersOpen && search !== debouncedSearch)} onClick={exportVisible}>Export</Button>}</Tooltip>
      </Box>
      <div id={filtersId} hidden={stackedFooter || !filtersOpen}>{!stackedFooter && filtersOpen && <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput aria-label="Search partner sales" placeholder="Booking ID or experience" styles={centered} leftSection={<IconSearch size={16}/>} value={search} onChange={e => change(setSearch, e.currentTarget.value)}/>
        <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} aria-label="Sales payment arrangement" placeholder="All payment arrangements" styles={centered} clearable value={paymentMode || null} onChange={value => change(setPaymentMode, value ?? '')} data={[{ value: 'platform', label: 'Customer pays OmniLodge' }, { value: 'partner', label: 'Customer paid partner' }, { value: 'arrival', label: 'Pay at arrival' }, { value: 'affiliate', label: 'Affiliate Links Bookings' }]}/>
      </SimpleGrid>}</div>
      {mode === 'finance' && overview.admin && Boolean(overview.affiliateAccounts?.length) && <Group justify="center"><Button leftSection={<IconWallet size={16}/>} onClick={() => { setPaying(String(overview.affiliateAccounts![0].userId)); setManagingPayouts(true); }}>Affiliate payout</Button></Group>}
      {error && <Alert color="red">{error}</Alert>}
      {loading ? <Loader mx="auto"/> : report && (!report.count ? <Text ta="center" c="dimmed" py="xl">No {mode === 'finance' ? 'monthly statements' : 'bookings'} match these filters.</Text> : <>
        {stackedFooter ? <>
          <Collapse in={mobileSortOpen}><div id={`${filtersId}-sort`} className={portalStyles.sortOptions} aria-label="Sort Records">{columns.map(column => <UnstyledButton key={column.field} className={portalStyles.sortOption} data-active={sort.startsWith(column.field + '_') || undefined} aria-label={`Sort by ${column.title} ${sort === `${column.field}_asc` ? 'descending' : 'ascending'}`} onClick={() => changeSort(column.field)}>
            {column.title}{sort === `${column.field}_asc` ? <IconArrowUp size={14}/> : sort === `${column.field}_desc` ? <IconArrowDown size={14}/> : <IconArrowsSort size={14}/>}</UnstyledButton>)}</div></Collapse>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {mode === 'finance' ? monthlyRows.map(row => <Card key={row.key} withBorder radius="md" className={portalStyles.recordCard} onClick={event => monthRowClick(event, row)} style={{ cursor: 'pointer', gridColumn: selectedMonth?.key === row.key ? '1 / -1' : undefined }}><Stack gap="md">
              <Group justify="space-between" wrap="nowrap" style={{ display: 'grid', gridTemplateColumns: '40px minmax(0, 1fr) 40px' }}><Box aria-hidden/><Title order={4} ta="center">{monthLabel(row.month)}</Title><ActionIcon size={40} variant={selectedMonth?.key === row.key ? 'light' : 'subtle'} aria-label={`Payment history for ${monthLabel(row.month)}`} aria-expanded={selectedMonth?.key === row.key} aria-controls={monthHistoryId(row)} onClick={() => toggleMonth(row)}><IconChevronDown size={20} style={{ transform: selectedMonth?.key === row.key ? 'rotate(180deg)' : undefined, transition: 'transform 150ms' }}/></ActionIcon></Group>
              <dl className={portalStyles.recordDetails}>
                {[{ title: 'Bookings', value: row.bookings }, { title: 'Guests', value: row.guests },
                  ...(overview.admin ? [{ title: 'Booking Value', value: money(row.value ?? 0, row.currency) }, { title: 'Refunded', value: money(row.refunded ?? 0, row.currency) }] : []),
                  { title: 'Commission', value: money(row.commission, row.currency) }, { title: 'Paid', value: money(row.paid, row.currency) }, { title: 'Outstanding', value: money(row.outstanding, row.currency) },
                  { title: 'Partner Owes', value: money(row.partnerOwes, row.currency) }, { title: 'Partner Credit', value: money(row.partnerCredit, row.currency) }
                ].map(item => <div key={item.title}><dt>{item.title}</dt><dd>{item.value}</dd></div>)}
              </dl>
              <Collapse in={selectedMonth?.key === row.key} id={monthHistoryId(row)} role="region" aria-label={`${monthLabel(row.month)} payment history`}>{selectedMonth?.key === row.key && <Box pt="md" style={{ borderTop: '1px solid var(--mantine-color-gray-3)' }}>{monthHistory(row)}</Box>}</Collapse>
            </Stack></Card>) : saleRows.map(row => <PartnerMobileBookingCard key={row.key} row={row} admin={overview.admin} onDetails={row.partnerBooking && renderPartnerBooking ? () => setSelectedBooking(row) : undefined}/>)}
          </SimpleGrid>
        </> : <>
        <ScrollArea><Table miw={mode === 'finance' ? overview.admin ? 1250 : 950 : overview.admin ? 1400 : 1220} withTableBorder highlightOnHover styles={tableStyles}><Table.Thead><Table.Tr>
          {columns.map(column => <SortHeader key={column.field} column={column} sort={sort} onSort={changeSort} disabled={loading}/>)}
          {mode === 'overview' && <Table.Th aria-label="Actions"/>}
        </Table.Tr></Table.Thead><Table.Tbody>
          {mode === 'finance' ? monthlyRows.map((row, index) => <Fragment key={row.key}><Table.Tr bg={selectedMonth?.key === row.key ? 'blue.0' : index % 2 ? 'gray.0' : undefined} onClick={event => monthRowClick(event, row)} style={{ cursor: 'pointer' }}><Table.Td><UnstyledButton fw={700} aria-label={`Payment history for ${monthLabel(row.month)}`} aria-expanded={selectedMonth?.key === row.key} aria-controls={monthHistoryId(row)} onClick={() => toggleMonth(row)}><Group gap="xs" wrap="nowrap"><IconChevronDown size={17} style={{ flexShrink: 0, transform: selectedMonth?.key === row.key ? 'rotate(180deg)' : undefined, transition: 'transform 150ms' }}/>{monthLabel(row.month)}</Group></UnstyledButton></Table.Td><Table.Td>{row.bookings}</Table.Td><Table.Td>{row.guests}</Table.Td>
            {[...(overview.admin ? [row.value ?? 0, row.refunded ?? 0] : []), row.commission, row.paid, row.outstanding, row.partnerOwes, row.partnerCredit].map((amount, i) => <Table.Td key={i}>{money(amount, row.currency)}</Table.Td>)}
            </Table.Tr>{selectedMonth?.key === row.key && <Table.Tr><Table.Td colSpan={columns.length} bg="gray.0" p="lg"><Box id={monthHistoryId(row)} role="region" aria-label={`${monthLabel(row.month)} payment history`}>{monthHistory(row)}</Box></Table.Td></Table.Tr>}</Fragment>)
            : saleRows.flatMap((row, bookingIndex) => {
              const experiences = row.experiences?.length ? row.experiences : [{ product: row.products.join(', ') || '-', date: '', time: '', guests: row.guests }];
              const awaitingPayment = awaitingPartnerPayment(row);
              return experiences.map((item, index) => <Table.Tr key={`${row.key}:${index}`} bg={bookingIndex % 2 ? 'var(--mantine-color-default-hover)' : undefined}>
                {index === 0 && <><Table.Td rowSpan={experiences.length}><Text fw={700} size="sm" style={{ whiteSpace: 'nowrap' }}>{partnerBookingLabel(row)}</Text></Table.Td>
                  <Table.Td rowSpan={experiences.length} style={{ whiteSpace: 'nowrap' }}>{bookingDate(row.date)}</Table.Td>
                  <Table.Td rowSpan={experiences.length}><Badge size="xs" variant="light" color={row.source === 'affiliate' ? 'violet' : 'blue'}>{row.source === 'affiliate' ? 'Affiliate Links Bookings' : 'Integration Bookings'}</Badge></Table.Td></>}
                <Table.Td><Text size="sm" fw={600}>{item.product}</Text></Table.Td>
                <Table.Td style={{ whiteSpace: 'nowrap' }}>{partnerExperienceDate(item)}</Table.Td>
                {index === 0 && <><Table.Td rowSpan={experiences.length}>{row.guests}</Table.Td>
                  <Table.Td rowSpan={experiences.length}><Stack gap={4} align="center"><Badge variant="light" color={row.status === 'cancelled' ? 'red' : row.status === 'confirmed' ? 'teal' : 'gray'}>{label(row.status)}</Badge>
                    {awaitingPayment && <Badge size="xs" variant="light" color="orange" tt="none">Awaiting Payment</Badge>}
                  </Stack></Table.Td>
                  {overview.admin && <Table.Td rowSpan={experiences.length}>{money(row.total ?? 0, row.currency)}</Table.Td>}
                  <Table.Td rowSpan={experiences.length}>{money(row.commission, row.currency)}</Table.Td>
                  <Table.Td rowSpan={experiences.length}>{row.partnerBooking && renderPartnerBooking && <Button size="compact-xs" variant="light" onClick={() => setSelectedBooking(row)}>Details</Button>}</Table.Td></>}
              </Table.Tr>);
            })}
        </Table.Tbody></Table></ScrollArea>
        </>}
      </>)}
      <Box style={{ display: 'grid', gridTemplateColumns: onNewBooking && !stackedFooter ? 'minmax(0, 1fr) auto minmax(0, 1fr)' : '1fr', alignItems: 'center', gap: 12 }}>
      <Box style={{ gridColumn: onNewBooking && !stackedFooter ? 2 : 1 }}>
        {mobile ? <Stack gap="sm"><Group justify="center">{paginationControl}</Group><SimpleGrid cols={2} spacing="sm" style={{ alignItems: 'center' }}><Group justify="center">{countControl}</Group><Group justify="center">{pageSizeControl}</Group></SimpleGrid></Stack>
          : <Group justify="center" gap="sm">{countControl}{paginationControl}{pageSizeControl}</Group>}
      </Box>
      {onNewBooking && <Button leftSection={<IconPlus size={16}/>} style={{ justifySelf: 'end' }} onClick={onNewBooking}>New Booking</Button>}
      </Box>
    </Stack></Card>
    <Modal opened={!!selectedBooking} onClose={() => setSelectedBooking(null)} title={selectedBooking ? partnerBookingLabel(selectedBooking) : 'Booking'} size="xl" className={portalStyles.portal} fullScreen={Boolean(mobile)} centered>
      {selectedBooking?.partnerBooking && renderPartnerBooking?.(selectedBooking.partnerBooking)}
    </Modal>
    <Modal opened={!!paymentMonth} onClose={() => { setPaymentMonth(null); onRefresh(); }} title={paymentMonth ? `Record Payment - ${monthLabel(paymentMonth.month)}` : 'Record Payment'} className={portalStyles.portal} fullScreen={Boolean(mobile)} size="xl" centered>
      {paymentMonth && overview.admin && <Stack>
        <Tabs value={paymentSource} onChange={setPaymentSource} keepMounted={false}><Tabs.List><Tabs.Tab value="partner">Integration Bookings</Tabs.Tab>{!!overview.affiliateAccounts?.length && <Tabs.Tab value="affiliate">Affiliate Links Bookings</Tabs.Tab>}</Tabs.List>
          <Tabs.Panel value="partner" pt="md"><MonthlyLedger partnerId={overview.partner.id} month={paymentMonth} source="partner" search={appliedSearch} status={status} paymentMode={appliedPayment} productId={productId} startDate={startDate} endDate={endDate} version={version} renderActions={renderSettlementActions}/></Tabs.Panel>
          <Tabs.Panel value="affiliate" pt="md"><Stack>{(overview.affiliateAccounts?.length ?? 0) > 1 && <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Affiliate" value={paying} onChange={setPaying} data={overview.affiliateAccounts!.map(account => ({ value: String(account.userId), label: account.name }))}/>} {paying && <AffiliatesPage key={`${paying}-${paymentMonth.month}`} title="Partner Commission Payment" embedded sectionOnly="payouts" focusedAffiliateId={Number(paying)} initialDates={[`${paymentMonth.month}-01`, dayjs(`${paymentMonth.month}-01`).endOf('month').format('YYYY-MM-DD')]}/>}</Stack></Tabs.Panel>
        </Tabs>
      </Stack>}
    </Modal>
    <Modal opened={managingPayouts} onClose={() => { setManagingPayouts(false); onRefresh(); }} title="Affiliate payouts" size="xl" centered>
      <Stack>{(overview.affiliateAccounts?.length ?? 0) > 1 && <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} aria-label="Payout affiliate" value={paying} onChange={setPaying} data={overview.affiliateAccounts!.map(account => ({ value: String(account.userId), label: account.name }))} styles={centered}/>}
        {paying && <AffiliatesPage key={`${paying}-${startDate}-${endDate}`} title="Affiliate payouts" embedded sectionOnly="payouts" focusedAffiliateId={Number(paying)} initialDates={[startDate || '2000-01-01', endDate || dayjs().format('YYYY-MM-DD')]}/>}
      </Stack>
    </Modal>
  </Stack>;
}
function SortHeader({ column, sort, onSort, disabled }: { column: SortColumn; sort: string; onSort: (field: string) => void; disabled: boolean }) {
  const ascending = sort === `${column.field}_asc`, descending = sort === `${column.field}_desc`;
  const Icon = ascending ? IconArrowUp : descending ? IconArrowDown : IconArrowsSort;
  return <Table.Th scope="col" aria-sort={ascending ? 'ascending' : descending ? 'descending' : 'none'}>
    <UnstyledButton w="100%" disabled={disabled} onClick={() => onSort(column.field)} aria-label={`Sort by ${column.title} ${ascending ? 'descending' : 'ascending'}`}>
      <Group gap={5} justify="center" wrap="nowrap"><Text span fw={700} size="sm">{column.title}</Text><Icon aria-hidden size={14} style={{ flexShrink: 0 }} color={ascending || descending ? 'var(--mantine-color-blue-6)' : 'var(--mantine-color-dimmed)'}/></Group>
    </UnstyledButton>
  </Table.Th>;
}
function MonthlyLedger({ partnerId, month, source, search, status, paymentMode, productId, startDate, endDate, version, renderActions }: {
  partnerId: number; month: PartnerMonthlyRow; source: string; search: string; status: string; paymentMode: string; productId: string; startDate: string; endDate: string; version: string; renderActions?: (row: PartnerStatement) => ReactNode;
}) {
  const compact = useMediaQuery('(max-width: 64em)');
  const [report, setReport] = useState<PartnerSalesReport | null>(null), [error, setError] = useState(''), [page, setPage] = useState(1);
  useEffect(() => {
    let active = true; setReport(null); setError('');
    const monthStart = `${month.month}-01`, monthEnd = dayjs(monthStart).endOf('month').format('YYYY-MM-DD');
    partnerApi.get<PartnerSalesReport>(partnerId, 'sales-report', { view: 'finance', source, search, status, paymentMode, productId, currency: month.currency, page, limit: 25,
      startDate: startDate > monthStart ? startDate : monthStart, endDate: endDate && endDate < monthEnd ? endDate : monthEnd })
      .then(value => { if (active) setReport(value); }).catch(e => { if (active) setError(partnerError(e)); });
    return () => { active = false; };
  }, [partnerId, month, source, search, status, paymentMode, productId, startDate, endDate, version, page]);
  return <Stack>{error && <Alert color="red">{error}</Alert>}{!report && !error && <Loader mx="auto"/>}{report && <>
    {!report.count ? <Text ta="center" c="dimmed" py="lg">No Entries Found</Text> : compact ? <SimpleGrid cols={{ base: 1, sm: 2 }}>{(report.rows as PartnerFinanceRow[]).map(row => <Card withBorder radius="md" key={row.key} className={portalStyles.recordCard}><Stack gap="md">
      <div><Text fw={700} size="sm">{row.reference}</Text><Text c="dimmed" size="xs">{row.kind === 'payout' ? 'Paid' : 'Booked'} {date(row.date)}</Text></div>
      <Badge variant="light" tt="none" style={{ alignSelf: 'start' }}>{row.kind === 'payout' ? 'Affiliate Payout' : row.source === 'affiliate' ? 'Affiliate Links Bookings' : 'Integration Bookings'}</Badge>
      <dl className={portalStyles.recordDetails}>{[
        { title: 'Commission', amount: row.commission }, { title: 'Paid', amount: row.kind === 'booking' ? row.transferred : null },
        { title: 'Payout Transaction', amount: row.kind === 'payout' ? row.transferred : null }, { title: 'Outstanding', amount: row.outstanding },
      ].map(item => <div key={item.title}><dt>{item.title}</dt><dd>{item.amount == null ? '-' : money(item.amount, row.currency)}</dd></div>)}</dl>
      {row.statement && <Group gap="xs">{renderActions?.(row.statement)}</Group>}
    </Stack></Card>)}</SimpleGrid> : <ScrollArea><Table miw={900} striped withTableBorder styles={tableStyles}><Table.Thead><Table.Tr>{['Date', 'Entry', 'Reference', 'Commission', 'Paid', 'Payout transaction', 'Outstanding', ''].map((h, i) => <Table.Th key={i}>{label(h)}</Table.Th>)}</Table.Tr></Table.Thead><Table.Tbody>
    {(report.rows as PartnerFinanceRow[]).map(row => <Table.Tr key={row.key}><Table.Td>{date(row.date)}<Text size="xs" c="dimmed">{row.kind === 'payout' ? 'Payment Date' : 'Booking Date'}</Text></Table.Td><Table.Td>{row.kind === 'payout' ? 'Affiliate payout' : row.source === 'affiliate' ? 'Affiliate Links Bookings' : 'Integration Bookings'}</Table.Td><Table.Td>{row.reference}</Table.Td>
      {[row.commission, row.kind === 'booking' ? row.transferred : null, row.kind === 'payout' ? row.transferred : null, row.outstanding].map((amount, i) => <Table.Td key={i}>{amount == null ? '-' : money(amount, row.currency)}</Table.Td>)}<Table.Td>{row.statement && renderActions?.(row.statement)}</Table.Td></Table.Tr>)}
    </Table.Tbody></Table></ScrollArea>}
    <Pagination siblings={compact ? 0 : 1} value={page} onChange={setPage} total={Math.max(1, Math.ceil(report.count / report.limit))} mx="auto"/>
  </>}</Stack>;
}
