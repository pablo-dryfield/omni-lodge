import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { callMcpApi } from './gateway.js';
import type { Capability } from './contracts.js';
import { socialPlannerPreviewOutput } from './socialPlannerWriteSchemas.js';

const id = z.number().int().positive().max(2147483647);
const reason = z.string().trim().min(3).max(2000);
const plan = z.strictObject({ id, scheduledDate: z.iso.date(), reason });
const production = z.strictObject({ id, reason });

export const socialPlannerStageCapabilities: Capability[] = (['plan', 'start_production'] as const).map(mode => {
  const name = 'social_planner.' + mode;
  return {
    name, module: 'Social Media Planner', version: 1, risk: 'high-impact',
    pageAnyOf: ['social-media'], moduleAction: ['social-media-content', 'update'],
    permission: 'Current Social Media page and native content-update permission, with company-administration and external-portal boundaries. Published content and completed-task dates require their separate task-aware workflow.',
    input: mode === 'plan' ? plan : production, output: z.json(), recovery: 'transactional-database-receipt-v1',
    backend: 'POST /api/social-media/content/:id/' + (mode === 'plan' ? 'plan' : 'start-production'),
    description: mode === 'plan'
      ? 'Set the reviewed planning date of unpublished content. An idea must have its native complete planning brief and becomes Planned; later active unpublished stages keep their stage. Does not schedule provider publication or complete a task. Locked source revision, actor/time before/after/reason audit and encrypted recovery receipt commit together.'
      : 'Start production of the exact reviewed Planned record and record the authenticated producer and actual save time. Does not create Drive folders, upload media, publish or complete tasks. Published-content history stays separate. Locked source revision, actor/time before/after/reason audit and encrypted recovery receipt commit together.',
    intent: (_input, preview) => ({ mode, recordDigest: (preview.guard as { recordDigest: string }).recordDigest, proposed: preview.change }),
    preview: async (token, raw) => {
      const selected = mode === 'plan' ? { mode: 'plan' as const, ...plan.parse(raw) }
        : { mode: 'start_production' as const, ...production.parse(raw) };
      const body = selected.mode === 'plan' ? { mode: selected.mode, id: selected.id, scheduledDate: selected.scheduledDate }
        : { mode: selected.mode, id: selected.id };
      const response = await callMcpApi(token, { capability: name, method: 'POST', path: '/api/social-media/content/preview', body, write: false });
      if (response.status >= 400) throw new HttpError(response.status, 'The native planner refused this proposed stage action.');
      const quoted = socialPlannerPreviewOutput.safeParse(response.data);
      if (!quoted.success || !quoted.data.recordDigest) throw new HttpError(502, 'The native stage preview response changed.');
      return {
        summary: selected.mode === 'plan' ? 'Plan this Social Media content' : 'Start Social Media production',
        before: quoted.data.before, change: quoted.data.proposed,
        guard: { recordDigest: quoted.data.recordDigest, proposed: quoted.data.proposed },
        effects: [...quoted.data.effects, 'Content, before/after/reason audit and encrypted receipt commit atomically. Recover an uncertain response rather than repeating the operation.'],
        request: { capability: name, method: 'POST', path: '/api/social-media/content/' + selected.id + (selected.mode === 'plan' ? '/plan' : '/start-production'),
          body: { ...(selected.mode === 'plan' ? { scheduledDate: selected.scheduledDate } : {}), expectedRecordDigest: quoted.data.recordDigest, mcpReason: selected.reason }, write: true },
      };
    },
  };
});
