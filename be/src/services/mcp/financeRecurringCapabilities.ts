import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { managerRoles, type Capability } from './contracts.js';
import { callMcpApi } from './gateway.js';
import { financeRecurringCreateData, financeRecurringChanges, financeRecurringPreviewInput, type FinanceRecurringPreviewInput } from './financeRecurringSchemas.js';

const id = z.number().int().positive().max(2147483647), reason = z.string().trim().min(3).max(1000);
const source = z.looseObject({ sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), before: z.json(), prepared: z.json(), references: z.array(z.json()),
  effects: z.array(z.string()), previewOnly: z.literal(true), persistedRules: z.literal(false), persistedOccurrences: z.literal(false) });
const common = { module: 'Finance', version: 1, pageAnyOf: ['finance'], roles: managerRoles,
  permission: 'Current Finance page, role, company and account boundaries plus native recurring actions. Reads of existing rules require recurring-view; occurrence actions also require transaction-view and update. Native fund/staff-receipt protections remain in force.' };
const base = '/api/finance/recurring-rules', previewPath = base+'/preview';
const recurringView = ['finance-recurring','view'] as const;
const definitions = [
  { mode: 'create', name: 'finance.recurring_rules.create', risk: 'high-impact', input: z.strictObject({draftId:z.string().uuid(),data:financeRecurringCreateData,reason}),
    actions: [['finance-recurring','create']], backend:'POST '+base, method:'POST', summary:'Create a recurring finance rule' },
  { mode: 'update', name: 'finance.recurring_rules.update', risk: 'high-impact', input: z.strictObject({ruleId:id,changes:financeRecurringChanges,reason}),
    actions: [recurringView,['finance-recurring','update']], backend:'PUT '+base+'/:id', method:'PUT', summary:'Update a recurring finance rule' },
  { mode: 'delete', name: 'finance.recurring_rules.delete', risk: 'destructive', input: z.strictObject({ruleId:id,reason}),
    actions: [recurringView,['finance-recurring','delete']], backend:'DELETE '+base+'/:id', method:'DELETE', summary:'Delete a recurring finance rule' },
  { mode: 'post', name: 'finance.recurring_occurrences.post', risk: 'high-impact', input: z.strictObject({ruleId:id,transactionId:id,reason}),
    actions: [recurringView,['finance-recurring','update'],['finance-transactions','view'],['finance-transactions','update']], backend:'POST '+base+'/:id/occurrences/:transactionId/post', method:'POST', summary:'Mark a recurring occurrence paid in the ledger' },
  { mode: 'void', name: 'finance.recurring_occurrences.void', risk: 'high-impact', input: z.strictObject({ruleId:id,transactionId:id,reason}),
    actions: [recurringView,['finance-recurring','update'],['finance-transactions','view'],['finance-transactions','update']], backend:'POST '+base+'/:id/occurrences/:transactionId/void', method:'POST', summary:'Void an unposted recurring occurrence' },
] as const;

export const financeRecurringCapabilities: Capability[] = [
  { ...common, name:'finance.recurring_rules.preview', risk:'read', input:financeRecurringPreviewInput, output:source,
    moduleActionsAnyOf:[['finance-recurring','create'],['finance-recurring','update'],['finance-recurring','delete']], backend:'POST '+previewPath,
    description:'Calculate a native recurring-rule creation, edit, deletion, occurrence posting or void proposal in a PostgreSQL read-only transaction. Exact mode-specific native permissions are checked again by the application. Shows schedule, template, references and effects without saving a rule, occurrence or audit. Lifecycle stops preserve native failing-reference behavior. Posting is bookkeeping only; no bank/provider transfer or staff payment is executed.',
    request:raw=>({capability:'finance.recurring_rules.preview',method:'POST',path:previewPath,body:financeRecurringPreviewInput.parse(raw),write:false}) },
  ...definitions.map((definition):Capability=>({ ...common, name:definition.name, risk:definition.risk, input:definition.input, output:z.json(),
    moduleActions:definition.actions, backend:definition.backend, recovery:'transactional-database-receipt-v1',
    description:definition.summary+' after review of the exact native calculation and current source. Uses existing native services, permissions and protections. Rule/occurrence changes, actor/time before/after/reason audit, creation identity and encrypted recovery receipt commit together. Recover lost responses without repeating the action. Active rules can generate planned entries automatically; these operations do not transfer, charge, refund or pay money. Execution cursors, approval identities and system metadata are server-owned.',
    intent:(_raw,preview)=>({mode:definition.mode,sourceDigest:(preview.guard as {sourceDigest:string}).sourceDigest}),
    preview:async(token,raw)=>{
      const p=definition.input.parse(raw);
      const selection=financeRecurringPreviewInput.parse('data' in p?{mode:'create',data:p.data}:'changes' in p?{mode:'update',ruleId:p.ruleId,changes:p.changes}
        :'transactionId' in p?{mode:definition.mode,ruleId:p.ruleId,transactionId:p.transactionId}:{mode:'delete',ruleId:p.ruleId});
      const result=await callMcpApi(token,{capability:definition.name,method:'POST',path:previewPath,body:selection,write:false});
      if(result.status>=400)throw new HttpError(result.status,'The native recurring workflow refused this proposal.');
      const parsed=source.safeParse(result.data);if(!parsed.success)throw new HttpError(502,'The native recurring preview response changed.');const quoted=parsed.data;
      const body={...('data' in selection?selection.data:'changes' in selection?selection.changes:{}),expectedSourceDigest:quoted.sourceDigest,mcpReason:p.reason,
        ...('draftId' in p?{mcpDraftId:p.draftId.toLowerCase()}:{})};
      const path=base+('ruleId' in selection?'/'+selection.ruleId:'')+('transactionId' in selection?'/occurrences/'+selection.transactionId+'/'+definition.mode:'');
      return {summary:definition.summary,before:quoted.before,change:{prepared:quoted.prepared,references:quoted.references},guard:{sourceDigest:quoted.sourceDigest},
        effects:[...quoted.effects,'A changed source requires a new preview. The business change, native audit and recovery receipt commit atomically; there is no automatic provider action or financial reversal.'],
        request:{capability:definition.name,method:definition.method,path,body,write:true}};
    },
  })),
];
