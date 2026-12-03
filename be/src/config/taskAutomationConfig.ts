export const TASK_AUTOMATION_RULES_KEY = 'TASK_AUTOMATION_RULES';
export type TaskAutomationKind = 'booking_phone' | 'booking_review' | 'staff_approval';
export type TaskAutomationRule = {
  id: string;
  name: string;
  enabled: boolean;
  kind: TaskAutomationKind;
  startDate: string | null;
  platforms: string[];
  productIds: number[];
  staffTypes: string[];
  offsetDays: number;
  shiftTemplateIds: number[];
  shiftRoleSlugs: string[];
  instructions: string;
  dateAnchor?: 'arrival' | 'approval';
  taskTemplates?: Array<{ templateId: number; titleSuffix: string }>;
  taskTemplateId?: number | null;
};

export const DEFAULT_TASK_AUTOMATION_RULES: TaskAutomationRule[] = [
  { id: 'booking-phone', name: 'Collect customer phone number', enabled: false, kind: 'booking_phone',
    startDate: null, platforms: ['airbnb', 'getyourguide', 'civitatis'], productIds: [], staffTypes: [],
    offsetDays: 0, shiftTemplateIds: [], shiftRoleSlugs: ['manager'], instructions: 'Save the customer phone number from the booking platform before access expires.' },
  { id: 'booking-review', name: 'Request honest customer feedback', enabled: false, kind: 'booking_review',
    startDate: null, platforms: ['airbnb', 'getyourguide', 'civitatis'], productIds: [], staffTypes: [],
    offsetDays: 1, shiftTemplateIds: [], shiftRoleSlugs: ['manager'], instructions: 'Invite honest feedback from attending customers. Respect contact opt-outs.' },
  { id: 'staff-approval', name: 'Staff approval tasks', enabled: false, kind: 'staff_approval',
    startDate: null, platforms: [], productIds: [], staffTypes: ['volunteer', 'long_term'],
    offsetDays: 3, shiftTemplateIds: [], shiftRoleSlugs: ['manager'], instructions: 'Complete the selected task template for the approved staff member.',
    dateAnchor: 'arrival', taskTemplates: [] },
];

const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const text = (v: unknown, label: string, max: number): string => {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max) throw new Error(label + ' is required and must be at most ' + max + ' characters.');
  return v.trim();
};
const identifiers = (v: unknown, label: string): string[] => {
  if (!Array.isArray(v) || v.length > 100 || v.some(x => typeof x !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(x)))
    throw new Error(label + ' must contain lowercase identifiers.');
  return [...new Set(v as string[])];
};
export const parseTaskAutomationRules = (value: unknown): TaskAutomationRule[] => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(parsed) || parsed.length > 50) throw new Error('Task automation rules must be an array of at most 50 rules.');
  const ids = new Set<string>();
  return parsed.map(raw => {
    if (!object(raw)) throw new Error('Each task automation rule must be an object.');
    const id = text(raw.id, 'Rule ID', 64);
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id) || ids.has(id)) throw new Error('Rule IDs must be unique lowercase identifiers.');
    ids.add(id);
    if (!['booking_phone', 'booking_review', 'staff_approval'].includes(String(raw.kind))) throw new Error('Unknown task trigger.');
    if (typeof raw.enabled !== 'boolean') throw new Error('enabled must be true or false.');
    const startDate = raw.startDate === null ? null : text(raw.startDate, 'Start date', 10);
    if (startDate && (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || new Date(startDate + 'T12:00:00Z').toISOString().slice(0, 10) !== startDate))
      throw new Error('Start date must be a valid YYYY-MM-DD date.');
    const productIds = raw.productIds;
    if (!Array.isArray(productIds) || productIds.length > 100 || productIds.some(v => !Number.isSafeInteger(v) || v <= 0))
      throw new Error('Product IDs must be positive integers.');
    if (!Number.isInteger(raw.offsetDays) || Number(raw.offsetDays) < 0 || Number(raw.offsetDays) > 90) throw new Error('Day offset must be between 0 and 90.');
    // Normalize saved single-template rules without changing their activation or identity.
    const shiftIds = raw.shiftTemplateIds === undefined
      ? raw.shiftTemplateId == null ? [] : [raw.shiftTemplateId]
      : raw.shiftTemplateIds;
    if (!Array.isArray(shiftIds) || shiftIds.length > 100 || shiftIds.some(v => !Number.isSafeInteger(v) || v <= 0))
      throw new Error('Select up to 100 valid responsible shift templates.');
    const shiftTemplateIds = [...new Set(shiftIds as number[])];
    const taskTemplateId = raw.taskTemplateId ?? null;
    if (taskTemplateId !== null && (!Number.isSafeInteger(taskTemplateId) || Number(taskTemplateId) <= 0)) throw new Error('Select a valid task template.');
    const platforms = identifiers(raw.platforms, 'Platforms');
    const staffTypes = identifiers(raw.staffTypes, 'Staff profiles');
    if (staffTypes.some(v => !['volunteer', 'long_term', 'assistant_manager', 'manager', 'guide'].includes(v))) throw new Error('Unknown staff profile.');
    const shiftRoleSlugs = identifiers(raw.shiftRoleSlugs, 'Shift roles');
    if (raw.enabled && (!startDate || !shiftTemplateIds.length || !shiftRoleSlugs.length)) throw new Error('Enabled rules need a start date, responsible shift templates and shift role.');
    if (raw.enabled && (raw.kind === 'staff_approval' ? !staffTypes.length : !platforms.length)) throw new Error('Select at least one source platform or staff profile.');
    const dateAnchor = raw.dateAnchor ?? 'arrival';
    if (!['arrival','approval'].includes(String(dateAnchor))) throw new Error('Select arrival date or approval date as the task date anchor.');
    const rawTemplates = raw.taskTemplates ?? [];
    if (!Array.isArray(rawTemplates) || rawTemplates.length > 50) throw new Error('Select up to 50 task templates.');
    const templateIds = new Set<number>();
    const taskTemplates = rawTemplates.map(value => {
      if (!object(value) || !Number.isSafeInteger(value.templateId) || Number(value.templateId) <= 0
        || typeof value.titleSuffix !== 'string' || value.titleSuffix.length > 120 || templateIds.has(Number(value.templateId)))
        throw new Error('Task templates need unique IDs and a title suffix of up to 120 characters.');
      templateIds.add(Number(value.templateId));
      return { templateId: Number(value.templateId), titleSuffix: value.titleSuffix.trim() };
    });
    if (raw.kind === 'staff_approval' && raw.enabled && taskTemplates.length === 0) throw new Error('Select at least one task template for staff approval.');
    if (raw.kind === 'booking_phone' && raw.offsetDays !== 0) throw new Error('Phone collection must remain on the experience date.');
    return { id, name: text(raw.name, 'Task name', 160), enabled: raw.enabled, kind: raw.kind as TaskAutomationKind,
      startDate, platforms, productIds: [...new Set(productIds)], staffTypes, offsetDays: Number(raw.offsetDays),
      shiftTemplateIds, taskTemplateId: taskTemplateId as number | null, shiftRoleSlugs, instructions: text(raw.instructions, 'Instructions', 4000),
      ...(raw.kind === 'staff_approval' ? { dateAnchor: dateAnchor as 'arrival' | 'approval', taskTemplates } : {}) };
  });
};
