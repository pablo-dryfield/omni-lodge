import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Group, Loader, Modal, Select, Stack, Textarea, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconCalendarEvent } from '@tabler/icons-react';
import axios from '../../utils/axiosInstance';
import { apiErrorMessage } from '../../utils/apiErrorMessage';

type Option = { value: string; label: string };
type Assignment = { taskDate: string; userId: number | null; expectedUpdatedAt: string; ownerMode?: string; manualDate?: boolean; sourceDate?: string | null; users: Option[] };
type Props = { task: { id: number | string; taskDate: string; userId: number | null; updatedAt?: string | null; automationId?: string | null }; users?: Option[]; onClose: () => void; onSaved: () => void | Promise<void> };

export default function TaskReassignmentModal({ task, users = [], onClose, onSaved }: Props) {
  const [baseline, setBaseline] = useState<Assignment | null>(null);
  const [date, setDate] = useState(task.taskDate), [person, setPerson] = useState<string | null>(null);
  const [reason, setReason] = useState(''), [resetDate, setResetDate] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const mobile = useMediaQuery('(max-width: 48em)');
  useEffect(() => {
    let active = true;
    const request: Promise<Assignment> = task.automationId
      ? axios.get<Assignment>(`/assistantManagerTasks/automations/tasks/${task.automationId}/reassignment`).then(r => r.data)
      : Promise.resolve({ taskDate: task.taskDate, userId: task.userId, expectedUpdatedAt: task.updatedAt ?? '', users });
    request.then(value => { if (!active) return; setBaseline(value); setDate(value.taskDate); setPerson(task.automationId && value.ownerMode !== 'person' ? 'schedule' : value.userId ? String(value.userId) : 'schedule'); })
      .catch(cause => { if (active) setError(apiErrorMessage(cause, 'Unable to load task assignment.')); });
    return () => { active = false; };
    // The parent mounts a fresh dialog for each selected task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, task.automationId]);
  const initialPerson = task.automationId && baseline?.ownerMode !== 'person' ? 'schedule' : String(baseline?.userId ?? '');
  const changed = baseline && (date !== baseline.taskDate || person !== initialPerson || resetDate);
  return <Modal opened onClose={() => { if (!busy) onClose(); }} closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} title="Reassign / Reschedule Task" centered size="md" fullScreen={Boolean(mobile)}>
    <form onSubmit={async event => { event.preventDefault(); if (!baseline || !date || !person || !reason.trim() || !changed) return; setBusy(true); setError(null);
      try {
        if (task.automationId) await axios.patch(`/assistantManagerTasks/automations/tasks/${task.automationId}`, { action: 'reschedule', taskDate: resetDate && baseline.sourceDate ? baseline.sourceDate : date,
          ownerMode: person === 'schedule' ? 'schedule' : 'person', ...(person !== 'schedule' ? { userId: Number(person) } : {}), resetDate, reason, expectedUpdatedAt: baseline.expectedUpdatedAt });
        else await axios.patch(`/assistantManagerTasks/logs/${task.id}/manage`, { taskDate: date, userId: Number(person), expectedUpdatedAt: baseline.expectedUpdatedAt, reassignmentReason: reason });
        await onSaved();
      } catch (cause) { setError(apiErrorMessage(cause, 'Unable to change this task.')); } finally { setBusy(false); }
    }}><Stack>
      {!baseline && !error && <Loader mx="auto"/>}
      {error && <Alert color="red">{error}</Alert>}
      {baseline && <>
        <TextInput type="date" label="Task Date" required value={resetDate && baseline.sourceDate ? baseline.sourceDate : date} onChange={event => setDate(event.currentTarget.value)} disabled={busy || resetDate}/>
        {baseline.manualDate && baseline.sourceDate && <Checkbox label="Use original source date" checked={resetDate} onChange={event => setResetDate(event.currentTarget.checked)} disabled={busy}/>}
        <Select label="Assigned To" searchable required allowDeselect={false} value={person} onChange={setPerson} disabled={busy} data={[...(task.automationId ? [{ value: 'schedule', label: 'Follow Published Schedule' }] : []), ...baseline.users]}/>
        <Textarea label="Reason" required maxLength={2000} value={reason} onChange={event => setReason(event.currentTarget.value)} disabled={busy}/>
        <Group justify="center"><Button variant="default" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" leftSection={<IconCalendarEvent size={17}/>} loading={busy} disabled={!changed || !person || !date || !reason.trim()}>Save Changes</Button></Group>
      </>}
    </Stack></form>
  </Modal>;
}
