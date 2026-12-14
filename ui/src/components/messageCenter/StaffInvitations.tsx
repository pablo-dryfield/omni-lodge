import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Alert, Badge, Button, Group, Modal, MultiSelect, NumberInput, Paper, PasswordInput, ScrollArea, SimpleGrid, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { IconBrandWhatsapp, IconSettings, IconTrash } from '@tabler/icons-react';
import { staffInvitesApi, type StaffInviteSettings } from '../../api/staffInvitations';
import { messageError } from '../../api/messageCenter';

const types = [{ value: 'volunteer', label: 'Volunteers' }, { value: 'long_term', label: 'Long-term staff' },
  { value: 'assistant_manager', label: 'Assistant managers' }, { value: 'manager', label: 'Managers' }, { value: 'guide', label: 'Guides' }];
export function invitationBody(settings: StaffInviteSettings) {
  return ['Welcome to KTK! Please join our team WhatsApp groups:', '', ...settings.groups.flatMap(g => [g.name, g.url, '']),
    'Please keep staff group invitations within the team.'].join('\n').trim();
}
function Editor({ initial, onClose }: { initial: StaffInviteSettings; onClose: () => void }) {
  const [settings, setSettings] = useState(initial), cache = useQueryClient();
  const [password,setPassword] = useState('');
  const update = (value: Partial<StaffInviteSettings>) => setSettings(s => ({ ...s, ...value }));
  const save = useMutation({ mutationFn: () => staffInvitesApi.save(settings), onSuccess: () => {
    void cache.invalidateQueries({ queryKey: ['mc-staff-invitations'] }); onClose();
  } });
  const template = useMutation({ mutationFn: () => staffInvitesApi.submitTemplate(settings,password), onSuccess: result => {
    setPassword('');
    update({ templateId: result.templateId, enabled: false }); void cache.invalidateQueries({ queryKey: ['mc-templates'] });
  } });
  const body = invitationBody(settings), tooLong = Array.from(body).length > 1024;
  return <Modal opened onClose={onClose} title="Staff group invitations" size="xl">
    <Stack>
      <Switch label="Enabled" checked={settings.enabled} onChange={e => update({ enabled: e.currentTarget.checked })} />
      <Switch label="Staff have consented to onboarding WhatsApp messages" checked={!!settings.staffConsent} onChange={e => update({ staffConsent: e.currentTarget.checked ? { confirmed: true, source: '' } : undefined })} />
      {settings.staffConsent && <TextInput label="Staff consent source" required value={settings.staffConsent.source} onChange={e => update({ staffConsent: { confirmed: true, source: e.currentTarget.value } })} />}
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label="Arrivals from" type="date" value={settings.startDate ?? ''} onChange={e => update({ startDate: e.currentTarget.value || null })} />
        <MultiSelect label="Staff" data={types} value={settings.staffTypes} onChange={value => update({ staffTypes: value })} />
        <NumberInput label="Days after arrival" min={0} max={90} allowDecimal={false} value={settings.daysAfterArrival} onChange={value => update({ daysAfterArrival: Number(value) })} />
        <TextInput label="Send at" type="time" value={settings.sendTime} onChange={e => update({ sendTime: e.currentTarget.value })} />
        <TextInput label="Timezone" value={settings.timeZone} onChange={e => update({ timeZone: e.currentTarget.value })} />
      </SimpleGrid>
      {settings.groups.map((group, index) => <Group key={group.id} align="end" wrap="nowrap">
        <Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
          <TextInput label="Group" aria-label={`Group ${index + 1} name`} value={group.name} onChange={e => {
            const name = e.currentTarget.value; update({ enabled: false, groups: settings.groups.map((g, i) => i === index ? { ...g, name } : g) });
          }} />
          <TextInput aria-label={`Group ${index + 1} invitation link`} value={group.url} placeholder="https://chat.whatsapp.com/…" onChange={e => {
            const url = e.currentTarget.value; update({ enabled: false, groups: settings.groups.map((g, i) => i === index ? { ...g, url } : g) });
          }} />
        </Stack>
        <ActionIcon aria-label={`Remove ${group.name || 'group ' + (index + 1)}`} variant="light" color="red" size="lg" onClick={() => update({ enabled: false, groups: settings.groups.filter((_, i) => i !== index) })}><IconTrash size={18} /></ActionIcon>
      </Group>)}
      <Button variant="light" disabled={settings.groups.length >= 20} onClick={() => update({ enabled: false,
        groups: [...settings.groups, { id: crypto.randomUUID(), name: '', url: '' }] })}>New group</Button>
      <Paper withBorder p="md" bg="var(--mantine-color-teal-0)"><Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{body}</Text></Paper>
      <Text size="xs" c={tooLong ? 'red' : 'dimmed'} ta="right">{Array.from(body).length}/1024</Text>
      {tooLong && <Alert color="red">Shorten the message to fit Meta's template limit.</Alert>}
      {template.data && <Alert color="teal">Meta template: {template.data.status}. Invitations remain paused until you enable and save them.</Alert>}
      {(save.error || template.error) && <Alert color="red">{messageError(save.error || template.error)}</Alert>}
      <PasswordInput label="Confirm password to submit template" autoComplete="current-password" value={password} onChange={e=>setPassword(e.currentTarget.value)} />
      <Group justify="space-between">
        <Group><Button variant="light" loading={template.isPending} disabled={tooLong || !settings.groups.length || !password} onClick={() => template.mutate()}>Submit template to Meta</Button>
          {settings.templateId && <Badge>Template linked</Badge>}</Group>
        <Button loading={save.isPending} disabled={tooLong} onClick={() => save.mutate()}>Save</Button>
      </Group>
    </Stack>
  </Modal>;
}
export default function StaffInvitations({ onConversation }: { onConversation: (id: string) => void }) {
  const [editor, setEditor] = useState(false), [history, setHistory] = useState(false), [page, setPage] = useState(0);
  const data = useQuery({ queryKey: ['mc-staff-invitations', page], queryFn: () => staffInvitesApi.read(page * 25), refetchInterval: 15000 });
  if (data.error) return <Alert color="red">{messageError(data.error)}</Alert>;
  if (!data.data?.canConfigure || !data.data.settings) return null;
  const settings = data.data.settings;
  return <Paper withBorder p="md"><Stack>
    <Group justify="space-between">
      <Group><IconBrandWhatsapp size={22} /><div><Text fw={600}>Staff group invitations</Text>
        <Text size="sm" c="dimmed">{settings.daysAfterArrival} day{settings.daysAfterArrival === 1 ? '' : 's'} after arrival · {settings.sendTime} · {settings.timeZone}</Text></div>
        <Badge color={settings.enabled ? 'teal' : 'gray'}>{settings.enabled ? 'Enabled' : 'Paused'}</Badge>
      </Group>
      <Group gap="xs"><Button variant="light" onClick={() => setHistory(v => !v)}>History</Button>
        <Button variant="light" leftSection={<IconSettings size={16} />} onClick={() => setEditor(true)}>Configure</Button></Group>
    </Group>
    {history && <><ScrollArea><Table miw={600}><Table.Thead><Table.Tr>{['Staff', 'Arrival', 'Scheduled', 'Status', 'Details', ''].map(t => <Table.Th key={t}>{t}</Table.Th>)}</Table.Tr></Table.Thead>
      <Table.Tbody>{data.data.history?.map(row => <Table.Tr key={row.id}>
        <Table.Td>{[row.firstName, row.lastName].filter(Boolean).join(' ') || (row.user_id ? `Staff #${row.user_id}` : 'Former staff member')}</Table.Td>
        <Table.Td>{row.arrival_date}</Table.Td><Table.Td>{new Date(row.due_at).toLocaleString(undefined, { timeZone: settings.timeZone })}</Table.Td>
        <Table.Td><Badge color={['blocked', 'failed', 'unknown'].includes(row.status) ? 'orange' : 'teal'}>{row.status}</Badge></Table.Td>
        <Table.Td>{row.last_error}</Table.Td><Table.Td>{row.conversation_id && <Button variant="light" size="xs" onClick={() => onConversation(row.conversation_id!)}>Open chat</Button>}</Table.Td>
      </Table.Tr>)}</Table.Tbody></Table></ScrollArea>
      {!data.data.history?.length && <Text ta="center" c="dimmed">No staff invitations scheduled.</Text>}
      <Group justify="center"><Button variant="light" disabled={!page} onClick={() => setPage(v => v - 1)}>Previous</Button><Text>{page + 1}</Text>
        <Button variant="light" disabled={!data.data.hasMore} onClick={() => setPage(v => v + 1)}>Next</Button></Group></>}
    {editor && <Editor initial={settings} onClose={() => setEditor(false)} />}
  </Stack></Paper>;
}
