import { DEFAULT_TASK_AUTOMATION_RULES, parseTaskAutomationRules } from '../taskAutomationConfig';

describe('task automation configuration', () => {
  const rule = { ...DEFAULT_TASK_AUTOMATION_RULES[0], enabled: true, startDate: '2026-12-03', shiftTemplateIds: [7] };
  it('starts with inactive, configurable booking and staff workflows', () => {
    expect(parseTaskAutomationRules(DEFAULT_TASK_AUTOMATION_RULES).every(r => !r.enabled)).toBe(true);
    expect(parseTaskAutomationRules([rule])[0].platforms).toContain('civitatis');
  });
  it('requires an explicit activation boundary and responsible shift', () => {
    expect(() => parseTaskAutomationRules([{ ...rule, startDate: null }])).toThrow('start date');
    expect(() => parseTaskAutomationRules([{ ...rule, shiftTemplateIds: [] }])).toThrow('shift template');
  });
  it('accepts multiple shifts and preserves legacy saved single-shift rules', () => {
    expect(parseTaskAutomationRules([{ ...rule, shiftTemplateIds: [7, 8, 7] }])[0].shiftTemplateIds).toEqual([7, 8]);
    const { shiftTemplateIds: _ids, ...legacy } = rule;
    expect(parseTaskAutomationRules([{ ...legacy, shiftTemplateId: 7 }])[0].shiftTemplateIds).toEqual([7]);
    expect(() => parseTaskAutomationRules([{ ...rule, shiftTemplateIds: [], shiftTemplateId: 7 }])).toThrow('shift templates');
    for (const bad of [null, '7', [0], [-1], [1.5], ['7'], Array(101).fill(7)]) {
      expect(() => parseTaskAutomationRules([{ ...rule, shiftTemplateIds: bad }])).toThrow('shift templates');
    }
  });
  it('rejects invalid dates, duplicate IDs and invalid offsets', () => {
    expect(() => parseTaskAutomationRules([{ ...rule, startDate: '2026-02-31' }])).toThrow('valid');
    expect(() => parseTaskAutomationRules([rule, rule])).toThrow('unique');
    expect(() => parseTaskAutomationRules([{ ...rule, offsetDays: 1 }])).toThrow('experience date');
    expect(() => parseTaskAutomationRules([{ ...rule, kind: 'booking_review', offsetDays: -1 }])).toThrow('offset');
  });
  it('allows independent platform/product filters and a configurable staff-arrival delay', () => {
    expect(parseTaskAutomationRules([{ ...DEFAULT_TASK_AUTOMATION_RULES[2], offsetDays: 5 }])[0].offsetDays).toBe(5);
    expect(parseTaskAutomationRules([{ ...rule, platforms: ['viator'], productIds: [28, 28] }])[0].productIds).toEqual([28]);
  });
  it('supports several task templates, individual title suffixes and an approval-date anchor', () => {
    const approval = { ...DEFAULT_TASK_AUTOMATION_RULES[2], enabled: true, startDate: '2026-12-03', shiftTemplateIds: [7],
      dateAnchor: 'approval', taskTemplates: [{ templateId: 10, titleSuffix: 'Equipment handover' }, { templateId: 11, titleSuffix: 'House orientation' }] };
    expect(parseTaskAutomationRules([approval])[0].taskTemplates).toHaveLength(2);
    expect(parseTaskAutomationRules([approval])[0].dateAnchor).toBe('approval');
    expect(() => parseTaskAutomationRules([{ ...approval, taskTemplates: [] }])).toThrow('at least one task template');
    expect(() => parseTaskAutomationRules([{ ...approval, taskTemplates: [approval.taskTemplates[0],approval.taskTemplates[0]] }])).toThrow('unique IDs');
  });
});
