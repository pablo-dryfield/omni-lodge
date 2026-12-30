import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { createReviewedShiftRequestSchema, managerShiftRequestReviewSchema } from '../../utils/reviewedShiftRequests.js';
import { positiveId, managerRoles, type Capability } from './contracts.js';
import { callMcpApi } from './gateway.js';

const participant = { module: 'Schedules', pageAnyOf: ['scheduling'],
  moduleAction: ['scheduling-swaps', 'view'] as [string, string],
  permission: 'Existing scheduling swap module and authenticated participant identity; never a supplied actor identifier' };
const existingInput = { requestId: positiveId, note: z.string().trim().max(2000).optional() };
const respondInput = z.strictObject({ ...existingInput, accept: z.boolean() });
const cancelInput = z.strictObject(existingInput);
const decideInput = z.strictObject({ requestId: positiveId, ...managerShiftRequestReviewSchema.shape });
const reviewOutput = z.looseObject({ expectedSnapshot: z.string().regex(/^[a-f0-9]{64}$/),
  before: z.json(), change: z.json(), effects: z.array(z.string()) });

const requestCapability = <T extends z.ZodType>(options: {
  name: string; description: string; input: T; action: 'create' | 'respond' | 'cancel' | 'decide';
}): Capability => ({
  ...participant, name: options.name, description: options.description, version: 1, risk: 'high-impact',
  ...(options.action === 'decide' ? { roles: managerRoles } : {}),
  moduleActions: [['scheduling-swaps', options.action === 'create' ? 'create' : 'update']],
  backend: options.action === 'create' ? 'POST /api/schedules/shift-change-requests'
    : `POST /api/schedules/shift-change-requests/:id/${options.action === 'respond' ? 'partner-response' : options.action === 'decide' ? 'manager-decision' : 'cancel'}`,
  input: options.input, output: z.json(),
  preview: async (accessToken, raw) => {
    const input = options.input.parse(raw) as Record<string, unknown>;
    const requestId = input.requestId as number;
    const { requestId: _requestId, ...body } = input;
    const reviewPath = options.action === 'decide' ? `/api/schedules/shift-change-requests/${requestId}/manager-review`
      : '/api/schedules/shift-change-requests/review';
    const reviewBody = options.action === 'create' ? { action: 'create', change: input }
      : options.action === 'decide' ? body : { action: options.action, ...input };
    const response = await callMcpApi(accessToken, { capability: options.name, method: 'POST', path: reviewPath, body: reviewBody, write: false });
    if (response.status >= 400) throw new HttpError(response.status, 'The application could not review this shift request.');
    const reviewed = reviewOutput.parse(response.data);
    const path = options.action === 'create' ? '/api/schedules/shift-change-requests'
      : `/api/schedules/shift-change-requests/${requestId}/${options.action === 'respond' ? 'partner-response' : options.action === 'decide' ? 'manager-decision' : 'cancel'}`;
    return { summary: options.action === 'create' ? `Create ${input.type} shift request`
      : `${options.action === 'respond' ? (input.accept ? 'Accept' : 'Decline') : options.action === 'decide' ? (input.approve ? 'Approve' : 'Deny') : 'Cancel'} shift request #${requestId}`,
      before: reviewed.before, change: reviewed.change, effects: reviewed.effects, guard: { snapshot: reviewed.expectedSnapshot },
      request: { capability: options.name, method: 'POST', path,
        body: { ...body, expectedSnapshot: reviewed.expectedSnapshot }, write: true } };
  },
});

export const schedulingRequestCapabilities: Capability[] = [
  requestCapability({ name: 'schedules.create_change_request', action: 'create', input: createReviewedShiftRequestSchema,
    description: 'Request an own shift swap or drop, or offer to take over another assignment. Review exact staff, dates, times, roles and bundle policies. Does not fabricate participant consent, approve the request or transfer roster owners.' }),
  requestCapability({ name: 'schedules.respond_change_request', action: 'respond', input: respondInput,
    description: 'Accept or decline an existing swap/takeover request as its affected participant. Acceptance still requires a different manager decision; it does not transfer a shift.' }),
  requestCapability({ name: 'schedules.cancel_change_request', action: 'cancel', input: cancelInput,
    description: 'Cancel a pending shift request only when the connected user is a participant. Does not remove a roster assignment.' }),
  requestCapability({ name: 'schedules.decide_change_request', action: 'decide', input: decideInput,
    description: 'Approve or deny a participant-ready shift change as a different authorized manager. Approval applies exact assignment ownership, original-date task ownership and saved role-bundle salary policies through the existing workflow. Notifications remain separate delivery outcomes.' }),
];
