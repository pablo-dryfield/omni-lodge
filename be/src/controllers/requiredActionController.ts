import { Request, Response } from 'express';
import { Op } from 'sequelize';
import User from '../models/User.js';
import ShiftRole from '../models/ShiftRole.js';
import StaffProfile from '../models/StaffProfile.js';
import RequiredAction from '../models/RequiredAction.js';
import RequiredActionCompletion from '../models/RequiredActionCompletion.js';
import CerebroAcknowledgement from '../models/CerebroAcknowledgement.js';
import CerebroEntry from '../models/CerebroEntry.js';
import CerebroQuiz from '../models/CerebroQuiz.js';
import CerebroQuizAttempt from '../models/CerebroQuizAttempt.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import {
  decideShiftChangeRequest,
  listShiftChangeRequests,
  listShiftChangeRequestsForUser,
  respondToShiftChangeRequest,
} from '../services/scheduleService.js';
import { parseStrictBoolean } from '../services/shiftRequestRulesService.js';
import { isSchedulingManagerRole } from '../routes/schedulingRoles.js';
import {
  deleteProfilePhoto,
  storeProfilePhoto,
  type StoreProfilePhotoResult,
} from '../services/profilePhotoStorageService.js';
import {
  customerEmailActionTargetsUser,
  shouldCloseCustomerEmailActionForAll,
} from '../services/bookings/customerEmailActionRules.js';
import {
  confirmStaffPayoutReceipt,
  getStaffPayoutReceiptActionPayload,
} from '../services/staffPayoutReceiptService.js';
import { StaffPayoutReceiptSafeError } from '../errors/StaffPayoutReceiptError.js';
import logger from '../utils/logger.js';
import { ensureDefaultVolunteerStay } from '../services/volunteerStayService.js';

type UserFieldKey =
  | 'phone'
  | 'countryOfCitizenship'
  | 'dateOfBirth'
  | 'preferredPronouns'
  | 'emergencyContactName'
  | 'emergencyContactRelationship'
  | 'emergencyContactPhone'
  | 'emergencyContactEmail'
  | 'arrivalDate'
  | 'departureDate'
  | 'dietaryRestrictions'
  | 'allergies'
  | 'medicalNotes'
  | 'whatsappHandle'
  | 'facebookProfileUrl'
  | 'instagramProfileUrl'
  | 'profilePhoto';

const USER_FIELD_SPECS: Record<UserFieldKey, { label: string; inputType: 'text' | 'date' | 'email' | 'tel' | 'textarea' | 'image' }> = {
  phone: { label: 'Phone number', inputType: 'tel' },
  countryOfCitizenship: { label: 'Country', inputType: 'text' },
  dateOfBirth: { label: 'Date of birth', inputType: 'date' },
  preferredPronouns: { label: 'Preferred pronouns', inputType: 'text' },
  emergencyContactName: { label: 'Emergency contact name', inputType: 'text' },
  emergencyContactRelationship: { label: 'Emergency contact relationship', inputType: 'text' },
  emergencyContactPhone: { label: 'Emergency contact phone', inputType: 'tel' },
  emergencyContactEmail: { label: 'Emergency contact email', inputType: 'email' },
  arrivalDate: { label: 'Arrival date', inputType: 'date' },
  departureDate: { label: 'Departure date', inputType: 'date' },
  dietaryRestrictions: { label: 'Dietary restrictions', inputType: 'textarea' },
  allergies: { label: 'Allergies', inputType: 'textarea' },
  medicalNotes: { label: 'Medical notes', inputType: 'textarea' },
  whatsappHandle: { label: 'WhatsApp number', inputType: 'tel' },
  facebookProfileUrl: { label: 'Facebook user', inputType: 'text' },
  instagramProfileUrl: { label: 'Instagram user', inputType: 'text' },
  profilePhoto: { label: 'Profile photo', inputType: 'image' },
};

const isUserFieldKey = (value: unknown): value is UserFieldKey =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(USER_FIELD_SPECS, value);

const normalizeNumberArray = (value: unknown): number[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const numbers = value
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);
  return numbers.length > 0 ? Array.from(new Set(numbers)) : null;
};

const normalizeStringArray = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const strings = value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  return strings.length > 0 ? Array.from(new Set(strings)) : null;
};

const normalizeSignaturePayload = (value: unknown): Record<string, unknown> | null => {
  const payload = normalizeRequiredActionPayload(value);
  const dataUrl = typeof payload.dataUrl === 'string' ? payload.dataUrl.trim() : '';
  if (!dataUrl.startsWith('data:image/')) {
    return null;
  }
  return {
    dataUrl,
    signedAt: typeof payload.signedAt === 'string' ? payload.signedAt : new Date().toISOString(),
    userAgent: typeof payload.userAgent === 'string' ? payload.userAgent : null,
  };
};

const getRequiredSignature = (action: RequiredAction, signature: unknown): Record<string, unknown> | null => {
  const normalized = normalizeSignaturePayload(signature);
  if (action.requiresSignature && !normalized) {
    throw new Error('Signature is required to complete this request.');
  }
  return normalized;
};

const saveRequiredActionCompletion = async ({
  requiredActionId,
  userId,
  responseJson,
}: {
  requiredActionId: number;
  userId: number;
  responseJson: Record<string, unknown>;
}): Promise<void> => {
  const now = new Date();
  const existing = await RequiredActionCompletion.findOne({
    where: { requiredActionId, userId },
  });

  if (existing) {
    await existing.update({
      status: 'completed',
      completedAt: now,
      responseJson,
    });
    return;
  }

  await RequiredActionCompletion.create({
    requiredActionId,
    userId,
    status: 'completed',
    completedAt: now,
    responseJson,
  });
};

const getActorId = (req: AuthenticatedRequest): number => {
  const actorId = req.authContext?.id;
  if (!actorId) {
    throw new Error('Missing authenticated user');
  }
  return actorId;
};

const normalizeRequiredActionPayload = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
};

const normalizePositiveInteger = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const hasValue = (value: unknown): boolean => {
  if (value == null) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  return true;
};

const userHasProfilePhoto = (user: User): boolean => hasValue(user.profilePhotoPath) || hasValue(user.profilePhotoUrl);

const getProfileFieldKeys = (action: RequiredAction): UserFieldKey[] => {
  const payload = normalizeRequiredActionPayload(action.payload);
  const fields = Array.isArray(payload.fields) ? payload.fields : [];
  return fields.filter(isUserFieldKey);
};

type RequiredActionAudience = {
  id: number;
  userTypeId: number | null;
  staffProfile?: { staffType?: string | null } | null;
};

const actionTargetsUser = (action: RequiredAction, user: RequiredActionAudience, shiftRoleIds: number[]): boolean => {
  const targetUserIds = normalizeNumberArray(action.targetUserIds);
  const targetUserTypeIds = normalizeNumberArray(action.targetUserTypeIds);
  const targetShiftRoleIds = normalizeNumberArray(action.targetShiftRoleIds);
  const targetStaffProfileTypes = normalizeStringArray(action.targetStaffProfileTypes);
  const staffProfile = user.staffProfile ?? null;

  if (targetUserIds?.length && !targetUserIds.includes(user.id)) {
    return false;
  }
  if (targetUserTypeIds?.length && (!user.userTypeId || !targetUserTypeIds.includes(user.userTypeId))) {
    return false;
  }
  if (targetShiftRoleIds?.length && !targetShiftRoleIds.some((id) => shiftRoleIds.includes(id))) {
    return false;
  }
  if (targetStaffProfileTypes?.length && (!staffProfile?.staffType || !targetStaffProfileTypes.includes(staffProfile.staffType))) {
    return false;
  }
  return true;
};

// These two personal routes are the only required-action writes allowed past
// the product boundary. Never use submitted user IDs/roles as authorization.
const scopedProfileActionTargetsActor = (action: RequiredAction, req: AuthenticatedRequest): boolean => {
  if (req.productTypeScope == null) return true; // Preserve company-wide flows.
  const actor = req.authContext;
  const now = Date.now();
  return Boolean(actor && action.type === 'profile_fields' && action.status
    && (!action.startsAt || action.startsAt.getTime() <= now)
    && (!action.expiresAt || action.expiresAt.getTime() > now)
    && actionTargetsUser(action, {
      id: actor.id,
      userTypeId: actor.userTypeId,
      staffProfile: { staffType: actor.staffType },
    }, actor.shiftRoleIds ?? []));
};

const matchesAudience = (targetUserTypeIds: unknown, userTypeId: number | null | undefined): boolean => {
  const targets = normalizeNumberArray(targetUserTypeIds);
  return !targets?.length || (Boolean(userTypeId) && targets.includes(Number(userTypeId)));
};

const getPolicyAcceptedVersion = (entry: CerebroEntry): string =>
  entry.policyVersion ?? entry.updatedAt?.toISOString() ?? entry.createdAt.toISOString();

const serializeStoredAction = async (action: RequiredAction, user: User) => {
  const payload = normalizeRequiredActionPayload(action.payload);
  if (action.type === 'cleaning_review') {
    const submission = normalizeRequiredActionPayload(payload.cleaningSubmission);
    const submissionId = normalizePositiveInteger(submission.submissionId);
    if (!submissionId) return null;
    const { getCleaningReviewActionPayload } = await import('../services/cleaningSubmissionService.js');
    const cleaningSubmission = await getCleaningReviewActionPayload(action.id, submissionId, user.id);
    if (!cleaningSubmission) return null;
    return {
      id: `required:${action.id}`, source: 'required_action', recordId: action.id,
      type: action.type, title: action.title, body: action.body, blocking: false,
      requiresSignature: false, dueAt: action.dueAt, payload: { cleaningSubmission },
    };
  }
  if (action.type === 'staff_payout_receipt') {
    const receiptId = normalizePositiveInteger(payload.receiptId);
    if (!receiptId) {
      return null;
    }
    const staffPayoutReceipt = await getStaffPayoutReceiptActionPayload({
      receiptId,
      actionId: action.id,
      staffUserId: user.id,
    });
    if (!staffPayoutReceipt) {
      return null;
    }
    return {
      id: `required:${action.id}`,
      source: 'required_action',
      recordId: action.id,
      type: action.type,
      title: action.title,
      body: action.body,
      blocking: true,
      requiresSignature: true,
      dueAt: action.dueAt,
      payload: { staffPayoutReceipt },
    };
  }
  if (action.type === 'profile_fields') {
    const fieldKeys = getProfileFieldKeys(action);
    const missingFields = fieldKeys.filter((field) => {
      if (field === 'profilePhoto') {
        return !userHasProfilePhoto(user);
      }
      return !hasValue((user as unknown as Record<string, unknown>)[field]);
    });
    if (missingFields.length === 0) {
      return null;
    }
    return {
      id: `required:${action.id}`,
      source: 'required_action',
      recordId: action.id,
      type: action.type,
      title: action.title,
      body: action.body,
      blocking: action.requiresCompletion,
      requiresSignature: action.requiresSignature,
      dueAt: action.dueAt,
      payload: {
        ...payload,
        fields: missingFields.map((field) => ({
          key: field,
          label: USER_FIELD_SPECS[field].label,
          inputType: USER_FIELD_SPECS[field].inputType,
          currentValue: (user as unknown as Record<string, unknown>)[field] ?? '',
        })),
      },
    };
  }

  if (action.type === 'policy_consent') {
    const entryId = normalizePositiveInteger(payload.cerebroEntryId);
    if (!entryId) {
      return null;
    }
    const entry = await CerebroEntry.findByPk(entryId);
    if (!entry || !entry.status || !entry.requiresAcknowledgement || !matchesAudience(entry.targetUserTypeIds, user.userTypeId)) {
      return null;
    }
    const requiredVersion = getPolicyAcceptedVersion(entry);
    const acknowledgement = await CerebroAcknowledgement.findOne({
      where: {
        entryId: entry.id,
        userId: user.id,
        versionAccepted: requiredVersion,
      },
    });
    if (acknowledgement) {
      return null;
    }

    return {
      id: `required:${action.id}`,
      source: 'required_action',
      recordId: action.id,
      type: action.type,
      title: action.title || entry.title,
      body: action.body ?? entry.summary,
      blocking: action.requiresCompletion,
      requiresSignature: action.requiresSignature,
      dueAt: action.dueAt,
      payload: {
        ...payload,
        cerebroEntry: {
          id: entry.id,
          title: entry.title,
          summary: entry.summary,
          body: entry.body,
          policyVersion: entry.policyVersion,
          requiredVersion,
          estimatedReadMinutes: entry.estimatedReadMinutes,
        },
      },
    };
  }

  if (action.type === 'quiz') {
    const quizId = normalizePositiveInteger(payload.cerebroQuizId);
    if (!quizId) {
      return null;
    }
    const quiz = await CerebroQuiz.findByPk(quizId);
    if (!quiz || !quiz.status || !matchesAudience(quiz.targetUserTypeIds, user.userTypeId)) {
      return null;
    }
    const passedAttempt = await CerebroQuizAttempt.findOne({
      where: {
        quizId: quiz.id,
        userId: user.id,
        passed: true,
      },
      order: [['submittedAt', 'DESC']],
    });
    if (passedAttempt) {
      return null;
    }

    return {
      id: `required:${action.id}`,
      source: 'required_action',
      recordId: action.id,
      type: action.type,
      title: action.title || quiz.title,
      body: action.body ?? quiz.description,
      blocking: action.requiresCompletion,
      requiresSignature: action.requiresSignature,
      dueAt: action.dueAt,
      payload: {
        ...payload,
        cerebroQuiz: {
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          passingScore: quiz.passingScore,
          questions: Array.isArray(quiz.questions)
            ? quiz.questions.map((question) => ({
                id: question.id,
                prompt: question.prompt,
                options: question.options,
              }))
            : [],
        },
      },
    };
  }

  return {
    id: `required:${action.id}`,
    source: 'required_action',
    recordId: action.id,
    type: action.type,
    title: action.title,
    body: action.body,
    blocking: action.requiresCompletion,
    requiresSignature: action.requiresSignature,
    dueAt: action.dueAt,
    payload,
  };
};

const describeAssignment = (assignment: Record<string, unknown> | null | undefined) => {
  const shiftInstance = assignment?.shiftInstance as Record<string, unknown> | undefined;
  const shiftType = shiftInstance?.shiftType as Record<string, unknown> | undefined;
  return {
    date: shiftInstance?.date ?? null,
    timeStart: shiftInstance?.timeStart ?? null,
    timeEnd: shiftInstance?.timeEnd ?? null,
    shiftTypeName: shiftType?.name ?? null,
    roleInShift: assignment?.roleInShift ?? null,
  };
};

const getShiftRequestType = (request: Record<string, unknown>): 'swap' | 'takeover' | 'drop' =>
  request.requestType === 'takeover' || request.requestType === 'drop' ? request.requestType : 'swap';

const buildShiftRequestActionPayload = (request: Record<string, unknown>) => {
  const requestType = getShiftRequestType(request);
  const assignmentSnapshot = request.assignmentSnapshot as Record<string, unknown> | null;
  const liveFromAssignment = request.fromAssignment as Record<string, unknown> | null;
  const liveToAssignment = request.toAssignment as Record<string, unknown> | null;
  const toAssignmentSnapshot = assignmentSnapshot?.toAssignment as Record<string, unknown> | null;
  const fromAssignment = describeAssignment(liveFromAssignment ?? assignmentSnapshot);
  const toAssignment = describeAssignment(liveToAssignment ?? toAssignmentSnapshot);
  return {
    requestType,
    requestNote: request.requestNote ?? null,
    partnerResponseNote: request.partnerResponseNote ?? null,
    assignmentSnapshot,
    requester: request.requester,
    partner: request.partner,
    fromAssignment,
    toAssignment,
    affectedAssignment: requestType === 'swap'
      ? toAssignment
      : fromAssignment,
  };
};

const isManagerRequiredActionUser = (req: AuthenticatedRequest): boolean => {
  return isSchedulingManagerRole(
    req.authContext?.roleSlug,
    req.authContext?.userTypeSlug,
  );
};

const customerEmailActionTargetsActor = (
  action: RequiredAction,
  req: AuthenticatedRequest,
): boolean =>
  customerEmailActionTargetsUser({
    targetUserIds: action.targetUserIds,
    targetUserTypeIds: action.targetUserTypeIds,
    userId: req.authContext?.id,
    userTypeId: req.authContext?.userTypeId,
  });

const listActiveCustomerEmailRecipientUserIds = async (action: RequiredAction): Promise<number[]> => {
  const targetUserIds = normalizeNumberArray(action.targetUserIds);
  const targetUserTypeIds = normalizeNumberArray(action.targetUserTypeIds);
  if (!targetUserIds?.length && !targetUserTypeIds?.length) {
    return [];
  }
  const recipients = await User.findAll({
    where: {
      status: true,
      ...(targetUserIds?.length ? { id: { [Op.in]: targetUserIds } } : {}),
      ...(targetUserTypeIds?.length ? { userTypeId: { [Op.in]: targetUserTypeIds } } : {}),
    },
    attributes: ['id'],
  });
  return recipients.map((recipient) => Number(recipient.id));
};

export const listMyRequiredActions = async (req: Request, res: Response): Promise<void> => {
  if ((req as AuthenticatedRequest).authContext?.roleSlug === 'meta-reviewer') {
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({ actions: [], summary: { total: 0, blocking: 0 } });
    return;
  }
  try {
    const userId = getActorId(req as AuthenticatedRequest);
    const user = await User.findByPk(userId, {
      include: [
        { model: ShiftRole, as: 'shiftRoles', attributes: ['id'], through: { attributes: [] } },
        { model: StaffProfile, as: 'staffProfile', attributes: ['staffType'], required: false },
      ],
    });
    if (!user) {
      res.status(404).json([{ message: 'User not found' }]);
      return;
    }

    const userShiftRoleIds = ((user as unknown as { shiftRoles?: ShiftRole[] }).shiftRoles ?? []).map((role) => role.id);
    const now = new Date();
    const canApproveManagerRequests = isManagerRequiredActionUser(req as AuthenticatedRequest);
    const [storedActions, completions, shiftRequests, managerShiftRequests] = await Promise.all([
      RequiredAction.findAll({
        where: {
          status: true,
          [Op.and]: [
            { [Op.or]: [{ startsAt: null }, { startsAt: { [Op.lte]: now } }] },
            { [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }] },
          ],
        },
        order: [['createdAt', 'ASC']],
      }),
      RequiredActionCompletion.findAll({
        where: { userId, status: { [Op.in]: ['completed', 'dismissed'] } },
        attributes: ['requiredActionId'],
      }),
      listShiftChangeRequestsForUser(userId),
      canApproveManagerRequests
        ? listShiftChangeRequests({ status: 'pending_manager' })
        : Promise.resolve([]),
    ]);

    const completedActionIds = new Set(completions.map((completion) => completion.requiredActionId));
    const candidateStoredActions = storedActions
      .filter((action) => action.requiresCompletion || action.type === 'cleaning_review')
      .filter((action) => !completedActionIds.has(action.id))
      .filter((action) => actionTargetsUser(action, user, userShiftRoleIds));
    const actionItems = (
      await Promise.all(candidateStoredActions.map((action) => serializeStoredAction(action, user)))
    ).filter((action): action is NonNullable<typeof action> => Boolean(action));

    const partnerRequestItems = shiftRequests
      .filter((request) => request.status === 'pending_partner' && request.partnerId === userId)
      .map((request) => {
        const requestRecord = request as unknown as Record<string, unknown>;
        const requestType = getShiftRequestType(requestRecord);
        const requesterName = request.requester?.firstName ?? 'A teammate';
        return {
          id: `shift-request:${request.id}`,
          source: requestType === 'swap' ? 'schedule_swap' : 'schedule_shift_request',
          recordId: request.id,
          type: requestType === 'swap' ? 'schedule_swap_partner' : 'schedule_shift_request_partner',
          title: requestType === 'takeover' ? 'Shift takeover approval needed' : 'Shift swap approval needed',
          body: requestType === 'takeover'
            ? `${requesterName} wants to take over your shift.`
            : `${requesterName} wants to swap shifts with you.`,
          blocking: true,
          dueAt: null,
          payload: buildShiftRequestActionPayload(requestRecord),
        };
      });

    const managerRequestItems = managerShiftRequests
      .filter((request) => request.requesterId !== userId && request.partnerId !== userId)
      .map((request) => {
        const requestRecord = request as unknown as Record<string, unknown>;
        const requestType = getShiftRequestType(requestRecord);
        const requesterName = request.requester?.firstName ?? 'A teammate';
        const partnerName = request.partner?.firstName ?? 'another teammate';
        const body = requestType === 'drop'
          ? `${requesterName} asked to drop a shift. Review it before the assignment is removed.`
          : requestType === 'takeover'
            ? `${requesterName} and ${partnerName} accepted a shift takeover. Review it before it changes the schedule.`
            : `${requesterName} and ${partnerName} accepted a shift swap. Review it before it changes the schedule.`;
        return {
          id: `shift-request-manager:${request.id}`,
          source: requestType === 'swap' ? 'schedule_swap' : 'schedule_shift_request',
          recordId: request.id,
          type: requestType === 'swap' ? 'schedule_swap_manager' : 'schedule_shift_request_manager',
          title: 'Manager approval needed',
          body,
          blocking: true,
          dueAt: null,
          payload: buildShiftRequestActionPayload(requestRecord),
        };
      });

    const actions = [...partnerRequestItems, ...managerRequestItems, ...actionItems];
    res.status(200).json({
      actions,
      summary: {
        total: actions.length,
        blocking: actions.filter((action) => action.blocking).length,
      },
    });
  } catch (error) {
    res.status(500).json([{ message: (error as Error).message }]);
  }
};

export const createRequiredAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = getActorId(req as AuthenticatedRequest);
    const type = typeof req.body?.type === 'string' ? req.body.type.trim() : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!type || !title) {
      res.status(400).json([{ message: 'type and title are required' }]);
      return;
    }
    if (type === 'staff_payout_receipt') {
      res.status(400).json([{ message: 'Payout receipt requests are created automatically when a staff payment is recorded.' }]);
      return;
    }
    if (type === 'cleaning_review') {
      res.status(400).json([{ message: 'Cleaning review requests are created automatically when photos are submitted.' }]);
      return;
    }

    const action = await RequiredAction.create({
      type,
      title,
      body: typeof req.body?.body === 'string' ? req.body.body.trim() : null,
      payload: normalizeRequiredActionPayload(req.body?.payload),
      targetUserIds: normalizeNumberArray(req.body?.targetUserIds),
      targetUserTypeIds: normalizeNumberArray(req.body?.targetUserTypeIds),
      targetShiftRoleIds: normalizeNumberArray(req.body?.targetShiftRoleIds),
      targetStaffProfileTypes: normalizeStringArray(req.body?.targetStaffProfileTypes),
      requiresCompletion: req.body?.requiresCompletion !== false,
      requiresSignature: req.body?.requiresSignature === true,
      startsAt: req.body?.startsAt ? new Date(req.body.startsAt) : null,
      dueAt: req.body?.dueAt ? new Date(req.body.dueAt) : null,
      expiresAt: req.body?.expiresAt ? new Date(req.body.expiresAt) : null,
      status: req.body?.status !== false,
      createdBy: actorId,
      updatedBy: actorId,
    });

    res.status(201).json(action);
  } catch (error) {
    res.status(400).json([{ message: (error as Error).message }]);
  }
};

export const updateRequiredActionStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = getActorId(req as AuthenticatedRequest);
    const action = await RequiredAction.findByPk(req.params.id);
    if (!action) {
      res.status(404).json([{ message: 'Required action not found' }]);
      return;
    }
    if (action.type === 'cleaning_review') {
      res.status(400).json([{ message: 'Review the cleaning photos to resolve this request.' }]);
      return;
    }
    if (action.type === 'staff_payout_receipt') {
      res.status(400).json([{ message: 'Payout receipt requests can only be cancelled through the related payout adjustment.' }]);
      return;
    }

    if (typeof req.body?.status !== 'boolean') {
      res.status(400).json([{ message: 'status must be true or false' }]);
      return;
    }

    await action.update({
      status: req.body.status,
      updatedBy: actorId,
    });

    res.status(200).json(action);
  } catch (error) {
    res.status(400).json([{ message: (error as Error).message }]);
  }
};

export const completeRequiredAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = getActorId(req as AuthenticatedRequest);
    const action = await RequiredAction.findByPk(req.params.id);
    if (!action) {
      res.status(404).json([{ message: 'Required action not found' }]);
      return;
    }
    if (action.type === 'cleaning_review') {
      res.status(400).json([{ message: 'Use the cleaning photo review form to complete this request.' }]);
      return;
    }
    if (action.type === 'staff_payout_receipt') {
      res.status(400).json([{ message: 'Use the payout receipt confirmation form to complete this request.' }]);
      return;
    }
    const responseJson = normalizeRequiredActionPayload(req.body?.response);
    const isAlreadyResolvedReply =
      action.type === 'customer_email' &&
      !action.status &&
      responseJson.selectedAction === 'replied';
    if (!action.status && !isAlreadyResolvedReply) {
      res.status(404).json([{ message: 'Required action not found' }]);
      return;
    }
    if (action.type === 'customer_email' && !customerEmailActionTargetsActor(action, req as AuthenticatedRequest)) {
      res.status(403).json([{ message: 'You do not have access to customer email requests.' }]);
      return;
    }

    const eSignature = getRequiredSignature(action, responseJson.eSignature);

    await saveRequiredActionCompletion({
      requiredActionId: action.id,
      userId,
      responseJson: {
        ...responseJson,
        ...(eSignature ? { eSignature } : {}),
      },
    });

    let resolvedForAll = isAlreadyResolvedReply;
    if (action.type === 'customer_email') {
      const selectedAction = responseJson.selectedAction;
      if (isAlreadyResolvedReply || selectedAction === 'replied') {
        resolvedForAll = true;
      } else {
        const recipientUserIds = await listActiveCustomerEmailRecipientUserIds(action);
        const completions = recipientUserIds.length
          ? await RequiredActionCompletion.findAll({
              where: {
                requiredActionId: action.id,
                userId: { [Op.in]: recipientUserIds },
                status: { [Op.in]: ['completed', 'dismissed'] },
              },
              attributes: ['userId'],
            })
          : [];
        resolvedForAll = shouldCloseCustomerEmailActionForAll({
          selectedAction,
          recipientUserIds,
          completedUserIds: completions.map((completion) => Number(completion.userId)),
        });
      }

      if (resolvedForAll && action.status) {
        action.status = false;
        action.updatedBy = userId;
        await action.save();
      }
    }

    res.status(200).json({ completed: true, resolvedForAll });
  } catch (error) {
    res.status(400).json([{ message: (error as Error).message }]);
  }
};

export const confirmStaffPayoutReceiptRequiredAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = getActorId(req as AuthenticatedRequest);
    const receiptId = normalizePositiveInteger(req.params.receiptId);
    const actionId = normalizePositiveInteger(req.body?.actionId);
    if (!receiptId || !actionId) {
      res.status(400).json([{ message: 'receiptId and actionId are required.' }]);
      return;
    }

    const receipt = await confirmStaffPayoutReceipt({
      receiptId,
      actionId,
      actorId,
      photo: req.file,
      signature: req.body?.signature,
      acknowledgedAmount: req.body?.acknowledgedAmount,
      acknowledgedAt: req.body?.acknowledgedAt,
      confirmationIp: req.ip || null,
      confirmationUserAgent: req.get('user-agent') ?? null,
    });

    res.status(200).json({ completed: true, receipt });
  } catch (error) {
    if (error instanceof StaffPayoutReceiptSafeError) {
      res.status(error.status).json([{ message: error.message, code: error.code }]);
      return;
    }
    logger.error('[staff-payout-receipt] authenticated confirmation failed', error);
    res.status(500).json([{ message: 'Unable to confirm that the payment was received.' }]);
  }
};

export const markRequiredActionPrompted = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = getActorId(req as AuthenticatedRequest);
    const action = await RequiredAction.findByPk(req.params.id);
    if (!action || !action.status) {
      res.status(404).json([{ message: 'Required action not found' }]);
      return;
    }
    if (!scopedProfileActionTargetsActor(action, req as AuthenticatedRequest)) {
      res.status(403).json([{ message: 'This profile requirement is not available to your account.' }]);
      return;
    }

    const now = new Date();
    const [existing, created] = await RequiredActionCompletion.findOrCreate({
      where: {
        requiredActionId: action.id,
        userId,
      },
      defaults: {
        requiredActionId: action.id,
        userId,
        status: 'prompted',
        promptedAt: now,
        lastPromptedAt: now,
        promptCount: 1,
        completedAt: null,
        responseJson: {},
      },
    });

    if (created) {
      res.status(200).json({ prompted: true });
      return;
    }

    if (existing.status === 'completed' || existing.status === 'dismissed') {
      res.status(200).json({ prompted: true });
      return;
    }

    await existing.update({
      promptedAt: existing.promptedAt ?? now,
      lastPromptedAt: now,
      promptCount: (existing.promptCount ?? 0) + 1,
    });

    res.status(200).json({ prompted: true });
  } catch (error) {
    res.status(400).json([{ message: (error as Error).message }]);
  }
};

export const completeProfileFieldsAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = getActorId(req as AuthenticatedRequest);
    const action = await RequiredAction.findByPk(req.params.id);
    const profilePhotoFile = req.file;
    if (!action || !action.status || action.type !== 'profile_fields') {
      res.status(404).json([{ message: 'Profile field request not found' }]);
      return;
    }
    if (!scopedProfileActionTargetsActor(action, req as AuthenticatedRequest)) {
      res.status(403).json([{ message: 'This profile requirement is not available to your account.' }]);
      return;
    }
    const user = await User.findByPk(userId);
    if (!user) {
      res.status(404).json([{ message: 'User not found' }]);
      return;
    }

    const fieldKeys = getProfileFieldKeys(action);
    const rawValues = req.body?.values;
    const values =
      typeof rawValues === 'string' && rawValues.trim()
        ? normalizeRequiredActionPayload(JSON.parse(rawValues))
        : normalizeRequiredActionPayload(rawValues);
    const eSignature = getRequiredSignature(action, values.__signature);
    const userFieldValues = { ...values };
    delete userFieldValues.__signature;
    const updatePayload: Record<string, unknown> = {};
    const missingLabels: string[] = [];
    let uploadResult: StoreProfilePhotoResult | null = null;

    if (fieldKeys.includes('profilePhoto') && profilePhotoFile) {
      uploadResult = await storeProfilePhoto({
        userId: user.id,
        originalName: profilePhotoFile.originalname,
        mimeType: profilePhotoFile.mimetype,
        data: profilePhotoFile.buffer,
      });
      if (user.profilePhotoPath) {
        await deleteProfilePhoto(user.profilePhotoPath).catch(() => {});
      }
      updatePayload.profilePhotoPath = uploadResult.relativePath;
      updatePayload.profilePhotoUrl = uploadResult.driveWebViewLink ?? null;
    }

    fieldKeys.forEach((field) => {
      if (field === 'profilePhoto') {
        if (!uploadResult && !userHasProfilePhoto(user)) {
          missingLabels.push(USER_FIELD_SPECS[field].label);
        }
        return;
      }
      const currentValue = (user as unknown as Record<string, unknown>)[field];
      const nextValue = userFieldValues[field];
      const value = hasValue(nextValue) ? nextValue : currentValue;
      if (!hasValue(value)) {
        missingLabels.push(USER_FIELD_SPECS[field].label);
        return;
      }
      updatePayload[field] = value;
    });

    if (missingLabels.length > 0) {
      res.status(400).json([{ message: `Please fill: ${missingLabels.join(', ')}` }]);
      return;
    }

    await user.update(updatePayload);
    if (Object.prototype.hasOwnProperty.call(updatePayload, 'arrivalDate')
      || Object.prototype.hasOwnProperty.call(updatePayload, 'departureDate')) {
      await ensureDefaultVolunteerStay({
        userId: user.id,
        actorId: userId,
        source: 'required_profile_fields',
      });
    }
    await saveRequiredActionCompletion({
      requiredActionId: action.id,
      userId,
      responseJson: {
        fields: fieldKeys,
        values: {
          ...userFieldValues,
          ...(fieldKeys.includes('profilePhoto') ? { profilePhoto: uploadResult ? 'uploaded' : 'already_present' } : {}),
        },
        ...(eSignature ? { eSignature } : {}),
      },
    });

    res.status(200).json({ completed: true });
  } catch (error) {
    res.status(400).json([{ message: (error as Error).message }]);
  }
};

export const respondToShiftRequestRequiredAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = getActorId(req as AuthenticatedRequest);
    const accept = parseStrictBoolean(req.body?.accept);
    if (accept == null) {
      res.status(400).json([{ message: 'accept must be a boolean' }]);
      return;
    }
    const shiftRequest = await respondToShiftChangeRequest(
      Number(req.params.id),
      userId,
      accept,
      req.body?.note,
    );
    res.status(200).json(shiftRequest);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 400).json([{ message: (error as Error).message }]);
  }
};

export const respondToSwapRequiredAction = respondToShiftRequestRequiredAction;

export const decideManagerShiftRequestRequiredAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = getActorId(req as AuthenticatedRequest);
    if (!isManagerRequiredActionUser(req as AuthenticatedRequest)) {
      res.status(403).json([{ message: 'Only managers can approve or decline this shift request.' }]);
      return;
    }
    const approve = parseStrictBoolean(req.body?.approve);
    if (approve == null) {
      res.status(400).json([{ message: 'approve must be a boolean' }]);
      return;
    }
    const shiftRequest = await decideShiftChangeRequest(
      Number(req.params.id),
      actorId,
      approve,
      req.body?.reason ?? req.body?.note,
    );
    res.status(200).json(shiftRequest);
  } catch (error) {
    res.status((error as { status?: number }).status ?? 400).json([{ message: (error as Error).message }]);
  }
};

export const decideManagerSwapRequiredAction = decideManagerShiftRequestRequiredAction;
