import { useState } from 'react';
import { ActionIcon, Alert, Button, Group, Modal, Paper, SegmentedControl, Select, Stack, Switch,
  TagsInput, Text, Textarea, TextInput, Tooltip } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import { useUpdateConfigEntry } from '../../api/config';
import { cloneOriginRules, describeOriginRule, ORIGIN_FIELDS, originValue, type OriginField, type OriginRule } from '../../utils/bookingOriginReport';
import type { RevenueBookingRow } from './RevenueBookingsTable';
import { centeredReportInput, centeredReportSelect, centeredReportMultiSelect } from './bookingReportStyles';
import classes from './BookingReportLayout.module.css';

type Props = { rules: OriginRule[]; configKey: string; rows: RevenueBookingRow[]; onClose: () => void; onSaved: () => void };
const BookingOriginRulesEditor = ({ rules, configKey, rows, onClose, onSaved }: Props) => {
  const [draft, setDraft] = useState(() => cloneOriginRules(rules));
  const [reason, setReason] = useState('Update combined origins in Booking Summary');
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateConfigEntry();
  const patch = (index: number, values: Partial<OriginRule>) => setDraft(current => current.map((rule, i) => i === index ? { ...rule, ...values } : rule));
  const move = (index: number, direction: -1 | 1) => setDraft(current => {
    const next = [...current]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; return next;
  });
  const save = async () => {
    setError(null);
    try { await update.mutateAsync({ key: configKey, value: draft, reason: reason.trim() }); onSaved(); }
    catch (e) {
      const body = (e as { response?: { data?: { message?: string } | Array<{ message?: string }> } }).response?.data;
      setError((Array.isArray(body) ? body[0]?.message : body?.message) ?? 'Unable to save combined origins.');
    }
  };
  return <Modal opened onClose={onClose} title="Combined Origins" centered size="xl" closeOnClickOutside={!update.isPending}
    closeOnEscape={!update.isPending} withCloseButton={!update.isPending} classNames={{ body: classes.section, title: classes.modalTitle }} styles={{ title: { fontWeight: 700 } }}>
    <Stack gap="md">
      <Text size="sm" c="dimmed">Combine source tags and discount codes under one name. The first matching enabled origin receives the booking, so it is counted once.</Text>
      {draft.map((rule, index) => <Paper key={rule.id} withBorder radius="md" p="md"><Stack gap="sm">
        <Group justify="center" align="flex-end" gap="sm" wrap="wrap">
          <TextInput label="Origin Name" value={rule.name} maxLength={80} required styles={centeredReportInput} style={{ flex: '1 1 220px' }}
            onChange={event => patch(index, { name: event.currentTarget.value })} />
          <Group justify="center" align="center" gap="xs" pb={5}>
            <Switch label="Enabled" checked={rule.enabled} onChange={event => patch(index, { enabled: event.currentTarget.checked })} />
            <Tooltip label="Higher priority"><ActionIcon aria-label={`Move ${rule.name} up`} variant="light" disabled={index === 0} onClick={() => move(index, -1)}><IconArrowUp size={17} /></ActionIcon></Tooltip>
            <Tooltip label="Lower priority"><ActionIcon aria-label={`Move ${rule.name} down`} variant="light" disabled={index === draft.length - 1} onClick={() => move(index, 1)}><IconArrowDown size={17} /></ActionIcon></Tooltip>
            <ActionIcon aria-label={`Remove ${rule.name}`} variant="subtle" color="red" onClick={() => setDraft(current => current.filter(item => item.id !== rule.id))}><IconTrash size={17} /></ActionIcon>
          </Group>
        </Group>
        <SegmentedControl value={rule.match} onChange={value => patch(index, { match: value === 'all' ? 'all' : 'any' })}
          data={[{ value: 'any', label: 'Any Condition (OR)' }, { value: 'all', label: 'All Conditions (AND)' }]} />
        {rule.conditions.map((condition, conditionIndex) => <Group key={conditionIndex} justify="center" align="flex-end" gap="sm" wrap="wrap">
          <Select label="Field" value={condition.field} allowDeselect={false} styles={centeredReportSelect} style={{ flex: '1 1 170px' }}
            data={ORIGIN_FIELDS.map(field => ({ value: field.key, label: field.label,
              disabled: rule.conditions.some((other, i) => i !== conditionIndex && other.field === field.key) }))}
            onChange={value => patch(index, { conditions: rule.conditions.map((item, i) => i === conditionIndex ? { field: value as OriginField, values: [] } : item) })} />
          <TagsInput label="Equals Any Of" placeholder="Select or type a value and press Enter" value={condition.values} maxTags={20} styles={centeredReportMultiSelect}
            style={{ flex: '2 1 260px' }} data={[...new Set(rows.map(row => originValue(row, condition.field)).filter((v): v is string => v !== null))]}
            onChange={values => patch(index, { conditions: rule.conditions.map((item, i) => i === conditionIndex ? { ...item, values } : item) })} />
          <ActionIcon mb={5} aria-label={`Remove ${rule.name} condition ${conditionIndex + 1}`} color="red" variant="subtle"
            disabled={rule.conditions.length === 1} onClick={() => patch(index, { conditions: rule.conditions.filter((_, i) => i !== conditionIndex) })}><IconTrash size={17} /></ActionIcon>
        </Group>)}
        <Group justify="center" align="center" gap="sm">
          <Button size="xs" variant="light" leftSection={<IconPlus size={15} />} disabled={rule.conditions.length >= ORIGIN_FIELDS.length}
            onClick={() => patch(index, { conditions: [...rule.conditions, { field: ORIGIN_FIELDS.find(field => !rule.conditions.some(item => item.field === field.key))!.key, values: [] }] })}>Add Condition</Button>
          <Switch label="Case-sensitive matching" checked={rule.caseSensitive} onChange={event => patch(index, { caseSensitive: event.currentTarget.checked })} />
        </Group>
        <Text size="xs" c="dimmed" ta="center">{describeOriginRule(rule)}</Text>
      </Stack></Paper>)}
      <Button variant="light" leftSection={<IconPlus size={16} />} disabled={draft.length >= 50} onClick={() => setDraft(current => [...current,
        { id: `origin-${crypto.randomUUID()}`, name: '', enabled: true, caseSensitive: false, match: 'any', conditions: [{ field: 'utmSource', values: [] }] }])}>Add Origin</Button>
      <Textarea label="Reason for Change" styles={centeredReportInput} required minRows={2} maxLength={1000} value={reason} onChange={event => setReason(event.currentTarget.value)} />
      {error && <Alert color="red">{error}</Alert>}
      <Group justify="center"><Button variant="default" disabled={update.isPending} onClick={onClose}>Cancel</Button>
        <Button loading={update.isPending} disabled={reason.trim().length < 5 || draft.some(rule => !rule.name.trim() || rule.conditions.some(condition => !condition.values.length))}
          onClick={() => void save()}>Save Origins</Button></Group>
    </Stack>
  </Modal>;
};
export default BookingOriginRulesEditor;
