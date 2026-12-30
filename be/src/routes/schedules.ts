import { Router } from 'express';
import HttpError from '../errors/HttpError.js';
import { previewParticipantShiftRequest, previewManagerShiftRequest } from '../services/shiftRequestService.js';
import { participantShiftRequestReviewSchema, managerShiftRequestReviewSchema, shiftRequestSnapshotSchema } from '../utils/reviewedShiftRequests.js';
import { getVerifiedMcpWriteContext } from '../services/mcp/delegation.js';
import authMiddleware from '../middleware/authMiddleware.js';
import { requireRoles } from '../middleware/authorizationMiddleware.js';
import { MANAGER_ROLES } from './schedulingRoles.js';
import {
  generateWeek,
  listScheduleWeeks,
  getWeekSummary,
  lockWeek,
  publishWeek,
  reopenWeek,
  listShiftTemplates,
  listShiftTypes,
  createShiftType,
  updateShiftType,
  deleteShiftType,
  updateShiftTypeProducts,
  upsertShiftTemplate,
  deleteShiftTemplate,
  listShiftInstances,
  createShiftInstance,
  updateShiftInstance,
  deleteShiftInstance,
  upsertAvailability,
  getAvailabilityForUser,
  getAvailabilityForWeek,
  createShiftAssignmentsBulk,
  deleteShiftAssignment,
  createSwapRequest,
  createShiftChangeRequest,
  swapPartnerResponse,
  respondToShiftChangeRequest,
  cancelSwapRequest,
  cancelShiftChangeRequest,
  swapManagerDecision,
  decideShiftChangeRequest,
  listSwapsByStatus,
  listSwapsForUser,
  listShiftChangeRequests,
  listShiftChangeRequestsForUser,
  listExports,
  listHistoricalAssignments,
  parseWeekParam,
  autoAssignWeek,
  generateShiftInstancesFromTemplates,
  clearShiftInstances,
  listScheduledStaffForProduct,
} from '../services/scheduleService.js';
import ScheduleWeek from '../models/ScheduleWeek.js';
import type { SwapRequestStatus } from '../models/SwapRequest.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { parseStrictBoolean } from '../services/shiftRequestRulesService.js';
import { previewShiftAssignments } from '../services/shiftAssignmentReviewService.js';

const router = Router();


function getActorId(req: AuthenticatedRequest): number | null {
  return req.authContext?.id ?? null;
}

router.post('/weeks/generate', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const weekParam = typeof req.query.week === 'string' ? req.query.week : null;
    const autoSpawnParam = typeof req.query.autoSpawn === 'string' ? req.query.autoSpawn.toLowerCase() : null;
    const autoSpawn = autoSpawnParam == null ? true : !['false', '0', 'no'].includes(autoSpawnParam);
    const result = await generateWeek({ week: weekParam, actorId: getActorId(req), autoSpawn });
    res.json(result);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/weeks', authMiddleware, async (req, res) => {
  try {
    const limitParam = typeof req.query.limit === 'string' ? Number(req.query.limit) : null;
    const limit = Number.isFinite(limitParam) && limitParam != null ? limitParam : undefined;
    const weeks = await listScheduleWeeks({ limit });
    res.json(weeks);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/weeks/lookup', authMiddleware, async (req, res) => {
  try {
    const weekParam = typeof req.query.week === 'string' ? req.query.week : null;
    const identifier = parseWeekParam(weekParam);
    const week = await ScheduleWeek.findOne({
      where: { year: identifier.year, isoWeek: identifier.isoWeek },
    });

    if (!week) {
      res.status(404).json({ error: 'Schedule week not found' });
      return;
    }

    res.json({ week, created: false });
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/weeks/:id', authMiddleware, async (req, res) => {
  try {
    const summary = await getWeekSummary(Number(req.params.id));
    res.json(summary);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/weeks/:id/lock', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const summary = await lockWeek(Number(req.params.id), getActorId(req));
    res.json(summary);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/weeks/:id/publish', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const result = await publishWeek(Number(req.params.id), getActorId(req));
    res.json(result);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/weeks/:id/reopen', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const summary = await reopenWeek(Number(req.params.id), getActorId(req));
    res.json(summary);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/weeks/:id/auto-assign', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const result = await autoAssignWeek(Number(req.params.id), getActorId(req));
    res.json(result);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/weeks/:id/generate-instances', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const weekId = Number(req.params.id);
    if (!Number.isFinite(weekId) || weekId <= 0) {
      res.status(400).json({ error: 'Valid week id is required.' });
      return;
    }
    const templateIds = Array.isArray(req.body?.templateIds)
      ? (req.body.templateIds as Array<number | string>)
          .map((value) => {
            if (typeof value === 'number') {
              return value;
            }
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : null;
          })
          .filter((value): value is number => value != null)
      : undefined;
    const summary = await generateShiftInstancesFromTemplates({
      weekId,
      templateIds,
      actorId: getActorId(req),
    });
    res.json(summary);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/weeks/:id/clear-instances', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const weekId = Number(req.params.id);
    if (!Number.isFinite(weekId) || weekId <= 0) {
      res.status(400).json({ error: 'Valid week id is required.' });
      return;
    }
    const summary = await clearShiftInstances({ weekId, actorId: getActorId(req) });
    res.json(summary);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/shift-types', authMiddleware, requireRoles(MANAGER_ROLES), async (_req, res) => {
  try {
    const types = await listShiftTypes();
    res.json(types);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-types', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const payload = await createShiftType(
      {
        key: typeof req.body?.key === 'string' ? req.body.key : undefined,
        name: typeof req.body?.name === 'string' ? req.body.name : '',
        description: typeof req.body?.description === 'string' ? req.body.description : null,
        productIds: Array.isArray(req.body?.productIds)
          ? (req.body.productIds as Array<number | string>)
              .map((value) => Number(value))
              .filter((value) => Number.isFinite(value) && value > 0)
          : [],
      },
      getActorId(req),
    );
    res.status(201).json(payload);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.patch('/shift-types/:id', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const shiftTypeId = Number(req.params.id);
    if (!Number.isFinite(shiftTypeId) || shiftTypeId <= 0) {
      res.status(400).json({ error: 'Valid shift type id is required.' });
      return;
    }

    const payload = await updateShiftType(
      shiftTypeId,
      {
        key: typeof req.body?.key === 'string' ? req.body.key : undefined,
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
      },
      getActorId(req),
    );
    res.json(payload);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.delete('/shift-types/:id', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const shiftTypeId = Number(req.params.id);
    if (!Number.isFinite(shiftTypeId) || shiftTypeId <= 0) {
      res.status(400).json({ error: 'Valid shift type id is required.' });
      return;
    }
    await deleteShiftType(shiftTypeId, getActorId(req));
    res.status(204).send();
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.patch('/shift-types/:id/products', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const shiftTypeId = Number(req.params.id);
    if (!Number.isFinite(shiftTypeId) || shiftTypeId <= 0) {
      res.status(400).json({ error: 'Valid shift type id is required.' });
      return;
    }
    const productIds = Array.isArray(req.body?.productIds) ? (req.body.productIds as Array<number | string>) : [];
    const normalized = productIds.map((value) => Number(value)).filter((value) => Number.isFinite(value) && value > 0);
    const payload = await updateShiftTypeProducts(shiftTypeId, normalized, getActorId(req));
    res.json(payload);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/shift-templates', authMiddleware, requireRoles(MANAGER_ROLES), async (_req, res) => {
  try {
    const templates = await listShiftTemplates();
    res.json(templates);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-templates', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const template = await upsertShiftTemplate(req.body, getActorId(req));
    res.json(template);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.patch('/shift-templates/:id', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const template = await upsertShiftTemplate({ ...req.body, id: Number(req.params.id) }, getActorId(req));
    res.json(template);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.delete('/shift-templates/:id', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    await deleteShiftTemplate(Number(req.params.id), getActorId(req));
    res.status(204).send();
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/shift-instances', authMiddleware, async (req, res) => {
  try {
    const weekId = Number(req.query.weekId);
    const shifts = await listShiftInstances(weekId);
    res.json(shifts);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/shift-assignments/by-date-product', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date : null;
    const productId = Number(req.query.productId);
    if (!date || !productId || !Number.isFinite(productId)) {
      res.status(400).json({ error: 'date and productId are required.' });
      return;
    }
    const payload = await listScheduledStaffForProduct(date, productId);
    res.json(payload);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-instances', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const instance = await createShiftInstance(req.body, getActorId(req));
    res.json(instance);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.patch('/shift-instances/:id', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const instance = await updateShiftInstance(Number(req.params.id), req.body, getActorId(req));
    res.json(instance);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.delete('/shift-instances/:id', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    await deleteShiftInstance(Number(req.params.id), getActorId(req));
    res.status(204).send();
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/availability', authMiddleware, async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.authContext?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const { scheduleWeekId, entries } = req.body;
    const saved = await upsertAvailability(userId, scheduleWeekId, entries ?? []);
    res.json(saved);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/availability', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const weekId = Number(req.query.weekId);
    if (!Number.isFinite(weekId) || weekId <= 0) {
      res.status(400).json({ error: 'Valid weekId query parameter is required.' });
      return;
    }
    const entries = await getAvailabilityForWeek(weekId);
    res.json(entries);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/availability/me', authMiddleware, async (req, res) => {
  try {
    const userId = req.authContext?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const weekId = Number(req.query.weekId);
    const entries = await getAvailabilityForUser(userId, weekId);
    res.json(entries);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-assignments/review', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    res.json(await previewShiftAssignments(req.body?.assignments));
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-assignments/bulk', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    if (req.body.expectedSnapshot !== undefined && typeof req.body.expectedSnapshot !== 'string') {
      res.status(400).json({error:'A valid reviewed assignment snapshot is required.'});
      return;
    }
    const mcpContext = getVerifiedMcpWriteContext(req, 'schedules.assign_staff');
    const assignments = mcpContext
      ? await createShiftAssignmentsBulk(req.body.assignments ?? [], getActorId(req), req.body.expectedSnapshot, mcpContext)
      : req.body.expectedSnapshot === undefined
      ? await createShiftAssignmentsBulk(req.body.assignments ?? [], getActorId(req))
      : await createShiftAssignmentsBulk(req.body.assignments ?? [], getActorId(req), req.body.expectedSnapshot);
    res.json(assignments);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.delete('/shift-assignments/:id', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    await deleteShiftAssignment(Number(req.params.id), getActorId(req));
    res.status(204).send();
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/swaps', authMiddleware, async (req, res) => {
  try {
    const requesterId = req.authContext?.id;
    if (!requesterId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const swap = await createSwapRequest({
      fromAssignmentId: req.body.fromAssignmentId,
      toAssignmentId: req.body.toAssignmentId,
      partnerId: req.body.partnerId,
      requesterId,
    });
    res.json(swap);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

const expectedShiftRequestSnapshot = (raw: unknown): string | undefined => {
  if (raw === undefined) return undefined;
  const parsed = shiftRequestSnapshotSchema.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, 'expectedSnapshot must be a SHA-256 review digest');
  return parsed.data;
};

router.post('/shift-change-requests/review', authMiddleware, async (req, res) => {
  try {
    const parsed = participantShiftRequestReviewSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid shift-request review input');
    res.json(await previewParticipantShiftRequest(parsed.data, getActorId(req) ?? 0));
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-change-requests/:id/manager-review', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const parsed = managerShiftRequestReviewSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid manager review input');
    res.json(await previewManagerShiftRequest(Number(req.params.id), getActorId(req) ?? 0, parsed.data.approve, parsed.data.reason));
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-change-requests', authMiddleware, async (req, res) => {
  try {
    const requesterId = req.authContext?.id;
    if (!requesterId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const payload = {
      requesterId,
      requestType: req.body?.type ?? req.body?.requestType,
      assignmentId: req.body?.assignmentId,
      fromAssignmentId: req.body?.fromAssignmentId,
      toAssignmentId: req.body?.toAssignmentId,
      roles: req.body?.roles,
      requestNote: req.body?.requestNote ?? req.body?.note,
    };
    const expectedSnapshot = expectedShiftRequestSnapshot(req.body?.expectedSnapshot);
    const shiftRequest = expectedSnapshot === undefined
      ? await createShiftChangeRequest(payload)
      : await createShiftChangeRequest(payload, expectedSnapshot);
    res.status(201).json(shiftRequest);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-change-requests/:id/partner-response', authMiddleware, async (req, res) => {
  try {
    const partnerId = req.authContext?.id;
    if (!partnerId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const accept = parseStrictBoolean(req.body?.accept);
    if (accept == null) {
      res.status(400).json({ error: 'accept must be a boolean' });
      return;
    }
    const expectedSnapshot = expectedShiftRequestSnapshot(req.body?.expectedSnapshot);
    const shiftRequest = expectedSnapshot === undefined
      ? await respondToShiftChangeRequest(Number(req.params.id), partnerId, accept, req.body?.note)
      : await respondToShiftChangeRequest(Number(req.params.id), partnerId, accept, req.body?.note, expectedSnapshot);
    res.json(shiftRequest);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/shift-change-requests/:id/cancel', authMiddleware, async (req, res) => {
  try {
    const actorId = req.authContext?.id;
    if (!actorId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const expectedSnapshot = expectedShiftRequestSnapshot(req.body?.expectedSnapshot);
    const shiftRequest = expectedSnapshot === undefined
      ? await cancelShiftChangeRequest(Number(req.params.id), actorId, req.body?.note)
      : await cancelShiftChangeRequest(Number(req.params.id), actorId, req.body?.note, expectedSnapshot);
    res.json(shiftRequest);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post(
  '/shift-change-requests/:id/manager-decision',
  authMiddleware,
  requireRoles(MANAGER_ROLES),
  async (req, res) => {
    try {
      const approve = parseStrictBoolean(req.body?.approve);
      if (approve == null) {
        res.status(400).json({ error: 'approve must be a boolean' });
        return;
      }
      const expectedSnapshot = expectedShiftRequestSnapshot(req.body?.expectedSnapshot);
      const shiftRequest = expectedSnapshot === undefined
        ? await decideShiftChangeRequest(Number(req.params.id), getActorId(req) ?? 0, approve, req.body?.reason ?? req.body?.note)
        : await decideShiftChangeRequest(Number(req.params.id), getActorId(req) ?? 0, approve, req.body?.reason ?? req.body?.note, expectedSnapshot);
      res.json(shiftRequest);
    } catch (error) {
      res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
    }
  },
);

router.get('/shift-change-requests', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : 'pending_manager';
    const requestType = typeof req.query.type === 'string' ? req.query.type : null;
    const shiftRequests = await listShiftChangeRequests({ status, requestType });
    res.json(shiftRequests);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/shift-change-requests/mine', authMiddleware, async (req, res) => {
  try {
    const userId = req.authContext?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const shiftRequests = await listShiftChangeRequestsForUser(userId);
    res.json(shiftRequests);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/swaps/:id/partner-response', authMiddleware, async (req, res) => {
  try {
    const partnerId = req.authContext?.id;
    if (!partnerId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const accept = parseStrictBoolean(req.body?.accept);
    if (accept == null) {
      res.status(400).json({ error: 'accept must be a boolean' });
      return;
    }
    const swap = await swapPartnerResponse(Number(req.params.id), partnerId, accept, req.body?.note);
    res.json(swap);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/swaps/:id/cancel', authMiddleware, async (req, res) => {
  try {
    const actorId = req.authContext?.id;
    if (!actorId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const swap = await cancelSwapRequest(Number(req.params.id), actorId, req.body?.note);
    res.json(swap);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.post('/swaps/:id/manager-decision', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const approve = parseStrictBoolean(req.body?.approve);
    if (approve == null) {
      res.status(400).json({ error: 'approve must be a boolean' });
      return;
    }
    const swap = await swapManagerDecision(
      Number(req.params.id),
      getActorId(req) ?? 0,
      approve,
      req.body.reason,
    );
    res.json(swap);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/swaps', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : 'pending_manager';
    const swaps = await listSwapsByStatus(status as SwapRequestStatus);
    res.json(swaps);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/swaps/mine', authMiddleware, async (req, res) => {
  try {
    const userId = req.authContext?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const swaps = await listSwapsForUser(userId);
    res.json(swaps);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/exports', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const weekId = Number(req.query.weekId);
    const exports = await listExports(weekId);
    res.json(exports);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

router.get('/reports/schedules', authMiddleware, requireRoles(MANAGER_ROLES), async (req, res) => {
  try {
    const from = typeof req.query.from === 'string' ? req.query.from : null;
    const to = typeof req.query.to === 'string' ? req.query.to : null;
    if (!from || !to) {
      res.status(400).json({ error: 'from and to parameters are required (YYYY-WW)' });
      return;
    }

    const userId = req.query.userId ? Number(req.query.userId) : undefined;
    const assignments = await listHistoricalAssignments({
      from: { year: Number(from.split('-W')[0]), isoWeek: Number(from.split('-W')[1]) },
      to: { year: Number(to.split('-W')[0]), isoWeek: Number(to.split('-W')[1]) },
      userId,
    });
    res.json(assignments);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 500).json({ error: (error as Error).message });
  }
});

export default router;
