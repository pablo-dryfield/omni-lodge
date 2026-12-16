import { uploadFinanceFile } from '../actions/financeActions';
import portalStyles from '../components/partners/PartnerPortal.module.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Avatar, Badge, Button, Card, Container, FileButton, FileInput, Group, MultiSelect, Loader, Modal, NumberInput, ScrollArea, Select, SimpleGrid, Stack, Tabs, Text, Textarea, TextInput, Title } from '@mantine/core';
import { IconArrowLeft, IconBuildingStore, IconEye, IconPlus } from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import { useAppDispatch } from '../store/hooks';
import { navigateToPage } from '../actions/navigationActions';
import { PartnerBookingForm } from '../components/partners/PartnerBookingForm';
import { AgreementFields, PartnerAgreementForm } from '../components/partners/PartnerAgreementForm';
import { PartnerActivity } from '../components/partners/PartnerActivity';
import { PartnerIntegrations } from '../components/partners/PartnerIntegrations';
import { formatPartnerMoney, partnerApi, partnerError, paymentLabel, type PartnerAgreement, type PartnerBookingRow, type PartnerOverview, type PartnerStatement } from '../api/partners';
import AffiliateLinksPanel from '../components/affiliates/AffiliateLinksPanel';
import AffiliatePhotos from '../components/affiliates/AffiliatePhotos';
import PartnerSalesWorkspace from '../components/partners/PartnerSalesWorkspace';
import PartnerOfferingsHelp from '../components/partners/PartnerOfferingsHelp';
import PartnerCompanyDetails from '../components/partners/PartnerCompanyDetails';
import PartnerNotifications from '../components/partners/PartnerNotifications';
import PartnerTrackingLinkSetup from '../components/partners/PartnerTrackingLinkSetup';
import type { GenericPageProps } from '../types/general/GenericPageProps';

type Directory = Awaited<ReturnType<typeof partnerApi.list>>;
const labelStatus = (value: string) => value.replace(/_/g, ' ');
export default function PartnersPage({ title }: GenericPageProps) {
  const dispatch = useAppDispatch();
  const previewMode = new URLSearchParams(window.location.search).get('previewPartner') === '1';
  const previewHref = (enabled: boolean) => {
    const url = new URL(window.location.href);
    if (selected) url.searchParams.set('partnerId', String(selected));
    if (enabled) { url.searchParams.set('previewPartner', '1'); url.searchParams.delete('affiliateUserId'); if (['agreement', 'team', 'activity'].includes(url.searchParams.get('tab') ?? '')) url.searchParams.set('tab', 'bookings'); }
    else { url.searchParams.delete('previewPartner'); url.searchParams.delete('previewUserId'); }
    return url.pathname + url.search;
  };
  const mobile = useMediaQuery('(max-width: 48em)');
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [selected, setSelected] = useState<number | null>(() => { const id = Number(new URLSearchParams(window.location.search).get('partnerId')); return Number.isSafeInteger(id) && id > 0 ? id : null; });
  const [overview, setOverview] = useState<PartnerOverview | null>(null);
  const [tab, setTab] = useState<string | null>(() => { const params = new URLSearchParams(window.location.search); const value = params.get('tab'); if (['new', 'overview', 'statements', 'bookings'].includes(value ?? '')) return 'bookings'; if (value === 'affiliates') return params.get('affiliateSection') === 'links' ? 'affiliate-links' : 'bookings'; return ['offerings', 'import', 'team', 'integrations', 'agreement', 'activity', 'affiliate-links', 'photos', 'payment-details', 'notifications'].includes(value ?? '') ? value : 'bookings'; });
  const [bookingSection, setBookingSection] = useState<string | null>(() => { const params = new URLSearchParams(window.location.search); return params.get('bookingSection') === 'statements' || params.get('tab') === 'statements' || params.get('affiliateSection') === 'payouts' ? 'statements' : 'overview'; });
  const [affiliateUserId, setAffiliateUserId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('affiliateUserId'));
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete('affiliateSection');
    if (selected) url.searchParams.set('partnerId', String(selected));
    if (tab) url.searchParams.set('tab', tab);
    if (tab === 'bookings') url.searchParams.set('bookingSection', bookingSection ?? 'overview'); else url.searchParams.delete('bookingSection');
    if (affiliateUserId) url.searchParams.set('affiliateUserId', affiliateUserId); else url.searchParams.delete('affiliateUserId');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [selected, tab, affiliateUserId, bookingSection]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newBookingOpen, setNewBookingOpen] = useState(() => new URLSearchParams(window.location.search).get('tab') === 'new');
  const [newBookingBusy, setNewBookingBusy] = useState(false);
  const [channel, setChannel] = useState<string | null>(null);
  const [agreement, setAgreement] = useState<PartnerAgreement | null>(null);
  const [version, setVersion] = useState(0);
  const [bookingVersion, setBookingVersion] = useState(0);
  const requestVersion = useRef(0);
  const loadDirectory = useCallback(async () => { const data = await partnerApi.list(); setDirectory(data); setAgreement(current => current || data.defaultAgreement); setSelected(current => data.partners.some(partner => partner.id === current) ? current : data.partners[0]?.id || null); }, []);
  useEffect(() => { dispatch(navigateToPage('Partners')); void loadDirectory().catch(e => setError(partnerError(e))); }, [dispatch, loadDirectory]);
  useEffect(() => {
    const current = ++requestVersion.current; setOverview(null); setError('');
    if (!selected) return;
    partnerApi.get<PartnerOverview>(selected, 'overview').then(value => { if (requestVersion.current === current) setOverview(value); }).catch(e => { if (requestVersion.current === current) setError(partnerError(e)); });
  }, [selected, version]);
  useEffect(() => { if (overview && ((!overview.bulkImportEnabled && tab === 'import') || (!overview.admin && ['team', 'activity', 'agreement'].includes(tab ?? '')))) setTab('bookings'); }, [overview, tab]);
  const refresh = () => setVersion(value => value + 1);
  const run = async (fn: () => Promise<unknown>) => { if (previewMode) { setError('Partner preview is read-only. Return to administration to make changes.'); return; } setBusy(true); setError(''); try { await fn(); refresh(); } catch (e) { setError(partnerError(e)); } finally { setBusy(false); } };
  const [action, setAction] = useState<{ booking: PartnerBookingRow; kind: string } | null>(null);
  const [reason, setReason] = useState('');
  const [refundAmount, setRefundAmount] = useState<number | string>(0);
  const [refundReference, setRefundReference] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<string | null>('agent');
  const [offeringName, setOfferingName] = useState('');
  const [offeringProducts, setOfferingProducts] = useState<string[]>([]);
  const [packageModalOpen, setPackageModalOpen] = useState(false);
  useEffect(() => { setPackageModalOpen(false); setOfferingName(''); setOfferingProducts([]); }, [selected]);
  const [bulk, setBulk] = useState('[]');
  const [bulkFormat, setBulkFormat] = useState('json');
  const [bulkResult, setBulkResult] = useState<{ committed: boolean; results: Array<{ row: number; success: boolean; error?: string; result?: { total?: number; id?: number } }> } | null>(null);
  const [settlement, setSettlement] = useState<PartnerStatement | null>(null);
  const [settlementAction, setSettlementAction] = useState('settlement');
  const [settlementAmount, setSettlementAmount] = useState<number | string>(0);
  const [settlementReference, setSettlementReference] = useState('');
  const [settlementInvoice, setSettlementInvoice] = useState<File | null>(null);
  const [settlementInvoiceId, setSettlementInvoiceId] = useState<number | null>(null);
  const [settlementPaidDate, setSettlementPaidDate] = useState('');
  useEffect(() => { setSettlementInvoice(null); setSettlementInvoiceId(null); setSettlementPaidDate(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date())); }, [settlement?.id, settlementAction]);
  const outgoingSettlement = Boolean(settlement && ((settlementAction === 'settlement' && settlement.paymentMode !== 'partner') || (settlementAction === 'settlement-return' && settlement.paymentMode === 'partner')));

  const manager = overview?.admin || overview?.role === 'owner';
  const integrations = overview?.capabilities?.integrations === true || overview?.admin === true;
  const packagesEnabled = overview?.capabilities?.packages === true || overview?.admin === true;
  const canCreateBookings = overview?.capabilities?.createBookings === true || overview?.admin === true;
  useEffect(() => {
    if (!overview) return;
    if ((tab === 'photos' && !overview.affiliateAccounts?.length) || (tab === 'affiliate-links' && !overview.admin && !overview.affiliateAccounts?.length) || (tab === 'integrations' && !integrations) || (tab === 'offerings' && !packagesEnabled) || (tab === 'import' && !canCreateBookings) || (tab === 'payment-details' && !manager)) setTab('bookings');
    if (!canCreateBookings) setNewBookingOpen(false);
  }, [overview, tab, integrations, packagesEnabled, canCreateBookings, manager]);
  const affiliateAccounts = overview?.affiliateAccounts ?? [];
  const sections = [
    ['bookings', 'Bookings'],
    ...(overview?.admin || affiliateAccounts.length ? [['affiliate-links', 'Affiliate Links']] : []),
    ...(affiliateAccounts.length ? [['photos', 'Photos']] : []),
    ...(packagesEnabled ? [['offerings', 'Packages']] : []),
    ...(overview?.bulkImportEnabled && canCreateBookings ? [['import', 'Bulk import']] : []),
    ...(overview?.admin ? [['team', 'Team']] : []),
    ...(integrations ? [['integrations', 'Integrations']] : []),
    ...(manager ? [['payment-details', 'Payment Details']] : []),
    ['notifications', 'Notifications'],
    ...(overview?.admin ? [['agreement', 'Agreement'], ['activity', 'Activity']] : []),
  ];
  const selectedAffiliate = affiliateAccounts.find(account => String(account.userId) === affiliateUserId) ?? affiliateAccounts[0];
  const selectedPartner = directory?.partners.find(partner => partner.id === selected);
  const partnerPhotoUrl = selected && overview?.partner.id === selected && overview.profilePhoto ? partnerApi.profilePhotoUrl(selected, overview.profilePhoto.version) : null;
  const partnerInitials = (selectedPartner?.name ?? '').trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return <Container className={portalStyles.portal} fluid style={{ width: '100%', minWidth: 0, overflowX: 'clip' }} p={{ base: 'sm', sm: 'xl' }} maw={1500} mx="auto"><Stack gap="lg">
    <Card withBorder radius="lg" p={{ base: 'md', sm: 'lg' }} bg="blue.0">
      <div className={portalStyles.partnerHeader} data-admin={directory?.admin || undefined}>
        <Group className={portalStyles.partnerHeaderTitle} gap="md" wrap="nowrap"><IconBuildingStore size={32} style={{ flexShrink: 0 }}/><Title order={1} size="h2">{title}</Title></Group>
        {!!directory?.partners.length && <div className={portalStyles.partnerHeaderIdentity}>
          {directory.partners.length > 1 ? <Select aria-label="Partner company" searchable allowDeselect={false} value={selected ? String(selected) : null}
            leftSection={<Avatar src={partnerPhotoUrl} alt={`${selectedPartner?.name ?? 'Partner'} profile photo`} radius="xl" size={40} color="blue">{partnerInitials}</Avatar>} leftSectionWidth={52}
            classNames={{ option: portalStyles.centeredOption }}
            styles={{ root: { width: '100%', maxWidth: '100%' }, input: { height: 48, backgroundColor: 'transparent', borderColor: 'transparent', fontWeight: 600 } }}
            data={directory.partners.map(p => ({ value: String(p.id), label: `${p.name}${p.status === 'suspended' ? ' \u00b7 Suspended' : ''}` }))}
            onChange={value => { setSelected(value ? Number(value) : null); setAction(null); setSettlement(null); setBulkResult(null); setNewBookingOpen(false); }}/>
            : <Group justify="center" gap="sm" wrap="nowrap"><Avatar src={partnerPhotoUrl} alt={`${selectedPartner?.name ?? 'Partner'} profile photo`} radius="xl" size={40} color="blue" style={{ flexShrink: 0 }}>{partnerInitials}</Avatar><Text fw={600} ta={mobile ? "center" : undefined} style={{ overflowWrap: 'anywhere' }}>{selectedPartner?.name}</Text></Group>}
        </div>}
        {directory?.admin && <Group className={portalStyles.partnerHeaderActions} gap="sm">
          {selected && <Button component="a" href={previewHref(true)} onClick={event => { event.preventDefault(); window.location.assign(previewHref(true)); }} variant="light" leftSection={<IconEye size={16}/>}>View As Partner</Button>}
          <Button leftSection={<IconPlus size={16}/>} onClick={() => setCreating(true)}>Enable partner</Button>
        </Group>}
      </div>
    </Card>
    {previewMode && <Card withBorder radius="md" p="sm" bg="blue.0"><Group justify={mobile ? "center" : "space-between"} align="center"><Text fw={600} ta={mobile ? "center" : undefined}>Partner Preview{overview?.preview ? `: ${overview.preview.name}` : ''} <Text span size="sm" c="dimmed">(Read-only)</Text></Text><Button component="a" href={previewHref(false)} onClick={event => { event.preventDefault(); window.location.assign(previewHref(false)); }} variant="light" leftSection={<IconArrowLeft size={16}/>}>Return to Administration</Button></Group></Card>}
    {error && <Alert color="red" title="Unable to complete the request" withCloseButton onClose={() => setError('')}>{error}</Alert>}
    {!directory && !error && <Loader mx="auto" />}
    {directory && !directory.partners.length && <Card withBorder p="xl" ta="center"><Title order={3}>No partner companies yet</Title><Text c="dimmed" mt="xs">{directory.admin ? 'Enable an existing Channel as a partner, choose its products and set the commercial agreement.' : 'Ask your company owner to add your login to the partner team.'}</Text></Card>}
    {selected && !overview && !error && <Loader mx="auto" />}
    {overview && <>
      <Tabs value={tab} onChange={setTab} keepMounted={false} style={{ minWidth: 0, maxWidth: '100%' }}><ScrollArea className={portalStyles.desktopNavigation} type="auto" scrollbars="x" offsetScrollbars="x" w="100%" style={{ minWidth: 0, maxWidth: '100%' }}><Tabs.List justify="center" style={{ flexWrap: 'nowrap', minWidth: 'max-content' }}>{sections.map(([value, label]) => <Tabs.Tab key={value} value={value}>{label}</Tabs.Tab>)}</Tabs.List></ScrollArea><Select classNames={{ input: portalStyles.centeredInput, option: `${portalStyles.centeredOption} ${portalStyles.sectionOption}` }} className={portalStyles.mobileNavigation} aria-label="Partner Section" value={tab} onChange={setTab} allowDeselect={false} size="md" data={sections.map(([value, label]) => ({ value, label }))}/>
      {selected && selectedAffiliate && <Tabs.Panel value="photos" pt="lg">
        <AffiliatePhotos key={`${selected}-${selectedAffiliate.userId}`} partnerId={selected} userId={selectedAffiliate.userId}/>
      </Tabs.Panel>}
      <Tabs.Panel value="notifications" pt="lg"><PartnerNotifications key={selected} partnerId={selected!} readOnly={previewMode}/></Tabs.Panel>
      {manager && <Tabs.Panel value="payment-details" pt="lg"><PartnerCompanyDetails key={selected} partnerId={selected!} admin={overview.admin} readOnly={previewMode}/></Tabs.Panel>}
      {(overview.admin || affiliateAccounts.length > 0) && <Tabs.Panel value="affiliate-links" pt="lg"><Stack>
        {overview.admin && <PartnerTrackingLinkSetup key={selected} overview={overview} onEnabled={userId => { setAffiliateUserId(String(userId)); refresh(); }}/>}
        {overview.admin && affiliateAccounts.length > 1 && <Select aria-label="Tracking Link Account" value={String(selectedAffiliate?.userId ?? '')} onChange={setAffiliateUserId} allowDeselect={false} data={affiliateAccounts.map(account => ({ value: String(account.userId), label: account.name }))} styles={{ input: { textAlign: 'center' } }}/>}
        {selectedAffiliate && <AffiliateLinksPanel partnerId={selected!} key={`${selected}-${selectedAffiliate.userId}`} viewAsAffiliate={overview.preview?.userId ?? null} scopeAffiliateId={overview.admin ? selectedAffiliate.userId : undefined}/>}
      </Stack></Tabs.Panel>}
      {overview.admin && <Tabs.Panel value="activity" pt="lg">{tab === 'activity' && selected && <PartnerActivity key={selected} partnerId={selected} />}</Tabs.Panel>}
      <Tabs.Panel value="bookings" pt="lg"><Tabs value={bookingSection} onChange={setBookingSection} keepMounted={false}>
        <Tabs.List grow justify="center"><Tabs.Tab value="overview">Overview</Tabs.Tab><Tabs.Tab value="statements">Statements &amp; Payouts</Tabs.Tab></Tabs.List>
      <Tabs.Panel value="overview" pt="lg"><PartnerSalesWorkspace key={`${selected}-bookings`} mode="overview" overview={overview} version={`${version}:${bookingVersion}`} onRefresh={refresh} onNewBooking={canCreateBookings ? () => setNewBookingOpen(true) : undefined} renderPartnerBooking={row => <Card key={row.id} withBorder radius="md"><Stack gap="sm"><Group justify="space-between"><div>{overview.admin && row.customer && <Text fw={700}>{row.customer.firstName} {row.customer.lastName}</Text>}<Text size="xs" c="dimmed">{row.reference}</Text><Badge size="xs" variant="light" mt={4}>Integration Bookings</Badge></div><Group gap="xs"><Badge color={row.status === 'confirmed' ? 'teal' : row.status === 'cancelled' ? 'red' : 'blue'}>{labelStatus(row.status)}</Badge></Group></Group>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>{row.items?.map((line, i) => <Text size="sm" key={i}>{overview.catalog.find(p => p.id === line.productId)?.name || row.bookings[i]?.productName || `Product #${line.productId}`} · {line.experienceDate} {line.experienceTime} · {line.quantity} guests</Text>)}</SimpleGrid><Text size="xs" c="dimmed">{paymentLabel(row.paymentMode)} · {row.paymentReceived ? 'Paid' : 'Awaiting payment'}</Text>{overview.admin && Number(row.refundedAmount) > 0 && <Text size="xs" c="dimmed">Refunded: {formatPartnerMoney(row.refundedAmount ?? 0)}</Text>}{row.reconciliationError && <Alert color="yellow">{row.reconciliationError}</Alert>}
        {!!row.amendments?.length && <Stack gap="xs">{row.amendments.map(amendment => <Alert key={amendment.id} color={amendment.status === 'completed' ? 'green' : amendment.status === 'failed' ? 'red' : 'blue'} title={`Amendment: ${labelStatus(amendment.status)}`}><Text size="sm">Adjustment: {formatPartnerMoney(amendment.difference)}</Text>{amendment.failureReason && <Text size="sm">{amendment.failureReason}</Text>}{amendment.status === 'applying' && <Button mt="xs" size="compact-xs" loading={busy} onClick={() => void run(() => partnerApi.post(selected!, `bookings/${row.id}/reconcile`, {}))}>Retry amendment</Button>}{amendment.status === 'pending_payment' && <Group mt="xs">{amendment.checkoutUrl && <Button size="sm" onClick={() => void navigator.clipboard.writeText(amendment.checkoutUrl!)}>Copy extra-payment link</Button>}<Button size="compact-xs" color="red" variant="light" loading={busy} onClick={() => void run(() => partnerApi.post(selected!, `bookings/${row.id}/amendments/${amendment.id}/cancel`, {}))}>Cancel amendment</Button></Group>}</Alert>)}</Stack>}
        <Group justify="flex-end">{row.checkoutUrl && row.status === 'pending_payment' && <Button size="xs" variant="light" onClick={() => void navigator.clipboard.writeText(row.checkoutUrl!)}>Copy payment link</Button>}{row.status === 'requested' && overview.admin && <><Button size="xs" onClick={() => { setAction({ booking: row, kind: 'approve' }); setReason(''); }}>Approve</Button><Button size="xs" color="red" variant="light" onClick={() => { setAction({ booking: row, kind: 'reject' }); setReason(''); }}>Reject</Button></>}{['confirmed', 'refunded'].includes(row.status) && overview.role !== 'developer' && <>{row.status === 'confirmed' && (overview.admin || overview.partner.agreement.allowAmendment) && <Button size="xs" variant="light" onClick={() => { setAction({ booking: row, kind: 'amend' }); setReason(''); }}>Amend</Button>}{(overview.admin || overview.partner.agreement.allowCancellation) && <Button size="xs" color="red" variant="light" onClick={() => { setAction({ booking: row, kind: 'cancel' }); setReason(''); }}>Cancel booking</Button>}</>}{row.paymentMode === 'platform' && row.status === 'confirmed' && overview.role !== 'developer' && (overview.admin || overview.partner.agreement.allowRefunds) && <Button size="xs" variant="light" color="orange" onClick={() => { setAction({ booking: row, kind: 'refund' }); setReason(''); setRefundAmount(0); setRefundReference(crypto.randomUUID()); }}>Partial refund</Button>}{row.paymentMode === 'arrival' && !row.paymentReceived && manager && <Button size="xs" loading={busy} variant="light" onClick={() => void run(() => partnerApi.post(selected!, `bookings/${row.id}/reconcile`, {}))}>Refresh payment status</Button>}{row.reconciliationError && manager && <Button size="xs" loading={busy} variant="light" onClick={() => void run(() => partnerApi.post(selected!, `bookings/${row.id}/reconcile`, {}))}>Retry reconciliation</Button>}</Group></Stack></Card>}/></Tabs.Panel>
      <Tabs.Panel value="statements" pt="lg"><PartnerSalesWorkspace key={`${selected}-finance`} mode="finance" overview={overview} version={`${version}:${bookingVersion}`} onRefresh={refresh} renderSettlementActions={row => <>{overview.admin && (row.partnerOwes > 0 || row.commissionOutstanding > 0) && row.manualSettlementAllowed && <Button size="sm" onClick={() => { setSettlementAction('settlement'); setSettlement(row); setSettlementAmount(row.partnerOwes || row.commissionOutstanding); setSettlementReference(''); setReason(''); }}>Record settlement</Button>}{overview.admin && ['partner', 'arrival'].includes(row.paymentMode) && row.refunded < row.customerTotal && ['confirmed', 'cancelled'].includes(row.status) && <Button size="compact-xs" variant="light" mt={4} onClick={() => { setSettlementAction('record-partner-refund'); setSettlement(row); setSettlementAmount(row.customerTotal - row.refunded); setSettlementReference(''); setReason(''); }}>Record external refund</Button>}{overview.admin && row.manualReturnAllowed && (row.partnerCredit > 0 || row.commissionOverpaid > 0) && <Button mt={4} size="compact-xs" variant="light" onClick={() => { setSettlementAction('settlement-return'); setSettlement(row); setSettlementAmount(row.partnerCredit || row.commissionOverpaid); setSettlementReference(''); setReason(''); }}>{row.paymentMode === 'partner' ? 'Record credit payment' : 'Record settlement return'}</Button>}{row.partnerCredit > 0 && <Text size="xs" c="blue">Partner credit: {formatPartnerMoney(row.partnerCredit)}</Text>}{row.commissionOverpaid > 0 && <Text size="xs" c="red">Commission to recover: {formatPartnerMoney(row.commissionOverpaid)}</Text>}</>}/></Tabs.Panel>
      </Tabs></Tabs.Panel>
      {packagesEnabled && <Tabs.Panel value="offerings" pt="lg" className={portalStyles.centeredSettings}><Stack>
        <div style={{ display: 'grid', gridTemplateColumns: mobile ? '1fr' : 'minmax(0, 1fr) auto minmax(0, 1fr)', alignItems: 'center', gap: 12 }}>
          <Group justify="center" gap="xs" style={{ gridColumn: mobile ? 1 : 2 }}><Title order={3}>Packages</Title><PartnerOfferingsHelp/></Group>
          {manager && <Button disabled={previewMode} leftSection={<IconPlus size={17}/>} style={{ justifySelf: mobile ? 'center' : 'end' }} onClick={() => { setError(''); setOfferingName(''); setOfferingProducts([]); setPackageModalOpen(true); }}>Create Package</Button>}
        </div>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>{overview.offerings.filter(o => o.kind === 'package').map(o => <Card withBorder key={o.id}><Stack align="center"><div><Text fw={600}>{o.name}</Text><Text size="sm">{o.items.length} {o.items.length === 1 ? 'experience' : 'experiences'}</Text></div><Badge color={o.active ? 'teal' : 'gray'}>{o.active ? 'Active' : 'Inactive'}</Badge></Stack></Card>)}</SimpleGrid>
      </Stack></Tabs.Panel>}
      {overview.bulkImportEnabled && canCreateBookings && <Tabs.Panel value="import" pt="lg"><Stack><Title order={3}>Bulk booking import</Title><Text size="sm" c="dimmed">Upload CSV or JSON, or paste booking objects using the API example. Validate first. Each row needs a stable, unique reference; importing the same row again returns its existing booking.</Text><Group><FileButton accept=".csv,.json,text/csv,application/json" onChange={file => { if (!file) return; if (file.size > 1048576) { setError('Upload a file smaller than 1 MB.'); return; } void file.text().then(text => { setBulkFormat(file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json'); setBulk(text); setBulkResult(null); }); }}>
        {props => <Button {...props} variant="light">Upload CSV / JSON</Button>}
      </FileButton><Select aria-label="Import format" value={bulkFormat} onChange={value => { setBulkFormat(value || 'json'); setBulkResult(null); }} data={[{ value: 'json', label: 'JSON' }, { value: 'csv', label: 'CSV' }]} /></Group><Text size="xs" c="dimmed">CSV columns: reference, firstName, lastName, email, phone, productId, quantity, experienceDate, experienceTime, men, women, paymentMode, paymentReference, discountCode. Rows sharing a reference form one multi-experience booking.</Text><Textarea aria-label="Booking import JSON" value={bulk} onChange={e => { setBulk(e.currentTarget.value); setBulkResult(null); }} minRows={10} autosize /><Group><Button variant="light" disabled={previewMode} loading={busy} onClick={() => void run(async () => setBulkResult(await partnerApi.post(selected!, 'import', { ...(bulkFormat === 'csv' ? { csv: bulk } : { rows: JSON.parse(bulk) }), commit: false })))}>Validate rows</Button><Button loading={busy} disabled={previewMode || !bulkResult || bulkResult.committed || bulkResult.results.some(r => !r.success)} onClick={() => void run(async () => setBulkResult(await partnerApi.post(selected!, 'import', { ...(bulkFormat === 'csv' ? { csv: bulk } : { rows: JSON.parse(bulk) }), commit: true })))}>Import validated bookings</Button></Group>{bulkResult && <Stack gap="xs"><Text fw={700}>{bulkResult.committed ? 'Import results' : 'Validation results'}</Text>{bulkResult.results.map(row => <Alert key={row.row} color={row.success ? 'teal' : 'red'}>Row {row.row}: {row.success ? row.result?.id ? `Booking #${row.result.id}` : `Valid · ${formatPartnerMoney(row.result?.total || 0)}` : row.error}</Alert>)}</Stack>}</Stack></Tabs.Panel>}
      {overview.admin && <Tabs.Panel value="team" pt="lg" className={portalStyles.centeredSettings}><Stack><Title order={3}>Company team</Title><Text size="sm" c="dimmed">Partner owners manage company settings, integrations and API credentials. Developers work with API documentation and webhooks. Agents handle bookings. Administrators manage team access.</Text>{overview.members.map(member => <Card withBorder key={member.id}><Group justify="space-between"><div><Text fw={600}>{member.user ? `${member.user.firstName} ${member.user.lastName}` : `User #${member.userId}`}</Text><Text size="sm">{member.role} · {member.active ? 'Active' : 'Inactive'}</Text></div><Button size="xs" variant="light" color={member.active ? 'red' : 'blue'} onClick={() => void run(() => partnerApi.post(selected!, 'members', { userId: member.userId, role: member.role, active: !member.active }))}>{member.active ? 'Remove access' : 'Restore access'}</Button></Group></Card>)}<SimpleGrid cols={{ base: 1, sm: 2 }}><TextInput type="email" label="Existing user's email" value={memberEmail} onChange={e => setMemberEmail(e.currentTarget.value)} /><Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Company role" value={memberRole} data={['owner', 'agent', 'developer']} onChange={setMemberRole} /></SimpleGrid><Button disabled={previewMode} loading={busy} onClick={() => void run(() => partnerApi.post(selected!, 'members', { email: memberEmail, role: memberRole, active: true }))}>Add existing user</Button><Text size="xs" c="dimmed">Create new login accounts under Settings → Users using the Partner user type, then add them here.</Text></Stack></Tabs.Panel>}
      {integrations && <Tabs.Panel value="integrations" pt="lg"><PartnerIntegrations key={selected} overview={overview} /></Tabs.Panel>}
      {overview.admin && <Tabs.Panel value="agreement" pt="lg"><PartnerAgreementForm key={`${selected}-${overview.partner.version}`} overview={overview} products={directory?.products || []} onSaved={refresh} /></Tabs.Panel>}
      </Tabs></>}
    <Modal opened={packageModalOpen && Boolean(overview && manager && packagesEnabled)} onClose={() => { if (!busy) setPackageModalOpen(false); }} closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} title="Create Package" className={`${portalStyles.portal} ${portalStyles.centeredSettings}`} centered size="lg" fullScreen={Boolean(mobile)}>
      <form onSubmit={event => { event.preventDefault(); if (!selected || !offeringName.trim() || !offeringProducts.length) return; void run(async () => { await partnerApi.post(selected, 'offerings', { name: offeringName.trim(), kind: 'package', items: offeringProducts.map(id => ({ productId: Number(id), quantity: 1 })) }); setPackageModalOpen(false); setOfferingName(''); setOfferingProducts([]); }); }}><Stack>
        {error && <Alert color="red">{error}</Alert>}
        <TextInput data-autofocus required maxLength={160} label="Name" value={offeringName} onChange={e => setOfferingName(e.currentTarget.value)} />
        <MultiSelect classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} required label="Included experiences" searchable value={offeringProducts} onChange={setOfferingProducts} data={(overview?.catalog ?? []).map(product => ({ value: String(product.id), label: product.name }))} />
        <Text size="xs" c="dimmed">Customers select a date, departure time and guest count for each included experience.</Text>
        <Group justify="flex-end"><Button variant="default" disabled={busy} onClick={() => setPackageModalOpen(false)}>Cancel</Button><Button type="submit" disabled={previewMode || !offeringName.trim() || !offeringProducts.length} loading={busy}>Save Package</Button></Group>
      </Stack></form>
    </Modal>
    <Modal opened={newBookingOpen && Boolean(overview && canCreateBookings)} onClose={() => { if (!newBookingBusy) setNewBookingOpen(false); }} closeOnClickOutside={!newBookingBusy} closeOnEscape={!newBookingBusy} withCloseButton={!newBookingBusy} title="New Booking" className={portalStyles.bookingModal} closeButtonProps={{ 'aria-label': 'Close New Booking' }} centered size="min(960px, calc(100vw - 32px))" fullScreen={Boolean(mobile)}>
      {newBookingOpen && overview && canCreateBookings && <PartnerBookingForm key={selected} overview={overview} hideTitle onBusyChange={setNewBookingBusy} onCreated={() => { setBookingVersion(value => value + 1); setTab('bookings'); setBookingSection('overview'); }}/>}
    </Modal>
    <Modal className={portalStyles.portal} opened={creating} onClose={() => setCreating(false)} title="Enable a Channel as a partner" size="xl" centered><Stack>{error && <Alert color="red">{error}</Alert>}<Select required label="Parent Channel" placeholder="Choose an existing Channel" searchable value={channel} data={(directory?.channels || []).filter(c => !directory?.partners.some(p => p.channelId === c.id)).map(c => ({ value: String(c.id), label: c.name }))} onChange={setChannel} />{agreement && <AgreementFields agreement={agreement} setAgreement={setAgreement} products={directory?.products || []} />}<Button loading={busy} disabled={previewMode || !channel} onClick={() => void run(async () => { const created = await partnerApi.create({ channelId: Number(channel), agreement }); await loadDirectory(); setSelected(created.id); setCreating(false); })}>Enable partner</Button></Stack></Modal>
    <Modal opened={action?.kind === 'amend'} onClose={() => setAction(null)} title={action ? `Amend booking - ${action.booking.reference}` : ''} centered size="xl">{action?.kind === 'amend' && overview && <PartnerBookingForm key={action.booking.id} overview={overview} amending={action.booking} onCreated={() => { setAction(null); refresh(); }} />}</Modal>
    <Modal opened={!!action && action.kind !== 'amend'} onClose={() => setAction(null)} title={action ? `${labelStatus(action.kind)} · ${action.booking.reference}` : ''} centered size="lg"><Stack>{error && <Alert color="red">{error}</Alert>}{action?.kind === 'cancel' && <Alert color="yellow">This cancels every experience in this order and removes its commission. Any remaining Stripe payment is refunded; partner-collected payments must be refunded by the partner.</Alert>}{action?.kind === 'refund' && <><Alert color="yellow">This returns money to the original payment method. Percentage commissions reduce with the refund; fixed commissions stay payable. Guest quantities and extras stay unchanged. Amend or cancel the booking to remove guest places or experiences.</Alert><NumberInput label="Refund amount (PLN)" min={0.01} max={overview?.admin ? Number(action.booking.total) - Number(action.booking.refundedAmount) : undefined} decimalScale={2} value={refundAmount} onChange={setRefundAmount} /></>}<Textarea required label="Reason" value={reason} onChange={e => setReason(e.currentTarget.value)} /><Button color={action?.kind === 'cancel' ? 'red' : 'blue'} loading={busy} disabled={previewMode || !reason.trim()} onClick={() => void run(async () => { if (!action) return; const decision = ['approve', 'reject'].includes(action.kind); await partnerApi.post(selected!, `bookings/${action.booking.id}/${decision ? 'decision' : action.kind}`, { reason, approve: action.kind === 'approve', ...(action.kind === 'refund' ? { amount: Number(refundAmount), reference: refundReference } : {}) }); setAction(null); })}>Confirm {action?.kind}</Button></Stack></Modal>
    <Modal className={portalStyles.portal} opened={!!settlement} onClose={() => { if (!busy) setSettlement(null); }} closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} title={settlementAction === 'settlement' ? 'Record completed settlement' : settlementAction === 'settlement-return' ? (settlement?.paymentMode === 'partner' ? 'Record completed partner credit payment' : 'Record completed settlement return') : 'Record verified external refund'} centered><Stack>{error && <Alert color="red">{error}</Alert>}<Alert>This records a payment already completed outside OmniLodge. It does not initiate a transfer.</Alert><NumberInput label="Amount (PLN)" min={0.01} decimalScale={2} value={settlementAmount} onChange={setSettlementAmount} /><TextInput label="Bank / payment reference" required value={settlementReference} onChange={e => setSettlementReference(e.currentTarget.value)} />{outgoingSettlement && <><TextInput label="Paid Date" type="date" required value={settlementPaidDate} onChange={event => setSettlementPaidDate(event.currentTarget.value)}/><FileInput label="Invoice (optional)" placeholder="Choose an invoice" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" value={settlementInvoice} onChange={file => { setSettlementInvoice(file); setSettlementInvoiceId(null); }} clearable disabled={busy}/></>}<Textarea label="Reason" required value={reason} onChange={e => setReason(e.currentTarget.value)} /><Button loading={busy} disabled={previewMode || !reason.trim() || !settlementReference.trim() || (outgoingSettlement && !settlementPaidDate)} onClick={() => void run(async () => { if (!settlement) return; let invoiceFileId = settlementInvoiceId; if (outgoingSettlement && settlementInvoice && !invoiceFileId) { const formData = new FormData(); formData.append('file', settlementInvoice); const file = await dispatch(uploadFinanceFile({ formData })).unwrap(); invoiceFileId = file.id; setSettlementInvoiceId(file.id); } await partnerApi.post(selected!, `bookings/${settlement.id}/${settlementAction}`, { amount: Number(settlementAmount), reference: settlementReference, reason, ...(outgoingSettlement ? { invoiceFileId, paidDate: settlementPaidDate } : {}) }); setSettlement(null); })}>Record settlement</Button></Stack></Modal>
  </Stack></Container>;
}
