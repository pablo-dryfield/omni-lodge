import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Group, Modal, MultiSelect, NumberInput, Paper, Select, SimpleGrid, Stack, Switch, Text, TextInput, Textarea, Title } from '@mantine/core';
import axiosInstance from '../../utils/axiosInstance';

export type CartFollowupSettings = {
  id?: string; name?: string; additionalRules?: CartFollowupSettings[];
  enabled: boolean; startsAt: string | null; productIds: number[]; cartPublicIds: string[];
  delayMinutes: number; minGuests: number; timeZone: string;
  discount: { source?: 'generated' | 'existing'; promotionId?: number | null; applicationBasis?: 'booking' | 'person'; discountScope?: 'tour' | 'tour_and_addons'; type: 'percentage' | 'fixed'; value: number; codePattern: string; applyAutomatically: boolean;
    expiry: 'experience_start' | 'hours_after_send' | 'fixed'; expiryHours: number; expiresAt: string | null };
  email: { subject: string; headline: string; intro: string; buttonLabel: string; showHighlightsVideo?: boolean; videoIntro?: string; finalReminderNote?: string };
};
type Props = { value: string; onChange: (value: string) => void; onError: (error: string | null) => void };
const localInput = (iso: string | null) => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const instant = (local: string) => local && Number.isFinite(Date.parse(local)) ? new Date(local).toISOString() : null;

export function CartFollowupRulesEditor({ value, onChange, onError }: Props) {
  const [selected, setSelected] = useState('primary');
  let settings: CartFollowupSettings;
  try { settings = JSON.parse(value); } catch { return <Alert color="red">Follow-up settings could not be read.</Alert>; }
  const { additionalRules = [], ...primary } = settings;
  const active = selected === 'primary' ? primary : additionalRules.find(rule => rule.id === selected) ?? primary;
  const save = (next: string) => {
    const rule = JSON.parse(next) as CartFollowupSettings;
    onChange(JSON.stringify(selected === 'primary' ? { ...rule, additionalRules } : { ...settings, additionalRules: additionalRules.map(item => item.id === selected ? rule : item) }, null, 2));
  };
  const add = () => {
    const id = `rule-${crypto.randomUUID()}`;
    const rule = { ...primary, id, name: 'New follow-up rule', enabled: false, productIds: [], cartPublicIds: [], startsAt: null };
    onChange(JSON.stringify({ ...settings, additionalRules: [...additionalRules, rule] }, null, 2));
    setSelected(id);
  };
  return <Stack>
    <Group justify="center" align="end">
      <Select label="Follow-up rule" style={{ flex: 1 }} allowDeselect={false} value={selected} onChange={value => setSelected(value ?? 'primary')}
        data={[{ value: 'primary', label: primary.name ?? 'Original follow-up rule' }, ...additionalRules.map(rule => ({ value: rule.id!, label: rule.name! }))]} />
      <Button variant="light" disabled={additionalRules.length >= 24} onClick={add}>Add Rule</Button>
      {selected !== 'primary' && <Button variant="subtle" color="red" onClick={() => { onChange(JSON.stringify({ ...settings, additionalRules: additionalRules.filter(rule => rule.id !== selected) }, null, 2)); setSelected('primary'); }}>Remove Rule</Button>}
    </Group>
    <CartFollowupRuleEditor key={selected} value={JSON.stringify(active)} onChange={save} onError={onError} />
  </Stack>;
}

type Coupon = { id: number; code: string; name: string; isActive: boolean; isPersonalRecovery?: boolean; type: 'fixed' | 'percentage'; value: number; applicationBasis?: 'booking' | 'person'; discountScope?: 'tour' | 'tour_and_addons'; currency: string | null; minGuests?: number; productIds: number[] };

function CartFollowupRuleEditor({ value, onChange, onError }: Props) {
  const [products, setProducts] = useState<{ value: string; label: string }[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [couponError, setCouponError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [cartId, setCartId] = useState(''); const [preview, setPreview] = useState<{ subject: string; htmlBody: string } | null>(null);
  const [previewError, setPreviewError] = useState(''); const [previewLoading, setPreviewLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    axiosInstance.get<{ products: { id: number; name: string }[] }>('/storefront/products', { signal: controller.signal })
      .then(result => setProducts(result.data.products.map(product => ({ value: String(product.id), label: product.name }))))
      .catch(() => { if (!controller.signal.aborted) setLoadError('Product names could not be loaded. Existing selections are preserved.'); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    axiosInstance.get<{ data: Coupon[] }>('/storefront-promotions', { signal: controller.signal })
      .then(result => setCoupons(result.data.data.filter(coupon => !coupon.isPersonalRecovery)))
      .catch(() => { if (!controller.signal.aborted) setCouponError('Discount codes could not be loaded. Existing selections are preserved.'); });
    return () => controller.abort();
  }, []);
  const parsed = useMemo(() => {
    try {
      const settings = JSON.parse(value) as CartFollowupSettings;
      if (!settings?.discount || !settings.email || !Array.isArray(settings.productIds) || !Array.isArray(settings.cartPublicIds)) throw new Error('Invalid settings.');
      return settings;
    } catch { return null; }
  }, [value]);
  const error = !parsed ? 'Follow-up settings could not be read.' : parsed.enabled && !parsed.startsAt ? 'Choose a start date before enabling.'
    : !parsed.email.subject.trim() || !parsed.email.headline.trim() || !parsed.email.intro.trim() || !parsed.email.buttonLabel.trim() ? 'Complete all email fields.'
    : !Number.isInteger(parsed.delayMinutes) || parsed.delayMinutes < 15 || parsed.delayMinutes > 43200 ? 'Delay must be 15–43,200 minutes.'
    : !Number.isInteger(parsed.minGuests) || parsed.minGuests < 1 || parsed.minGuests > 10000 ? 'Minimum guests must be 1–10,000.'
    : parsed.discount.source === 'existing' && !parsed.discount.promotionId ? 'Select a discount code.'
    : !Number.isFinite(parsed.discount.value) || parsed.discount.value <= 0 || parsed.discount.value > (parsed.discount.type === 'percentage' ? 100 : 100000) ? 'Enter a valid discount.'
    : parsed.discount.expiry === 'fixed' && !parsed.discount.expiresAt ? 'Choose a coupon expiry date.' : null;
  useEffect(() => { onError(error); }, [error, onError]);
  if (!parsed) return <Alert color="red">{error}</Alert>;
  const update = (patch: Partial<CartFollowupSettings>) => onChange(JSON.stringify({ ...parsed, ...patch }, null, 2));
  const discount = (patch: Partial<CartFollowupSettings['discount']>) => update({ discount: { ...parsed.discount, ...patch } });
  const email = (patch: Partial<CartFollowupSettings['email']>) => update({ email: { ...parsed.email, ...patch } });
  const options = [...products, ...parsed.productIds.filter(id => !products.some(p => p.value === String(id))).map(id => ({ value: String(id), label: `Product #${id}` }))];
  const showPreview = async () => {
    setPreviewError(''); setPreviewLoading(true);
    try { setPreview((await axiosInstance.post<{ data: { subject: string; htmlBody: string } }>(`/storefront-ongoing-carts/${encodeURIComponent(cartId.trim())}/followup-preview`, { settings: parsed })).data.data); }
    catch (error) { setPreviewError((error as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Could not preview this cart. Check its ID and audience settings.'); }
    finally { setPreviewLoading(false); }
  };
  return <Stack gap="md">
    <TextInput label="Rule name" value={parsed.name ?? ''} placeholder="Original follow-up rule" maxLength={120} onChange={event => update({ name: event.currentTarget.value })} />
    <Switch label="Enable this follow-up rule" checked={parsed.enabled} onChange={event => update({ enabled: event.currentTarget.checked })} />
    <Paper withBorder p="md" radius="md"><Stack>
      <Title order={4} ta="center">Audience & Timing</Title>
      {loadError && <Alert color="yellow">{loadError}</Alert>}
      <MultiSelect label="Experiences" description="Leave empty for all. Every experience in the cart must be selected." placeholder="All experiences" searchable clearable data={options} value={parsed.productIds.map(String)} onChange={ids => update({ productIds: ids.map(Number) })} />
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label="First reminders sent from" type="datetime-local" description={`Displayed in ${Intl.DateTimeFormat().resolvedOptions().timeZone}`} value={localInput(parsed.startsAt)} onChange={event => update({ startsAt: instant(event.currentTarget.value) })} />
        <NumberInput label="Minutes after the first reminder" min={15} max={43200} allowDecimal={false} value={parsed.delayMinutes} onChange={value => update({ delayMinutes: Number(value) })} />
        <NumberInput label="Minimum guests on one experience" min={1} max={10000} allowDecimal={false} value={parsed.minGuests} onChange={value => update({ minGuests: Number(value) })} />
        <TextInput label="Experience time zone" value={parsed.timeZone} onChange={event => update({ timeZone: event.currentTarget.value })} />
      </SimpleGrid>
      <Textarea label="Specific cart IDs (optional)" description="Leave empty for automatic targeting. A selected list limits sending to those carts and can include reminders before the start date." autosize minRows={2} value={parsed.cartPublicIds.join('\n')} onChange={event => update({ cartPublicIds: event.currentTarget.value.split(/[\s,]+/).filter(Boolean) })} />
    </Stack></Paper>
    <Paper withBorder p="md" radius="md"><Stack>
      <Title order={4} ta="center">Discount Offer</Title>
      <Select label="Discount code source" allowDeselect={false} value={parsed.discount.source ?? 'generated'} data={[{ value: 'generated', label: 'Generate a personal code from the guest name' }, { value: 'existing', label: 'Use an existing discount code' }]} onChange={value => discount({ source: value as 'generated' | 'existing' })} />
      {parsed.discount.source === 'existing' ? <>
        {couponError && <Alert color="yellow">{couponError}</Alert>}
        <Select label="Discount code" searchable value={parsed.discount.promotionId ? String(parsed.discount.promotionId) : null}
          data={[...coupons.map(coupon => ({ value: String(coupon.id), label: `${coupon.code} · ${coupon.name}`, disabled: !coupon.isActive })),
            ...(parsed.discount.promotionId && !coupons.some(coupon => coupon.id === parsed.discount.promotionId) ? [{ value: String(parsed.discount.promotionId), label: `Coupon #${parsed.discount.promotionId}` }] : [])]}
          onChange={value => discount({ promotionId: value ? Number(value) : null })} />
        {coupons.filter(coupon => coupon.id === parsed.discount.promotionId).map(coupon => <Text key={coupon.id} ta="center" size="sm">{coupon.type === 'percentage' ? `${coupon.value}% off` : `${coupon.currency} ${coupon.value} off`} · {coupon.applicationBasis === 'person' ? 'Per guest' : 'Per booking'} · Minimum {coupon.minGuests ?? 1} guests</Text>)}
        <Button component="a" href="/settings/storefront-promotions" target="_blank" variant="subtle">Manage Discount Codes</Button>
      </> : <>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Select label="Discount type" allowDeselect={false} value={parsed.discount.type} data={[{ value: 'percentage', label: 'Percentage' }, { value: 'fixed', label: 'Fixed amount in the cart currency' }]} onChange={value => discount({ type: value as 'percentage' | 'fixed' })} />
        <NumberInput label={parsed.discount.type === 'percentage' ? 'Discount (%)' : 'Discount amount'} min={0.01} max={parsed.discount.type === 'percentage' ? 100 : 100000} decimalScale={2} value={parsed.discount.value} onChange={value => discount({ value: Number(value) })} />
      </SimpleGrid>
      <TextInput label="Personal code pattern" description="Example: {customerFirstName}-DISCOUNT → PABLO-DISCOUNT. A suffix distinguishes customers with the same name." value={parsed.discount.codePattern} maxLength={64} onChange={event => discount({ codePattern: event.currentTarget.value })} />
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Select label="Apply discount" allowDeselect={false} value={parsed.discount.applicationBasis ?? 'booking'} data={[{ value: 'booking', label: 'Per booking' }, { value: 'person', label: 'Per guest' }]} onChange={value => discount({ applicationBasis: value as 'booking' | 'person' })} />
        <Select label="Discount covers" allowDeselect={false} value={parsed.discount.discountScope ?? 'tour_and_addons'} data={[{ value: 'tour', label: 'Experience tickets' }, { value: 'tour_and_addons', label: 'Experience tickets and extras' }]} onChange={value => discount({ discountScope: value as 'tour' | 'tour_and_addons' })} />
      </SimpleGrid>
      <Text size="sm" c="dimmed">Single use, for the original customer and selected experience dates. The rule’s minimum group size also applies at checkout.</Text>
      </>}
      <Switch label="Apply the code automatically from the recovery link" checked={parsed.discount.applyAutomatically} onChange={event => discount({ applyAutomatically: event.currentTarget.checked })} />
      <Select label="Coupon expires" allowDeselect={false} value={parsed.discount.expiry} data={[{ value: 'experience_start', label: 'At the selected experience start time' }, { value: 'hours_after_send', label: 'A number of hours after sending' }, { value: 'fixed', label: 'At a fixed date and time' }]} onChange={value => discount({ expiry: value as CartFollowupSettings['discount']['expiry'] })} />
      {parsed.discount.expiry === 'hours_after_send' && <NumberInput label="Hours after sending" min={1} max={8760} value={parsed.discount.expiryHours} onChange={value => discount({ expiryHours: Number(value) })} />}
      {parsed.discount.expiry === 'fixed' && <TextInput label="Expiry date and time" type="datetime-local" value={localInput(parsed.discount.expiresAt)} onChange={event => discount({ expiresAt: instant(event.currentTarget.value) })} />}
      <Text size="sm" c="dimmed">For multiple experiences, expiry is capped at the earliest start. The start time selected in the cart is used.</Text>
    </Stack></Paper>
    <Paper withBorder p="md" radius="md"><Stack>
      <Title order={4} ta="center">Email</Title>
      <TextInput label="Subject" maxLength={200} value={parsed.email.subject} onChange={event => email({ subject: event.currentTarget.value })} />
      <TextInput label="Headline" maxLength={150} value={parsed.email.headline} onChange={event => email({ headline: event.currentTarget.value })} />
      <Textarea label="Message" autosize minRows={3} maxLength={2000} value={parsed.email.intro} onChange={event => email({ intro: event.currentTarget.value })} />
      <TextInput label="Booking button" maxLength={60} value={parsed.email.buttonLabel} onChange={event => email({ buttonLabel: event.currentTarget.value })} />
      <Switch label="Show experience highlight video" description="A linked preview image after the automatic-discount instructions. The video loads only when clicked." checked={parsed.email.showHighlightsVideo !== false} onChange={event => email({ showHighlightsVideo: event.currentTarget.checked })} />
      {parsed.email.showHighlightsVideo !== false && <TextInput label="Video introduction" maxLength={140} value={parsed.email.videoIntro ?? "This is what you're missing out on:"} onChange={event => email({ videoIntro: event.currentTarget.value })} />}
      <TextInput label="Closing note" maxLength={500} value={parsed.email.finalReminderNote ?? "We won't send you any more automated reminders about this cart."} onChange={event => email({ finalReminderNote: event.currentTarget.value })} />
      <Text size="sm" c="dimmed">Variables: {'{customerFirstName}'} and {'{experience}'}. The personal code, saving and automatic-application instructions appear with the saved cart.</Text>
    </Stack></Paper>
    <Paper withBorder p="md" radius="md"><Stack>
      <Title order={4} ta="center">Preview Before Sending</Title>
      <TextInput label="Cart ID" placeholder="Paste the cart ID from ongoing carts" value={cartId} onChange={event => setCartId(event.currentTarget.value)} />
      <Group justify="center"><Button variant="light" loading={previewLoading} disabled={!cartId.trim() || Boolean(error)} onClick={() => void showPreview()}>Preview This Cart</Button>
        <Button component="a" variant="subtle" href="/settings/email-previews?template=system-omni-storefront-cart-followup">View Design Example</Button></Group>
      {previewError && <Alert color="red">{previewError}</Alert>}
    </Stack></Paper>
    <Modal opened={Boolean(preview)} onClose={() => setPreview(null)} title="Discount Follow-up Preview" size="xl" centered>
      <Stack ta="center"><Text fw={700}>{preview?.subject}</Text><Box component="iframe" title="Follow-up draft preview" sandbox="" srcDoc={preview?.htmlBody} w="100%" h={660} style={{ border: 0 }} /></Stack>
    </Modal>
    {error && <Alert color="red">{error}</Alert>}
  </Stack>;
}
