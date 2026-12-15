import portalStyles from './PartnerPortal.module.css';
import { PartnerCommissionFields } from './PartnerCommissionFields';
import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Group, MultiSelect, NumberInput, Select, SimpleGrid, Stack, Switch, TagsInput, Text, Textarea, Title } from '@mantine/core';
import { partnerApi, partnerError, paymentLabel, type PartnerAgreement, type PartnerOverview } from '../../api/partners';

export function AgreementFields({ agreement, setAgreement, products }: { agreement: PartnerAgreement; setAgreement: (value: PartnerAgreement) => void; products: Array<{ id: number; name: string }> }) {
  return <Stack className={portalStyles.centeredSettings}><Card withBorder radius="md"><Stack gap="md"><Title order={4}>Partner Access</Title><SimpleGrid cols={{ base: 1, sm: 3 }}>
    <Switch className={portalStyles.centeredToggle} label="Create Bookings" description="Allow new bookings in the partner portal, API and customer booking links." checked={agreement.allowBookingCreation === true} onChange={event => setAgreement({ ...agreement, allowBookingCreation: event.currentTarget.checked })}/>
    <Switch className={portalStyles.centeredToggle} label="Integrations" description="Allow booking links, website widgets, API credentials and webhook deliveries." checked={agreement.allowIntegrations === true} onChange={event => setAgreement({ ...agreement, allowIntegrations: event.currentTarget.checked })}/>
    <Switch className={portalStyles.centeredToggle} label="Packages" description="Show packages and allow owners to manage them." checked={agreement.allowPackages === true} onChange={event => setAgreement({ ...agreement, allowPackages: event.currentTarget.checked })}/>
  </SimpleGrid></Stack></Card><MultiSelect classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Approved products" searchable clearable value={agreement.productIds.map(String)} data={products.map(p => ({ value: String(p.id), label: p.name }))} onChange={values => setAgreement({ ...agreement, productIds: values.map(Number), productCommissions: (agreement.productCommissions ?? []).filter(entry => values.includes(String(entry.productId))) })} />
    <PartnerCommissionFields agreement={agreement} onChange={setAgreement} products={products} />
    <SimpleGrid cols={{ base: 1, sm: 2 }}><NumberInput label="Credit limit (PLN)" description="Maximum net amount a collecting partner can owe OmniLodge." min={0} max={1000000} decimalScale={2} value={agreement.creditLimit} onChange={value => setAgreement({ ...agreement, creditLimit: Number(value) })} /><NumberInput label="Change cutoff (hours)" description="Hours before the earliest departure." min={0} max={8760} value={agreement.cancellationHours} onChange={value => setAgreement({ ...agreement, cancellationHours: Number(value) })} /></SimpleGrid>
    <MultiSelect classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Payment arrangements" required value={agreement.paymentModes} data={['platform', 'partner', 'arrival'].map(mode => ({ value: mode, label: paymentLabel(mode) }))} onChange={values => setAgreement({ ...agreement, paymentModes: values })} />
    <SimpleGrid cols={{ base: 1, sm: 2 }}>{(['connectSplit', 'allowCancellation', 'allowAmendment', 'allowRefunds'] as const).map(key => <Checkbox key={key} label={{ connectSplit: 'Automatic Stripe Connect commission', allowCancellation: 'Allow partner cancellations', allowAmendment: 'Allow partner amendments', allowRefunds: 'Allow partner Stripe refunds' }[key]} checked={agreement[key] === true} onChange={e => setAgreement({ ...agreement, [key]: e.currentTarget.checked })} />)}</SimpleGrid>
    <TagsInput classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Websites allowed to embed booking" description="Exact HTTPS origins. Press Enter after each website, for example https://partner.com." value={agreement.allowedOrigins} onChange={values => setAgreement({ ...agreement, allowedOrigins: values })} />
  </Stack>;
}

export function PartnerAgreementForm({ overview, products, onSaved }: { overview: PartnerOverview; products: Array<{ id: number; name: string }>; onSaved: () => void }) {
  const [agreement, setAgreement] = useState(overview.partner.agreement);
  const [status, setStatus] = useState(overview.partner.status);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className={portalStyles.centeredSettings} onSubmit={e => { e.preventDefault(); setBusy(true); setError(''); partnerApi.put(overview.partner.id, 'agreement', { agreement, status, version: overview.partner.version, reason }).then(onSaved).catch(e => setError(partnerError(e))).finally(() => setBusy(false)); }}><Stack>
    <Text c="dimmed">Channel #{overview.partner.channelId} remains the reporting parent. Access permissions apply immediately. Existing bookings keep their saved commission and payment terms.</Text>
    <AgreementFields agreement={agreement} setAgreement={setAgreement} products={products} /><Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Partner status" value={status} data={[{ value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended — block partner access and new sales' }]} onChange={value => setStatus(value || 'active')} />
    <Textarea label="Reason for this change" required value={reason} onChange={e => setReason(e.currentTarget.value)} />{error && <Alert color="red">{error}</Alert>}<Group justify="flex-end"><Button type="submit" loading={busy}>Save agreement</Button></Group>
  </Stack></form>;
}
