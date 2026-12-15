import { useEffect, useState } from 'react';
import { Alert, Button, Group, Loader, Modal, SegmentedControl, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconBuildingStore } from '@tabler/icons-react';
import type { AffiliateUserSummary } from '../../api/affiliates';
import { partnerApi, partnerCommissionLabel, partnerError, type PartnerAgreement } from '../../api/partners';
import { AgreementFields } from '../partners/PartnerAgreementForm';

export default function AffiliatePartnerUpgradeModal({ user, onClose, onCreated }: {
  user: AffiliateUserSummary | null; onClose: () => void; onCreated: (partnerId: number) => void;
}) {
  const [directory, setDirectory] = useState<Awaited<ReturnType<typeof partnerApi.list>> | null>(null);
  const [mode, setMode] = useState('new');
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [channelId, setChannelId] = useState<string | null>('new');
  const [name, setName] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>('owner');
  const [agreement, setAgreement] = useState<PartnerAgreement | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!user) return;
    let active = true;
    setDirectory(null); setError(''); setReason(''); setMode('new'); setPartnerId(null); setChannelId('new'); setName(user.fullName); setRole('owner'); setPaymentMethodId(null);
    partnerApi.list().then(data => {
      if (!active) return;
      setDirectory(data);
      setAgreement({ ...data.defaultAgreement, commissionRule: { type: 'fixed', basis: 'person', value: user.affiliateCommissionPerPerson } });
    }).catch(e => { if (active) setError(partnerError(e)); });
    return () => { active = false; };
  }, [user]);
  const existing = directory?.partners.find(partner => String(partner.id) === partnerId);
  const save = async () => {
    if (!user) return;
    setSaving(true); setError('');
    try {
      const result = await partnerApi.upgradeAffiliate({ userId: user.id, role, reason,
        ...(mode === 'existing' ? { partnerId: Number(partnerId), partnerVersion: existing?.version }
          : { agreement, ...(channelId === 'new' ? { name, paymentMethodId: Number(paymentMethodId) } : { channelId: Number(channelId) }) }) });
      onCreated(result.partnerId);
    } catch (e) { setError(partnerError(e)); } finally { setSaving(false); }
  };
  const valid = reason.trim() && (mode === 'existing' ? Boolean(existing) : Boolean(agreement?.productIds.length && (channelId === 'new' ? name.trim() && paymentMethodId : channelId)));
  return <Modal opened={Boolean(user)} onClose={() => !saving && onClose()} title={<Group gap="xs"><IconBuildingStore size={20}/><Text fw={700}>Enable partner access · {user?.fullName}</Text></Group>} size="xl" centered>
    <Stack>
      {error && <Alert color="red">{error}</Alert>}
      {!directory ? !error && <Loader mx="auto"/> : <>
        <SegmentedControl fullWidth value={mode} onChange={setMode} data={[{ value: 'new', label: 'New partner company' }, { value: 'existing', label: 'Existing partner company' }]}/>
        {mode === 'existing' ? <>
          <Select label="Partner company" placeholder="Choose a partner" required searchable value={partnerId} onChange={setPartnerId} data={directory.partners.filter(partner => partner.status === 'active').map(partner => ({ value: String(partner.id), label: partner.name }))}/>
          {existing?.agreement && <Text ta="center" fw={600}>{partnerCommissionLabel(existing.agreement)}</Text>}
        </> : <>
          <Select label="Channel" value={channelId} onChange={setChannelId} required searchable data={[{ value: 'new', label: 'Create a new Channel' }, ...directory.channels.filter(channel => !directory.partners.some(partner => partner.channelId === channel.id)).map(channel => ({ value: String(channel.id), label: channel.name }))]}/>
          {channelId === 'new' && <Group grow align="start"><TextInput label="Partner company name" required maxLength={160} value={name} onChange={e => setName(e.currentTarget.value)}/><Select label="Channel payment method" placeholder="Choose a method" required value={paymentMethodId} onChange={setPaymentMethodId} data={(directory.paymentMethods ?? []).map(method => ({ value: String(method.id), label: method.name }))}/></Group>}
          {agreement && <AgreementFields agreement={agreement} setAgreement={setAgreement} products={directory.products}/>}
        </>}
        <Select label="Partner access" value={role} onChange={setRole} allowDeselect={false} data={[{ value: 'owner', label: 'Owner — bookings, team and integrations' }, { value: 'agent', label: 'Agent — bookings' }]}/>
        <Textarea label="Reason" required maxLength={1000} value={reason} onChange={e => setReason(e.currentTarget.value)}/>
        <Text size="sm" c="dimmed" ta="center">Their existing login, links and payouts stay in place. New referrals use the partner agreement from this upgrade onward.</Text>
        <Group justify="center"><Button variant="default" onClick={onClose} disabled={saving}>Cancel</Button><Button leftSection={<IconBuildingStore size={16}/>} loading={saving} disabled={!valid} onClick={() => void save()}>Enable partner access</Button></Group>
      </>}
    </Stack>
  </Modal>;
}
