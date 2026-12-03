import { Link } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { Alert, Badge, Button, Checkbox, Group, Loader, Modal, MultiSelect, NumberInput, Pagination, Paper, Select, SimpleGrid, Stack, Switch, TagsInput, Text, Textarea, TextInput, Title } from '@mantine/core';
import axios from '../../utils/axiosInstance';

type Rule = { id: string; name: string; enabled: boolean; kind: 'booking_phone' | 'booking_review' | 'staff_approval';
  startDate: string | null; platforms: string[]; productIds: number[]; staffTypes: string[]; offsetDays: number;
  shiftTemplateIds: number[]; taskTemplateId?: number | null; shiftRoleSlugs: string[]; instructions: string;
  dateAnchor?: 'arrival' | 'approval'; taskTemplates?: { templateId: number; titleSuffix: string }[] };
type Task = { id: string; task_log_id?: number | null; title: string; task_date: string; status: string; kind: string; owner_id: number | null; canEdit: boolean;
  booking_id: string | null; subject_user_id: number | null; guest_first_name?: string; guest_last_name?: string;
  platform?: string; platform_booking_id?: string; guest_phone?: string; staff_first_name?: string; staff_last_name?: string;
  owner_first_name?: string; owner_last_name?: string; updated_at: string; rule_id: string;
  meta: { waitingForPhone?: boolean; assignmentIssue?: string; autoWaiver?: string; waiverNote?: string; instructions?: string } };
type Result = { tasks: Task[]; counts: { status: string; count: string; unassigned: string }[]; rules: { id: string; enabled: boolean }[]; configuration?: Rule[] | null;
  diagnostics: { kind: string; entity_id: string; error: string; attempts: number }[]; products: { value: string; label: string }[];
  taskTemplates: { value: string; label: string; disabled?: boolean }[]; canManage: boolean; canSynchronize: boolean; canConfigure: boolean; pageSize: number };
type Options = { group: string; items: { value: string; label: string }[] }[];
const ROOT = '/assistantManagerTasks/automations';
const message = (e: unknown): string => {
  const error = e as { response?: { data?: { message?: string }[] }; message?: string };
  return error.response?.data?.[0]?.message ?? error.message ?? 'The task request failed.';
};
const kinds = [{ value: 'booking_phone', label: 'Collect booking phone number' }, { value: 'booking_review', label: 'Request customer feedback' }, { value: 'staff_approval', label: 'Staff approval → task templates' }];

export default function StationaryTasksPanel({ shiftTemplates }: { shiftTemplates: Options }) {
  const [from, setFrom] = useState(dayjs().subtract((dayjs().day() + 6) % 7, 'day').format('YYYY-MM-DD'));
  const [to, setTo] = useState(dayjs().add(6 - (dayjs().day() + 6) % 7, 'day').format('YYYY-MM-DD'));
  const [page, setPage] = useState(1), [data, setData] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Task | null>(null);
  const [phone, setPhone] = useState(''), [note, setNote] = useState(''), [contacted, setContacted] = useState(false);
  const [waiver, setWaiver] = useState<string | null>(null);
  const [ruleDraft, setRuleDraft] = useState<Rule[] | null>(null), [ruleReason, setRuleReason] = useState('');
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const seq = ++sequence.current;
    setBusy(true); setError(null);
    try { const r = await axios.get<Result>(ROOT + '/tasks', { params: { from, to, page: page - 1 }, withCredentials: true }); if (seq === sequence.current) setData(r.data); }
    catch (e) { if (seq === sequence.current) setError(message(e)); }
    finally { if (seq === sequence.current) setBusy(false); }
  }, [from, to, page]);
  const invalidateLoad = useCallback(() => { sequence.current++; }, []);
  useEffect(() => { void load(); return invalidateLoad; }, [load, invalidateLoad]);
  const count = (status: string) => Number(data?.counts.find(c => c.status === status)?.count ?? 0);
  const total = data?.counts.reduce((sum, c) => sum + Number(c.count), 0) ?? 0;
  const unassigned = data?.counts.reduce((sum, c) => sum + Number(c.unassigned), 0) ?? 0;
  const open = (task: Task) => { setSelected(task); setPhone(task.guest_phone ?? ''); setNote(''); setContacted(false); setWaiver(null); setError(null); };
  const act = async (action: string) => {
    if (!selected) return;
    setBusy(true); setError(null);
    try {
      await axios.patch(ROOT + '/tasks/' + selected.id, { action, phone, reason: note, contacted, waiverReason: waiver,
        expectedUpdatedAt: new Date(selected.updated_at).toISOString() }, { withCredentials: true });
      setSelected(null); await load();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const updateRule = (index: number, patch: Partial<Rule>) => setRuleDraft(prev => prev?.map((r, i) => i === index ? { ...r, ...patch } : r) ?? null);
  const saveRules = async () => {
    setBusy(true); setError(null);
    try { await axios.put(ROOT + '/rules', { rules: ruleDraft, reason: ruleReason }, { withCredentials: true }); setRuleDraft(null); await load(); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  return <Stack gap="md">
    <Group justify="space-between"><div><Title order={2}>Stationary tasks</Title><Text c="dimmed" size="sm">Booking follow-ups and staff approval tasks. Responsibility follows the published schedule; swaps keep the date.</Text></div>
      <Group><Button variant="default" onClick={() => void load()} loading={busy}>Refresh</Button>
        {data?.canSynchronize && <Button variant="light" onClick={async () => { setBusy(true); try { await axios.post(ROOT + '/synchronize', {}, { withCredentials: true }); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); } }}>Synchronize</Button>}
        {data?.canConfigure && <Button onClick={() => { setRuleDraft((data.configuration ?? []).map(r => ({ ...r }))); setRuleReason(''); }}>Automation rules</Button>}</Group></Group>
    {error && <Alert color="red" title="Task planner">{error}</Alert>}
    <SimpleGrid cols={{ base: 2, md: 4 }}>{[['Pending', count('pending')], ['Completed', count('completed')], ['Waived', count('waived')], ['Unassigned', unassigned]].map(([label, value]) => <Paper key={label} withBorder p="md" radius="md" ta="center"><Text size="sm" c="dimmed">{label}</Text><Text size="xl" fw={700}>{value}</Text></Paper>)}</SimpleGrid>
    <Group grow><TextInput type="date" label="From" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /><TextInput type="date" label="To" value={to} onChange={e => { setTo(e.target.value); setPage(1); }} /></Group>
    {unassigned > 0 && <Alert color="orange" title="Responsibility not assigned">{unassigned} pending {unassigned === 1 ? 'task has' : 'tasks have'} no single responsible person on a published shift. Dates stay fixed. Publishing or republishing the schedule will update responsibility.</Alert>}
    {data?.diagnostics.map(d => <Alert key={d.kind + d.entity_id} color="red" title={'Synchronization issue · ' + d.kind + ' #' + d.entity_id}>{d.error} Attempts: {d.attempts}.</Alert>)}
    {data?.canSynchronize && data.diagnostics.length > 0 && <Button color="orange" variant="light" disabled={busy} onClick={async () => {
      setBusy(true); try { await axios.post(ROOT + '/synchronize', { retryFailures: true }, { withCredentials: true }); await load(); }
      catch (e) { setError(message(e)); } finally { setBusy(false); }
    }}>Retry failed synchronization</Button>}
    {busy && !data ? <Loader /> : data?.tasks.length === 0 ? <Paper withBorder p="xl" ta="center"><Text>No stationary tasks in this period.</Text><Text size="sm" c="dimmed">Configure and enable a rule to start generating tasks.</Text></Paper> : data?.tasks.map(task => {
      const rule = data.rules.find(r => r.id === task.rule_id);
      const name = [task.guest_first_name ?? task.staff_first_name, task.guest_last_name ?? task.staff_last_name].filter(Boolean).join(' ');
      return <Paper key={task.id} withBorder p="md" radius="md">
        <Group justify="space-between" align="flex-start"><Stack gap={4}><Text fw={700}>{task.title}</Text><Text>{name || 'Source removed'}{task.platform_booking_id ? ' · ' + task.platform_booking_id : ''}</Text>
          <Text size="sm" c="dimmed">{dayjs(task.task_date).format('ddd, D MMM YYYY')}{task.platform ? ' · ' + task.platform : ''}</Text>
          <Text size="sm">{task.owner_id ? 'Responsible: ' + [task.owner_first_name, task.owner_last_name].filter(Boolean).join(' ') : 'Unassigned'}</Text>
          {task.meta.assignmentIssue && task.status === 'pending' && <Text size="sm" c="orange">{task.meta.assignmentIssue}</Text>}
          {task.meta.waitingForPhone && task.status === 'pending' && <Text size="sm" c="orange">Waiting for the customer phone number</Text>}
          {task.status === 'waived' && (task.meta.autoWaiver || task.meta.waiverNote) && <Text size="sm" c="dimmed">{task.meta.waiverNote ?? task.meta.autoWaiver?.replace(/_/g, ' ')}</Text>}
        </Stack><Stack align="center" gap="xs"><Badge color={task.status === 'completed' ? 'green' : task.status === 'waived' ? 'gray' : 'blue'}>{task.status}</Badge>
          {rule?.enabled ? <Button disabled={busy} variant="light" onClick={() => open(task)}>Open task</Button> : <Text size="xs" c="dimmed">Rule disabled</Text>}</Stack></Group>
      </Paper>;
    })}
    {data && <Group justify="center"><Pagination value={page} onChange={setPage} total={Math.max(1, Math.ceil(total / data.pageSize))} /></Group>}
    <Modal opened={selected !== null} onClose={() => setSelected(null)} title={selected?.title} centered>
      <Stack><Text size="sm">{selected?.meta.instructions}</Text>
        {error && <Alert color="red">{error}</Alert>}
        {selected?.status === 'pending' && !selected.task_log_id && selected.kind === 'booking_phone' && <TextInput label="Customer phone number" placeholder="+48…" value={phone} onChange={e => setPhone(e.target.value)} />}
        {selected?.status === 'pending' && !selected.task_log_id && selected.kind === 'booking_review' && <>
          <Text fw={600}>{selected.guest_phone ?? 'Phone number not available'}</Text>
          <Checkbox label="I sent the customer an invitation for honest feedback" checked={contacted} onChange={e => setContacted(e.currentTarget.checked)} disabled={selected.meta.waitingForPhone} />
        </>}
        <Textarea label={selected?.kind === 'staff_approval' ? 'Task outcome' : 'Note / reason'} value={note} onChange={e => setNote(e.target.value)} />
        {selected && !selected.canEdit && <Alert color="orange">This task is unassigned or belongs to another person. Publish the responsible schedule or ask a manager to assign its shift.</Alert>}
        {selected?.task_log_id && <Button component={Link} to={'/assistant-manager-tasks?section=dashboard&task=' + selected.task_log_id + '&taskDate=' + selected.task_date}>Open in dashboard</Button>}
        {selected?.status === 'pending' && selected.canEdit && <>{!selected.task_log_id && <Button loading={busy} onClick={() => void act('complete')} disabled={selected.kind === 'booking_review' && (selected.meta.waitingForPhone || !contacted)}>Complete task</Button>}
          <Select label="Unable to complete" placeholder="Choose a reason to waive" value={waiver} onChange={setWaiver} data={[{ value: 'customer_opt_out', label: 'Customer does not want contact' }, { value: 'contact_unavailable', label: 'Contact details unavailable' }, { value: 'duplicate', label: 'Duplicate request' }, { value: 'not_applicable', label: 'Task not applicable' }]} />
          <Button variant="light" color="orange" disabled={!waiver || !note.trim()} loading={busy} onClick={() => void act('waive')}>Waive with reason</Button></>}
        {data?.canManage && selected?.status !== 'pending' && <Button disabled={!note.trim()} loading={busy} onClick={() => void act('reopen')}>Reopen with reason</Button>}
      </Stack>
    </Modal>
    <Modal opened={ruleDraft !== null} onClose={() => setRuleDraft(null)} title="Automation rules" size="xl" centered>
      <Stack><Alert color="blue">Rules create normal dashboard tasks with template evidence, points and completion progress; they do not send messages. Enable each rule from an explicit date and select its responsible shift templates. Staff rules run when approval is granted and can create several tasks.</Alert>
        {error && <Alert color="red">{error}</Alert>}
        {ruleDraft?.map((rule, i) => <Paper key={rule.id} withBorder p="md" radius="md"><Stack gap="sm">
          <Group justify="space-between"><Text fw={700}>{rule.name}</Text><Switch label="Enabled" checked={rule.enabled} onChange={e => updateRule(i, { enabled: e.currentTarget.checked })} /></Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }}><TextInput label="Task name" value={rule.name} onChange={e => updateRule(i, { name: e.target.value })} />
            <Select label="Trigger" data={kinds} value={rule.kind} onChange={v => updateRule(i, { kind: v as Rule['kind'], offsetDays: v === 'booking_phone' ? 0 : rule.offsetDays })} />
            <TextInput label="Start generating from" type="date" value={rule.startDate ?? ''} onChange={e => updateRule(i, { startDate: e.target.value || null })} />
            <NumberInput label="Days after selected date" min={0} max={90} disabled={rule.kind === 'booking_phone'} value={rule.offsetDays} onChange={v => updateRule(i, { offsetDays: Number(v) })} />
            <MultiSelect searchable clearable label="Responsible shift templates" description="Match any selected shift on the task date without duplicating tasks." data={shiftTemplates} value={rule.shiftTemplateIds.map(String)} onChange={v => updateRule(i, { shiftTemplateIds: v.map(Number) })} />
            <TagsInput label="Responsible shift roles" description="Use role slugs from Shift Roles" data={['manager', 'assistant-manager']} value={rule.shiftRoleSlugs} onChange={v => updateRule(i, { shiftRoleSlugs: v })} />
            {rule.kind !== 'staff_approval' ? <><Select searchable clearable label="Task template" placeholder="Default booking follow-up template" data={data?.taskTemplates ?? []} value={rule.taskTemplateId ? String(rule.taskTemplateId) : null} onChange={v => updateRule(i, { taskTemplateId: v ? Number(v) : null })} /><TagsInput label="Booking platforms" description="Select or add a configured platform identifier" data={['airbnb','getyourguide','civitatis','viator','rezdy','ecwid','omnilodge','freetour','fareharbor']} value={rule.platforms} onChange={v => updateRule(i, { platforms: v })} />
              <MultiSelect searchable label="Products" placeholder="Every product" description="Leave empty for every product" data={data?.products ?? []} value={rule.productIds.map(String)} onChange={v => updateRule(i, { productIds: v.map(Number) })} /></>
              : <><MultiSelect label="Approved staff profiles" data={[{ value: 'volunteer', label: 'Volunteer' }, { value: 'long_term', label: 'Long Term' }, { value: 'assistant_manager', label: 'Assistant Manager' }, { value: 'manager', label: 'Manager' }, { value: 'guide', label: 'Guide' }]} value={rule.staffTypes} onChange={v => updateRule(i, { staffTypes: v })} />
                <Select label="Calculate task date from" data={[{ value: 'arrival', label: 'Arrival date' }, { value: 'approval', label: 'Approval date' }]} value={rule.dateAnchor ?? 'arrival'} onChange={v => updateRule(i, { dateAnchor: v as Rule['dateAnchor'] })} /></>}
          </SimpleGrid>
          {rule.kind === 'staff_approval' && <><MultiSelect searchable label="Task templates to create" description="Select standard templates. Managed photo, attendance and publishing workflows keep their existing controls." data={data?.taskTemplates ?? []}
            value={(rule.taskTemplates ?? []).map(t => String(t.templateId))}
            onChange={values => updateRule(i, { taskTemplates: values.map(v => rule.taskTemplates?.find(t => t.templateId === Number(v)) ?? { templateId: Number(v), titleSuffix: '' }) })} />
            {(rule.taskTemplates ?? []).map(target => <TextInput key={target.templateId} label={(data?.taskTemplates.find(t => t.value === String(target.templateId))?.label ?? 'Task') + ' · title suffix'}
              description="Generated title: Person’s name — suffix. Leave empty to use the template name."
              value={target.titleSuffix} onChange={e => updateRule(i, { taskTemplates: rule.taskTemplates?.map(t => t.templateId === target.templateId ? { ...t, titleSuffix: e.target.value } : t) })} />)}
          </>}
          <Textarea label="Task instructions / fallback" value={rule.instructions} onChange={e => updateRule(i, { instructions: e.target.value })} />
        </Stack></Paper>)}
        <Button variant="light" onClick={() => setRuleDraft(prev => [...(prev ?? []), { id: 'rule-' + Date.now(), name: 'New booking follow-up', enabled: false, kind: 'booking_review', startDate: null, platforms: [], productIds: [], staffTypes: [], offsetDays: 1, shiftTemplateIds: [], shiftRoleSlugs: ['manager'], instructions: 'Invite honest customer feedback.' }])}>New rule</Button>
        <TextInput label="Reason for configuration change" value={ruleReason} onChange={e => setRuleReason(e.target.value)} />
        <Button onClick={() => void saveRules()} loading={busy} disabled={!ruleReason.trim()}>Save rules</Button>
      </Stack>
    </Modal>
  </Stack>;
}
