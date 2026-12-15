import { useEffect, useState } from 'react';
import { Alert, Button, Card, Divider, Group, Loader, SimpleGrid, Stack, Switch, Text, Textarea, TextInput, Title } from '@mantine/core';
import { IconBuilding, IconBuildingBank, IconDeviceFloppy, IconFileInvoice, IconUser } from '@tabler/icons-react';
import { partnerApi, partnerError } from '../../api/partners';
import PartnerPaymentHistory from './PartnerPaymentHistory';
import portalStyles from './PartnerPortal.module.css';

type Details = { version: number; invoiceRequested: boolean; useBankTransfer: boolean; individualName: string; individualAddress: string; companyName: string; taxId: string; companyAddress: string; bankName: string; bankAddress: string; accountName: string; accountNumber: string; swift: string };
type Platform = { financeAccountId: number; accountLabel: string; companyName: string; taxId: string; companyAddress: string; bankAddress: string; accountName: string; accountNumber: string; swift: string; bankName: string; currency: string };
type Data = { details: Details; vatPercent: number; platform: Platform };
const platformFields = [['companyName', 'Company Name'], ['taxId', 'NIP / VAT / Tax ID'], ['companyAddress', 'Company Address'], ['bankName', 'Bank Name'], ['bankAddress', 'Bank Address'], ['accountName', 'Bank Account Name'], ['accountNumber', 'IBAN / Account'], ['swift', 'BIC / SWIFT']] as const;

export default function PartnerCompanyDetails({ partnerId, admin, readOnly }: { partnerId: number; admin: boolean; readOnly: boolean }) {
  const [data, setData] = useState<Data | null>(null), [draft, setDraft] = useState<Details | null>(null);
  const [error, setError] = useState(''), [saved, setSaved] = useState(''), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true; setData(null); setDraft(null); setError(''); setSaved('');
    partnerApi.get<Data>(partnerId, 'company-details').then(value => { if (active) { setData(value); setDraft(value.details); } }).catch(e => { if (active) setError(partnerError(e)); });
    return () => { active = false; };
  }, [partnerId, revision]);
  const change = <K extends keyof Details>(key: K, value: Details[K]) => { setDraft(current => current ? { ...current, [key]: value } : current); setSaved(''); };
  const save = async () => {
    if (!draft || readOnly) return;
    setBusy(true); setError(''); setSaved('');
    try { const next = await partnerApi.put(partnerId, 'company-details', draft) as Data; setData(next); setDraft(next.details); setSaved('Payment details saved.'); }
    catch (e) { setError(partnerError(e)); } finally { setBusy(false); }
  };
  const field = (key: keyof Omit<Details, 'version' | 'invoiceRequested' | 'useBankTransfer'>, label: string, required = false, multiline = false) => {
    const props = { styles: { label: { width: '100%', textAlign: 'center' as const }, input: { textAlign: 'center' as const } }, label, required, value: draft?.[key] ?? '', disabled: readOnly || busy, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(key, event.currentTarget.value), maxLength: /Address$/.test(key) ? 1000 : key === 'swift' ? 11 : key === 'accountNumber' || key === 'taxId' ? 64 : 200 };
    return multiline ? <Textarea {...props} autosize minRows={2}/> : <TextInput {...props}/>;
  };
  return <Stack gap="lg">
    {error && <Alert color="red"><Group justify="center"><Text size="sm" ta="center">{error}</Text><Button variant="subtle" size="xs" disabled={busy} onClick={() => setRevision(value => value + 1)}>Reload</Button></Group></Alert>}
    {saved && <Alert color="teal" ta="center">{saved}</Alert>}{!data && !error && <Loader mx="auto"/>}
    {data && draft && <>
      <Card withBorder radius="lg" p={{ base: 'md', sm: 'lg' }}><Stack gap="lg">
        <Group justify="center" gap="sm"><IconBuilding size={23}/><Title order={3}>Payment Details</Title></Group>
        <Switch styles={{ body: { justifyContent: 'center', alignItems: 'center' }, label: { textAlign: 'center' } }} label="Receive Payments by Bank Transfer" checked={draft.useBankTransfer} onChange={event => change('useBankTransfer', event.currentTarget.checked)} disabled={readOnly || busy}/>
        <Switch styles={{ body: { justifyContent: 'center', alignItems: 'center' }, label: { textAlign: 'center' } }} label={`Receive an Invoice (${data.vatPercent}% VAT Included)`} checked={draft.invoiceRequested} onChange={event => change('invoiceRequested', event.currentTarget.checked)} disabled={readOnly || busy}/>
        <Divider/>
        <Group justify="center" gap="xs"><IconUser size={19}/><Text fw={600}>Individual Details</Text></Group>
        <SimpleGrid className={portalStyles.balancedFields} cols={{ base: 1, sm: 2 }}>{field('individualName', 'Full Name', draft.useBankTransfer)}{field('individualAddress', 'Address (Optional)', false, true)}</SimpleGrid>
        {draft.invoiceRequested && <><Group justify="center" gap="xs"><IconFileInvoice size={19}/><Text fw={600}>Invoice Details</Text></Group><SimpleGrid className={portalStyles.balancedFields} cols={{ base: 1, sm: 2 }}>{field('companyName', 'Company Name (Optional)')}{field('taxId', 'NIP / VAT / Tax ID (Optional)')}</SimpleGrid>{field('companyAddress', 'Company Address (Optional)', false, true)}<Text size="sm" c="dimmed" ta="center">VAT is included in the agreed amount. Individual details are used when no company name is provided.</Text></>}
        {draft.useBankTransfer && <><Divider/><Group justify="center" gap="xs"><IconBuildingBank size={20}/><Text fw={600}>Bank Details</Text></Group><SimpleGrid className={portalStyles.balancedFields} cols={{ base: 1, sm: 2 }}>{field('bankName', 'Bank Name', true)}{field('bankAddress', 'Bank Address (Optional)', false, true)}{field('accountName', 'Bank Account Name', true)}{field('accountNumber', 'IBAN / Account', true)}{field('swift', 'BIC / SWIFT')}</SimpleGrid></>}
        <Group justify="center"><Button leftSection={<IconDeviceFloppy size={17}/>} loading={busy} disabled={readOnly || JSON.stringify(draft) === JSON.stringify(data.details)} onClick={() => void save()}>Save Details</Button></Group>
      </Stack></Card>
      <Card withBorder radius="lg" p={{ base: 'md', sm: 'lg' }}><Stack gap="md"><Stack align="center" gap="sm"><Group justify="center" gap="sm"><IconBuildingBank size={23}/><Title order={3} ta="center">Payments to OmniLodge</Title></Group>{admin && <Button component="a" href="/finance/accounts" variant="light">Edit Company Account</Button>}</Stack>
        <SimpleGrid className={portalStyles.balancedFields} cols={{ base: 1, sm: 2 }}>{platformFields.map(([key, label]) => data.platform[key] ? <div key={key}><Text size="xs" c="dimmed" ta="center">{label}</Text><Text size="sm" fw={500} ta="center" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{data.platform[key]}</Text></div> : null)}</SimpleGrid>
        {!data.platform.accountNumber && <Text size="sm" c="dimmed" ta="center">Bank details have not been configured yet.</Text>}
        <Divider/><Title order={4} ta="center">Recorded Payments</Title><PartnerPaymentHistory partnerId={partnerId} params={{ direction: 'incoming' }} canManageInvoices readOnly={readOnly}/>
      </Stack></Card>
    </>}
  </Stack>;
}
