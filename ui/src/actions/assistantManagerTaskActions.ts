import { createAsyncThunk } from '@reduxjs/toolkit';
import axios from 'axios';
import axiosInstance from '../utils/axiosInstance';
import type {
  AssistantManagerTaskTemplate,
  AssistantManagerTaskAssignment,
  AssistantManagerTaskLog,
  ManagedAssistantManagerTaskLogPayload,
  ManualAssistantManagerTaskPayload,
  TaskLogMetaUpdatePayload,
  TaskLogStatusUpdatePayload,
  UploadAmTaskEvidenceImageResponse,
} from '../types/assistantManagerTasks/AssistantManagerTask';
import type { ServerResponse } from '../types/general/ServerResponse';
import type { ShiftRole } from '../types/shiftRoles/ShiftRole';
import type { ShiftTemplate, ShiftType } from '../types/scheduling';
import type { UserType } from '../types/userTypes/UserType';
import type { UserSummary } from '../api/users';
import {
  adaptAmTaskSocialMediaContentOption,
  type AmTaskSocialMediaContentOption,
} from '../utils/assistantManagerTaskSocialMedia';

export type { AmTaskSocialMediaContentOption } from '../utils/assistantManagerTaskSocialMedia';

const extractApiErrorMessage = (error: unknown, fallbackMessage: string) => {
  if (axios.isAxiosError(error)) {
    const responseData = error.response?.data;
    if (typeof responseData === 'string' && responseData.trim()) {
      return responseData.trim();
    }
    if (Array.isArray(responseData)) {
      const firstMessage = responseData.find(
        (entry) =>
          entry &&
          typeof entry === 'object' &&
          'message' in entry &&
          typeof (entry as { message?: unknown }).message === 'string',
      ) as { message: string } | undefined;
      if (firstMessage?.message?.trim()) {
        return firstMessage.message.trim();
      }
    }
    if (
      responseData &&
      typeof responseData === 'object' &&
      'message' in responseData &&
      typeof (responseData as { message?: unknown }).message === 'string'
    ) {
      const message = (responseData as { message: string }).message.trim();
      if (message) {
        return message;
      }
    }
    if (error.message?.trim()) {
      return error.message.trim();
    }
    return fallbackMessage;
  }

  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }

  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }

  return fallbackMessage;
};

const extractEnvelopeData = <T>(payload: unknown): T | null => {
  if (Array.isArray(payload)) {
    const first = payload[0] as { data?: unknown } | undefined;
    if (first && typeof first === 'object' && 'data' in first) {
      return (first.data as T) ?? null;
    }
  }
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return ((payload as { data?: unknown }).data as T) ?? null;
  }
  return null;
};

export type AmTaskPlannerBootstrapResponse = {
  unassignedStationaryTasks?: number;
  range: {
    startDate: string;
    endDate: string;
  };
  capabilities: {
    canViewAllTasks: boolean;
  };
  templates: AssistantManagerTaskTemplate[];
  logs: AssistantManagerTaskLog[];
  referenceData: {
    activeUsers: UserSummary[];
    userTypes: Partial<UserType>[];
    shiftRoles: ShiftRole[];
    shiftTypes: ShiftType[];
    shiftTemplates: ShiftTemplate[];
    cerebroLinkOptions: AmTaskCerebroLinkOptionsResponse;
  };
  plannerStartDate: string | null;
  pushConfig: AmTaskPushConfig;
  warnings: string[];
};

export type FetchAmTaskPlannerBootstrapParams = {
  startDate: string;
  endDate: string;
  scope: 'self' | 'all';
  windowMode: 'day' | 'week' | 'custom';
};

const plannerBootstrapRequests = new Map<
  string,
  Promise<AmTaskPlannerBootstrapResponse>
>();

const requestAmTaskPlannerBootstrap = (
  params: FetchAmTaskPlannerBootstrapParams,
): Promise<AmTaskPlannerBootstrapResponse> => {
  const key = `${params.startDate}|${params.endDate}|${params.scope}|${params.windowMode}`;
  const inFlightRequest = plannerBootstrapRequests.get(key);
  if (inFlightRequest) {
    return inFlightRequest;
  }

  const searchParams = new URLSearchParams({
    startDate: params.startDate,
    endDate: params.endDate,
    scope: params.scope,
    windowMode: params.windowMode,
  });
  const request = axiosInstance
    .get(`/assistantManagerTasks/bootstrap?${searchParams.toString()}`, {
      withCredentials: true,
    })
    .then((response) => {
      const data = extractEnvelopeData<AmTaskPlannerBootstrapResponse>(response.data);
      if (!data) {
        throw new Error('Assistant manager task bootstrap returned no data');
      }
      return data;
    });
  const trackedRequest = request.finally(() => {
    if (plannerBootstrapRequests.get(key) === trackedRequest) {
      plannerBootstrapRequests.delete(key);
    }
  });
  plannerBootstrapRequests.set(key, trackedRequest);
  return trackedRequest;
};

export const fetchAmTaskPlannerBootstrap = createAsyncThunk<
  AmTaskPlannerBootstrapResponse,
  FetchAmTaskPlannerBootstrapParams,
  { rejectValue: string }
>(
  'assistantManagerTasks/fetchPlannerBootstrap',
  async (params, { rejectWithValue }) => {
    try {
      return await requestAmTaskPlannerBootstrap(params);
    } catch (error) {
      return rejectWithValue(
        extractApiErrorMessage(error, 'Failed to load assistant manager task dashboard'),
      );
    }
  },
);

export const fetchAmTaskTemplates = createAsyncThunk(
  'assistantManagerTasks/fetchTemplates',
  async (_, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.get<ServerResponse<AssistantManagerTaskTemplate>>('/assistantManagerTasks/templates', {
        withCredentials: true,
      });
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to load assistant manager task templates');
    }
  },
);

export const createAmTaskTemplate = createAsyncThunk(
  'assistantManagerTasks/createTemplate',
  async (payload: Partial<AssistantManagerTaskTemplate>, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.post('/assistantManagerTasks/templates', payload, { withCredentials: true });
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to create task template');
    }
  },
);

export const updateAmTaskTemplate = createAsyncThunk(
  'assistantManagerTasks/updateTemplate',
  async ({ templateId, payload }: { templateId: number; payload: Partial<AssistantManagerTaskTemplate> }, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.put(`/assistantManagerTasks/templates/${templateId}`, payload, { withCredentials: true });
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to update task template');
    }
  },
);

export type BulkAmTaskTemplateOptions = {
  requireShift?: boolean;
  requireSocialMediaPlan?: boolean;
  completeOnSocialMediaPublish?: boolean;
  completionWindowMode?: 'day' | 'strict';
  priority?: 'high' | 'medium' | 'low';
  notifyAtStart?: boolean;
  scheduledWorkdayPlacement?: 'start' | 'middle' | 'end';
  requiredShiftTemplateIds?: number[];
};

export const fetchAmTaskSocialMediaContentOptions = async (
  params: { search?: string } = {},
): Promise<AmTaskSocialMediaContentOption[]> => {
  try {
    const response = await axiosInstance.get('/social-media/content/selectable', {
      withCredentials: true,
      params: {
        search: params.search?.trim() || undefined,
      },
    });
    const directPayload = response.data as unknown;
    const envelopedPayload = extractEnvelopeData<unknown>(directPayload);
    const payload = envelopedPayload ?? directPayload;
    const rawItems = Array.isArray(payload)
      ? payload
      : payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)
        ? ((payload as { items: unknown[] }).items)
        : [];
    return rawItems
      .map(adaptAmTaskSocialMediaContentOption)
      .filter((item): item is AmTaskSocialMediaContentOption => item != null);
  } catch (error) {
    throw new Error(extractApiErrorMessage(error, 'Failed to load Social Media plans'));
  }
};

export const bulkUpdateAmTaskTemplateOptions = createAsyncThunk(
  'assistantManagerTasks/bulkUpdateTemplateOptions',
  async (
    {
      templateIds,
      options,
    }: { templateIds: number[]; options: BulkAmTaskTemplateOptions },
    { rejectWithValue },
  ) => {
    try {
      const response = await axiosInstance.patch(
        '/assistantManagerTasks/templates/bulk-options',
        { templateIds, options },
        { withCredentials: true },
      );
      return response.data;
    } catch (error) {
      return rejectWithValue(
        extractApiErrorMessage(error, 'Failed to bulk update task template options'),
      );
    }
  },
);

export const deleteAmTaskTemplate = createAsyncThunk(
  'assistantManagerTasks/deleteTemplate',
  async (templateId: number, { rejectWithValue }) => {
    try {
      await axiosInstance.delete(`/assistantManagerTasks/templates/${templateId}`, { withCredentials: true });
      return templateId;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to delete task template');
    }
  },
);

export const createAmTaskAssignment = createAsyncThunk(
  'assistantManagerTasks/createAssignment',
  async ({ templateId, payload }: { templateId: number; payload: Partial<AssistantManagerTaskAssignment> }, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.post(`/assistantManagerTasks/templates/${templateId}/assignments`, payload, { withCredentials: true });
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to create task assignment');
    }
  },
);

export const updateAmTaskAssignment = createAsyncThunk(
  'assistantManagerTasks/updateAssignment',
  async (
    {
      templateId,
      assignmentId,
      payload,
    }: { templateId: number; assignmentId: number; payload: Partial<AssistantManagerTaskAssignment> },
    { rejectWithValue },
  ) => {
    try {
      const response = await axiosInstance.put(`/assistantManagerTasks/templates/${templateId}/assignments/${assignmentId}`, payload, {
        withCredentials: true,
      });
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to update task assignment');
    }
  },
);

export const bulkCreateAmTaskAssignments = createAsyncThunk(
  'assistantManagerTasks/bulkCreateAssignments',
  async (
    {
      templateIds,
      payload,
    }: { templateIds: number[]; payload: Partial<AssistantManagerTaskAssignment> },
    { rejectWithValue },
  ) => {
    try {
      const response = await axiosInstance.post(
        '/assistantManagerTasks/templates/assignments/bulk',
        { templateIds, payload },
        { withCredentials: true },
      );
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to bulk create task assignments');
    }
  },
);

export const deleteAmTaskAssignment = createAsyncThunk(
  'assistantManagerTasks/deleteAssignment',
  async ({ templateId, assignmentId }: { templateId: number; assignmentId: number }, { rejectWithValue }) => {
    try {
      await axiosInstance.delete(`/assistantManagerTasks/templates/${templateId}/assignments/${assignmentId}`, { withCredentials: true });
      return assignmentId;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to delete task assignment');
    }
  },
);

export const fetchAmTaskLogs = createAsyncThunk(
  'assistantManagerTasks/fetchLogs',
  async (params: { startDate: string; endDate: string; scope?: 'self' | 'all'; userId?: number }, { rejectWithValue }) => {
    try {
      const searchParams = new URLSearchParams({
        startDate: params.startDate,
        endDate: params.endDate,
      });
      if (params.scope) {
        searchParams.set('scope', params.scope);
      }
      if (params.userId) {
        searchParams.set('userId', String(params.userId));
      }
      const response = await axiosInstance.get<ServerResponse<AssistantManagerTaskLog>>(`/assistantManagerTasks/logs?${searchParams.toString()}`, {
        withCredentials: true,
      });
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to load task logs');
    }
  },
);

export type SyncAmTaskLogsWithTemplateConfigResponse = {
  startDate: string;
  endDate: string;
  totalCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedManualCount: number;
  skippedManagerOverrideCount: number;
  skippedMissingTemplateCount: number;
  skippedInvalidDateCount: number;
};

export type GenerateAmTaskLogsResponse = {
  startDate: string;
  endDate: string;
  templateId: number | null;
  assignmentCount: number;
  expectedLogCount: number;
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
};

export type PreviewAmTaskLogsTemplate = {
  templateId: number;
  templateName: string;
  cadence: string;
  expectedTaskCount: number;
  newTaskCount: number;
  existingTaskCount: number;
};

export type PreviewAmTaskLogsResponse = {
  startDate: string;
  endDate: string;
  templateId: number | null;
  assignmentCount: number;
  expectedLogCount: number;
  templates: PreviewAmTaskLogsTemplate[];
};

export type ClearAmTaskLogsResponse = {
  startDate: string;
  endDate: string;
  totalCount: number;
  deletedCount: number;
};

export type AmTaskCerebroKnowledgeOption = {
  id: number;
  slug: string;
  title: string;
  kind: 'faq' | 'tutorial' | 'playbook' | 'policy';
};

export type AmTaskCerebroPolicyOption = {
  id: number;
  slug: string;
  title: string;
  policyVersion: string | null;
};

export type AmTaskCerebroQuizOption = {
  id: number;
  slug: string;
  title: string;
  entryId: number | null;
};

export type AmTaskCerebroLinkOptionsResponse = {
  knowledgeEntries: AmTaskCerebroKnowledgeOption[];
  policyEntries: AmTaskCerebroPolicyOption[];
  quizzes: AmTaskCerebroQuizOption[];
};

export type AmTaskCerebroLinkItemType = 'knowledge' | 'policy' | 'quiz';

export type AmTaskCerebroLinkMediaItem = {
  type: 'image' | 'gif';
  url: string;
  caption?: string | null;
  alt?: string | null;
};

export type AmTaskCerebroLinkEntryDetail = {
  type: 'knowledge' | 'policy';
  id: number;
  slug: string;
  title: string;
  kind: 'faq' | 'tutorial' | 'playbook' | 'policy';
  summary: string | null;
  body: string;
  category: string | null;
  checklistItems: string[];
  media: AmTaskCerebroLinkMediaItem[];
  requiresAcknowledgement: boolean;
  policyVersion: string | null;
};

export type AmTaskCerebroLinkQuizQuestionOption = {
  id: string;
  label: string;
};

export type AmTaskCerebroLinkQuizQuestion = {
  id: string;
  prompt: string;
  options: AmTaskCerebroLinkQuizQuestionOption[];
  correctOptionId: string;
  explanation?: string | null;
};

export type AmTaskCerebroLinkQuizDetail = {
  type: 'quiz';
  id: number;
  slug: string;
  title: string;
  description: string | null;
  passingScore: number;
  questions: AmTaskCerebroLinkQuizQuestion[];
  entryId: number | null;
  entryTitle: string | null;
};

export type AmTaskCerebroLinkItemDetail = AmTaskCerebroLinkEntryDetail | AmTaskCerebroLinkQuizDetail;

export const fetchAmTaskCerebroLinkOptions = async (): Promise<AmTaskCerebroLinkOptionsResponse> => {
  try {
    const response = await axiosInstance.get('/assistantManagerTasks/cerebro-links/options', {
      withCredentials: true,
    });
    const data = extractEnvelopeData<Partial<AmTaskCerebroLinkOptionsResponse>>(response.data);
    const knowledgeEntries = Array.isArray(data?.knowledgeEntries) ? data?.knowledgeEntries ?? [] : [];
    const policyEntries = Array.isArray(data?.policyEntries) ? data?.policyEntries ?? [] : [];
    const quizzes = Array.isArray(data?.quizzes) ? data?.quizzes ?? [] : [];
    return {
      knowledgeEntries,
      policyEntries,
      quizzes,
    };
  } catch (error) {
    throw new Error(extractApiErrorMessage(error, 'Failed to load Cerebro link options'));
  }
};

export const fetchAmTaskCerebroLinkItemDetail = async (
  params: { type: AmTaskCerebroLinkItemType; id: number },
): Promise<AmTaskCerebroLinkItemDetail> => {
  try {
    const response = await axiosInstance.get('/assistantManagerTasks/cerebro-links/item', {
      withCredentials: true,
      params: {
        type: params.type,
        id: params.id,
      },
    });
    const data = extractEnvelopeData<AmTaskCerebroLinkItemDetail>(response.data);
    if (!data) {
      throw new Error('Item not found');
    }
    return data;
  } catch (error) {
    throw new Error(extractApiErrorMessage(error, 'Failed to load Cerebro item'));
  }
};

export const previewAmTaskLogsForRange = async (
  params: { startDate: string; endDate: string; templateId?: number | null },
): Promise<PreviewAmTaskLogsResponse> => {
  try {
    const response = await axiosInstance.post(
      '/assistantManagerTasks/logs/generate-preview',
      {
        startDate: params.startDate,
        endDate: params.endDate,
        templateId: params.templateId ?? null,
      },
      { withCredentials: true },
    );
    const data = extractEnvelopeData<Partial<PreviewAmTaskLogsResponse>>(response.data);
    const templates = Array.isArray(data?.templates) ? (data?.templates ?? []) : [];
    const templateId =
      data && typeof data.templateId === 'number' ? data.templateId : params.templateId ?? null;
    return {
      startDate:
        typeof data?.startDate === 'string' ? data.startDate : params.startDate,
      endDate: typeof data?.endDate === 'string' ? data.endDate : params.endDate,
      templateId,
      assignmentCount:
        typeof data?.assignmentCount === 'number' ? data.assignmentCount : 0,
      expectedLogCount:
        typeof data?.expectedLogCount === 'number' ? data.expectedLogCount : 0,
      templates: templates.map((template) => ({
        templateId:
          typeof template?.templateId === 'number' ? template.templateId : 0,
        templateName:
          typeof template?.templateName === 'string' ? template.templateName : 'Unknown template',
        cadence:
          typeof template?.cadence === 'string' ? template.cadence : 'daily',
        expectedTaskCount:
          typeof template?.expectedTaskCount === 'number' ? template.expectedTaskCount : 0,
        newTaskCount:
          typeof template?.newTaskCount === 'number' ? template.newTaskCount : 0,
        existingTaskCount:
          typeof template?.existingTaskCount === 'number' ? template.existingTaskCount : 0,
      })),
    };
  } catch (error) {
    throw new Error(
      extractApiErrorMessage(error, 'Failed to preview weekly tasks'),
    );
  }
};

export const generateAmTaskLogsForRange = async (
  params: { startDate: string; endDate: string; templateId?: number | null },
): Promise<GenerateAmTaskLogsResponse> => {
  try {
    const response = await axiosInstance.post(
      '/assistantManagerTasks/logs/generate',
      {
        startDate: params.startDate,
        endDate: params.endDate,
        templateId: params.templateId ?? null,
      },
      { withCredentials: true },
    );
    const data = extractEnvelopeData<Partial<GenerateAmTaskLogsResponse>>(response.data);
    return {
      startDate:
        typeof data?.startDate === 'string' ? data.startDate : params.startDate,
      endDate: typeof data?.endDate === 'string' ? data.endDate : params.endDate,
      templateId:
        typeof data?.templateId === 'number' ? data.templateId : params.templateId ?? null,
      assignmentCount:
        typeof data?.assignmentCount === 'number' ? data.assignmentCount : 0,
      expectedLogCount:
        typeof data?.expectedLogCount === 'number' ? data.expectedLogCount : 0,
      createdCount:
        typeof data?.createdCount === 'number' ? data.createdCount : 0,
      updatedCount:
        typeof data?.updatedCount === 'number' ? data.updatedCount : 0,
      unchangedCount:
        typeof data?.unchangedCount === 'number' ? data.unchangedCount : 0,
    };
  } catch (error) {
    throw new Error(
      extractApiErrorMessage(error, 'Failed to generate weekly tasks'),
    );
  }
};

export const clearAmTaskLogsForRange = async (
  params: { startDate: string; endDate: string },
): Promise<ClearAmTaskLogsResponse> => {
  try {
    const response = await axiosInstance.post(
      '/assistantManagerTasks/logs/clear',
      {
        startDate: params.startDate,
        endDate: params.endDate,
      },
      { withCredentials: true },
    );
    const data = extractEnvelopeData<Partial<ClearAmTaskLogsResponse>>(response.data);
    return {
      startDate:
        typeof data?.startDate === 'string' ? data.startDate : params.startDate,
      endDate: typeof data?.endDate === 'string' ? data.endDate : params.endDate,
      totalCount:
        typeof data?.totalCount === 'number' ? data.totalCount : 0,
      deletedCount:
        typeof data?.deletedCount === 'number' ? data.deletedCount : 0,
    };
  } catch (error) {
    throw new Error(
      extractApiErrorMessage(error, 'Failed to clear weekly tasks'),
    );
  }
};

export const syncAmTaskLogsWithTemplateConfig = async (
  params: { startDate: string; endDate: string; templateId?: number | null },
): Promise<SyncAmTaskLogsWithTemplateConfigResponse> => {
  try {
    const response = await axiosInstance.post(
      '/assistantManagerTasks/logs/sync-template-config',
      {
        startDate: params.startDate,
        endDate: params.endDate,
        templateId: params.templateId ?? null,
      },
      { withCredentials: true },
    );
    const data = extractEnvelopeData<Partial<SyncAmTaskLogsWithTemplateConfigResponse>>(
      response.data,
    );
    return {
      startDate:
        typeof data?.startDate === 'string' ? data.startDate : params.startDate,
      endDate: typeof data?.endDate === 'string' ? data.endDate : params.endDate,
      totalCount:
        typeof data?.totalCount === 'number' ? data.totalCount : 0,
      updatedCount:
        typeof data?.updatedCount === 'number' ? data.updatedCount : 0,
      unchangedCount:
        typeof data?.unchangedCount === 'number' ? data.unchangedCount : 0,
      skippedManualCount:
        typeof data?.skippedManualCount === 'number'
          ? data.skippedManualCount
          : 0,
      skippedManagerOverrideCount:
        typeof data?.skippedManagerOverrideCount === 'number'
          ? data.skippedManagerOverrideCount
          : 0,
      skippedMissingTemplateCount:
        typeof data?.skippedMissingTemplateCount === 'number'
          ? data.skippedMissingTemplateCount
          : 0,
      skippedInvalidDateCount:
        typeof data?.skippedInvalidDateCount === 'number'
          ? data.skippedInvalidDateCount
          : 0,
    };
  } catch (error) {
    throw new Error(
      extractApiErrorMessage(error, 'Failed to update existing task logs'),
    );
  }
};

export const updateAmTaskLogStatus = createAsyncThunk(
  'assistantManagerTasks/updateLog',
  async ({ logId, payload }: { logId: number; payload: TaskLogStatusUpdatePayload }, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.put(`/assistantManagerTasks/logs/${logId}`, payload, { withCredentials: true });
      return response.data;
    } catch (error) {
      return rejectWithValue(extractApiErrorMessage(error, 'Failed to update task log'));
    }
  },
);

export const deleteAmTaskLog = createAsyncThunk(
  'assistantManagerTasks/deleteLog',
  async (arg: number | { logId: number; force?: boolean }, { rejectWithValue }) => {
    const logId = typeof arg === 'number' ? arg : arg.logId;
    const force = typeof arg === 'number' ? false : arg.force === true;
    try {
      await axiosInstance.delete(`/assistantManagerTasks/logs/${logId}`, {
        withCredentials: true,
        params: force ? { force: 'true' } : undefined,
      });
      return logId;
    } catch (error) {
      return rejectWithValue(
        extractApiErrorMessage(error, 'Failed to delete task log'),
      );
    }
  },
);

export const createManualAmTaskLog = createAsyncThunk(
  'assistantManagerTasks/createManualLog',
  async (payload: ManualAssistantManagerTaskPayload, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.post('/assistantManagerTasks/logs/manual', payload, { withCredentials: true });
      return response.data;
    } catch (error) {
      if (error instanceof Error) {
        return rejectWithValue(error.message);
      }
      return rejectWithValue('Failed to create manual task log');
    }
  },
);

export const updateAmTaskLogMeta = createAsyncThunk(
  'assistantManagerTasks/updateLogMeta',
  async ({ logId, payload }: { logId: number; payload: TaskLogMetaUpdatePayload }, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.patch(`/assistantManagerTasks/logs/${logId}/meta`, payload, { withCredentials: true });
      return response.data;
    } catch (error) {
      return rejectWithValue(extractApiErrorMessage(error, 'Failed to update task log metadata'));
    }
  },
);

export const updateManagedAmTaskLog = createAsyncThunk(
  'assistantManagerTasks/updateManagedLog',
  async (
    { logId, payload }: { logId: number; payload: ManagedAssistantManagerTaskLogPayload },
    { rejectWithValue },
  ) => {
    try {
      const response = await axiosInstance.patch(
        `/assistantManagerTasks/logs/${logId}/manage`,
        payload,
        { withCredentials: true },
      );
      return response.data;
    } catch (error) {
      return rejectWithValue(
        extractApiErrorMessage(error, 'Failed to edit task'),
      );
    }
  },
);

export const uploadAmTaskEvidenceImage = createAsyncThunk(
  'assistantManagerTasks/uploadEvidenceImage',
  async (
    {
      logId,
      ruleKey,
      file,
      subjectUserId,
      subjectName,
    }: { logId: number; ruleKey: string; file: File; subjectUserId?: number | null; subjectName?: string | null },
    { rejectWithValue },
  ) => {
    try {
      const formData = new FormData();
      formData.append('ruleKey', ruleKey);
      formData.append('file', file);
      if (subjectUserId != null) {
        formData.append('subjectUserId', String(subjectUserId));
      }
      if (typeof subjectName === 'string' && subjectName.trim()) {
        formData.append('subjectName', subjectName.trim());
      }
      const response = await axiosInstance.post<UploadAmTaskEvidenceImageResponse[]>(
        `/assistantManagerTasks/logs/${logId}/evidence-files`,
        formData,
        {
          withCredentials: true,
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        },
      );
      return response.data;
    } catch (error) {
      return rejectWithValue(extractApiErrorMessage(error, 'Failed to upload task evidence image'));
    }
  },
);

export type AmTaskPushConfig = {
  enabled: boolean;
  publicKey: string | null;
};

export const fetchAmTaskPushConfig = async (): Promise<AmTaskPushConfig> => {
  const response = await axiosInstance.get('/assistantManagerTasks/push/config', {
    withCredentials: true,
  });
  const data = extractEnvelopeData<Partial<AmTaskPushConfig>>(response.data);
  return {
    enabled: data?.enabled === true,
    publicKey:
      typeof data?.publicKey === 'string' && data.publicKey.trim()
        ? data.publicKey.trim()
        : null,
  };
};

export const saveAmTaskPushSubscription = async (
  subscription: PushSubscriptionJSON,
): Promise<void> => {
  await axiosInstance.put(
    '/assistantManagerTasks/push/subscription',
    { subscription },
    { withCredentials: true },
  );
};

export const removeAmTaskPushSubscription = async (
  endpoint: string,
): Promise<void> => {
  await axiosInstance.delete('/assistantManagerTasks/push/subscription', {
    withCredentials: true,
    data: { endpoint },
  });
};

export type AmTaskPushTestResponse = {
  userId: number;
  sent: boolean;
};

export const sendAmTaskPushTestNotification = async (
  userId: number,
): Promise<AmTaskPushTestResponse> => {
  const response = await axiosInstance.post(
    '/assistantManagerTasks/push/test',
    { userId },
    { withCredentials: true },
  );
  const data = extractEnvelopeData<Partial<AmTaskPushTestResponse>>(response.data);
  return {
    userId: typeof data?.userId === 'number' ? data.userId : userId,
    sent: data?.sent === true,
  };
};
