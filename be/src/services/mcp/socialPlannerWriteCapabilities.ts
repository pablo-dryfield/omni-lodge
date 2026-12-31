import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { callMcpApi } from './gateway.js';
import { type Capability } from './contracts.js';
import { socialPlannerCreateData, socialPlannerBriefChanges, socialPlannerPreviewInput } from './socialPlannerWriteSchemas.js';
const id = z.number().int().positive().max(2147483647), reason = z.string().trim().min(3).max(2000);
const source = z.strictObject({ before: z.json(), proposed: z.json(), recordDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  previewOnly: z.literal(true), persistedContent: z.literal(false), effects: z.array(z.string()) });
const common = { module: 'Social Media Planner', version: 1, pageAnyOf: ['social-media'],
  permission: 'Current Social Media page and exact native content action; company-administration and external-portal boundaries. The native brief, published-history and workflow validation remains authoritative.' };
const previewPath = '/api/social-media/content/preview';
const create = z.strictObject({ draftId: z.uuid(), data: socialPlannerCreateData, reason });
const update = z.strictObject({ id, changes: socialPlannerBriefChanges, reason });
const archive = z.strictObject({ id, reason });
export const socialPlannerWriteCapabilities: Capability[] = [
  { ...common, name: 'social_planner.preview', risk: 'read', input: socialPlannerPreviewInput, output: source,
    moduleActionsAnyOf: [['social-media-content','create'],['social-media-content','update'],['social-media-content','delete']],
    backend: 'POST ' + previewPath,
    description: 'Validate a proposed idea creation, brief edit or archive in a PostgreSQL read-only transaction. Checks the exact selected action permission dynamically. Shows native before/proposed data and revision without saving content, audit, task or receipt rows, invoking providers or creating files. Brief edits do not replace stored thumbnails or workflow/credit fields.',
    request: raw => ({ capability: 'social_planner.preview', method: 'POST', path: previewPath, body: socialPlannerPreviewInput.parse(raw), write: false }) },
  ...(['create','update_brief','archive'] as const).map((mode): Capability => {
    const input = mode === 'create' ? create : mode === 'update_brief' ? update : archive;
    const name = 'social_planner.' + mode;
    return { ...common, name, risk: mode === 'archive' ? 'destructive' : 'high-impact', input, output: z.json(), recovery: 'transactional-database-receipt-v1',
      moduleAction: ['social-media-content',mode === 'create' ? 'create' : mode === 'archive' ? 'delete' : 'update'],
      backend: mode === 'create' ? 'POST /api/social-media/content' : (mode === 'archive' ? 'DELETE' : 'PUT') + ' /api/social-media/content/:id',
      description: mode === 'create' ? 'Create one reviewed native planner idea with a stable UUID draft identity and authenticated creator. Original default platforms and idea-stage rules apply; does not plan, publish, complete a task or call a provider. Native content, retained creation identity, before/after/reason audit and encrypted recovery receipt commit together. Recover uncertain results without creating another idea.'
        : mode === 'update_brief' ? 'Edit only the reviewed title, idea, captions or hashtags of an exact existing unpublished planner record. Keeps stages, schedules, credits, files and links under their separate workflows. Native published-task history cannot be edited. Locked revision, audit and encrypted outcome receipt commit atomically; changed content needs a fresh review.'
        : 'Archive the exact reviewed planner record without deleting public posts, Drive media, retained task references or audits. Derived progress can change because archived content is excluded. Soft archive, before/after/reason audit and recovery receipt commit atomically. No automatic public deletion, credit reversal or provider action occurs.',
      intent: (_raw, preview) => ({ mode, recordDigest: (preview.guard as { recordDigest: string | null }).recordDigest, proposed: preview.change }),
      preview: async (token, raw) => {
        const p = mode === 'create' ? { mode: 'create' as const, ...create.parse(raw) }
          : mode === 'update_brief' ? { mode: 'update_brief' as const, ...update.parse(raw) } : { mode: 'archive' as const, ...archive.parse(raw) };
        const selection = p.mode === 'create' ? { mode: p.mode, data: p.data } : p.mode === 'update_brief' ? { mode: p.mode, id: p.id, changes: p.changes } : { mode: p.mode, id: p.id };
        const response = await callMcpApi(token, { capability: name, method: 'POST', path: previewPath, body: selection, write: false });
        if (response.status >= 400) throw new HttpError(response.status, 'The native planner refused this proposed content action.');
        const parsed = source.safeParse(response.data);
        if (!parsed.success) throw new HttpError(502, 'The native content preview response changed.');
        const quoted = parsed.data;
        if ((mode === 'create') !== (quoted.recordDigest === null)) throw new HttpError(502, 'The content revision does not match the proposed operation.');
        const body = p.mode === 'create' ? { ...p.data, mcpDraftId: p.draftId.toLowerCase(), mcpReason: p.reason }
          : { ...(p.mode === 'update_brief' ? p.changes : {}), expectedRecordDigest: quoted.recordDigest, mcpReason: p.reason };
        return { summary: mode === 'create' ? 'Create a Social Media idea' : mode === 'archive' ? 'Archive this Social Media content' : 'Update this Social Media brief',
          before: quoted.before, change: quoted.proposed, guard: { recordDigest: quoted.recordDigest, proposed: quoted.proposed },
          effects: [...quoted.effects, 'Content, actor/time before/after/reason audit and encrypted recovery receipt commit together. Recover a lost response rather than repeating the operation.'],
          request: { capability: name, method: mode === 'create' ? 'POST' : mode === 'archive' ? 'DELETE' : 'PUT',
            path: '/api/social-media/content' + ('id' in p ? '/' + p.id : ''), body, write: true } };
      },
    };
  }),
];
