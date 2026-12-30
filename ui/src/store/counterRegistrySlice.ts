import type { StaffFreeChanges } from '../api/staffFreeEntries';
import { createAsyncThunk, createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { isAxiosError } from 'axios';

import axiosInstance from '../utils/axiosInstance';
import { buildMetricKey, normalizeMetric } from '../utils/counterMetrics';
import type {
  AddonConfig,
  ChannelConfig,
  CounterRegistryPayload,
  CounterStatus,
  CounterSummary,
  MetricCell,
  MetricKind,
  MetricPeriod,
  MetricTallyType,
} from '../types/counters/CounterRegistry';
import type { RootState } from './store';

type CounterRegistryState = {
  loading: boolean;
  error: string | null;
  counter: CounterRegistryPayload | null;
  channels: ChannelConfig[];
  addons: AddonConfig[];
  summary: CounterSummary | null;
  metricsByKey: Record<string, MetricCell>;
  persistedMetricsByKey: Record<string, MetricCell>;
  dirtyMetricKeys: string[];
  savingMetrics: boolean;
  savingStaff: boolean;
  savingStatus: boolean;
  savingProduct: boolean;
  savingNotes: boolean;
};

type EnsureCounterPayload = {
  departureTime?: string | null;
  counterId?: number;
  date: string;
  userId: number;
  productId?: number | null;
  notes?: string | null;
};

type UpdateCounterProductArgs = {
  counterId: number;
  productId: number | null;
};

type UpdateCounterManagerArgs = {
  counterId: number;
  userId: number;
};

type UpdateCounterStatusArgs = {
  counterId: number;
  status: CounterStatus;
};

type UpdateCounterNotesArgs = {
  counterId: number;
  notes: string | null;
};

type UpdateCounterStaffArgs = {
  counterId: number;
  userIds: number[];
};

type CommitMetricInput = {
  channelId: number;
  kind: MetricKind;
  addonId: number | null;
  tallyType: MetricTallyType;
  period: MetricPeriod;
  qty: number;
};

type CommitCounterRegistryArgs = {
  counterId: number;
  metrics?: CommitMetricInput[];
  status?: CounterStatus;
  notes?: string | null;
  staffFreeChanges?: StaffFreeChanges;
};

type AttendanceUpdateInput = {
  wristbandRevision?: number;
  bookingId: number;
  attendedTotal?: number;
  attendedExtras?: {
    tshirts?: number;
    cocktails?: number;
    photos?: number;
  };
  addonRefundRequests?: {
    tshirts?: number;
    cocktails?: number;
    photos?: number;
  };
  addonRefundDisposition?: 'pending_external' | 'customer_declined' | 'already_refunded_external';
  addonRefundReason?: string | null;
  markNoShowWhenAbsent?: boolean;
  paymentStatus?: 'unknown' | 'unpaid' | 'deposit' | 'partial' | 'paid' | 'refunded';
};

type FinalizeCounterReservationsArgs = {
  counterId: number;
  attendanceUpdates?: AttendanceUpdateInput[];
  metrics?: CommitMetricInput[];
  status?: CounterStatus;
  notes?: string | null;
  staffFreeChanges?: StaffFreeChanges;
};

type SubmitCounterSetupArgs = {
  departureTime?: string | null;
  counterId?: number;
  date: string;
  userId: number;
  productId?: number | null;
  staffIds?: number[];
  status?: CounterStatus;
  notes?: string | null;
};

type FlushMetricsResult = {
  metrics: MetricCell[];
  derivedSummary: CounterSummary | null;
};

type CounterRegistryError = {
  message: string;
  notFound?: boolean;
};

const buildRejectValue = (error: unknown, fallback: string): CounterRegistryError => {
  if (isAxiosError(error)) {
    const responseMessage =
      typeof error.response?.data === 'string'
        ? error.response.data
        : typeof error.response?.data?.message === 'string'
          ? error.response.data.message
          : undefined;
    return {
      message: responseMessage ?? error.message ?? fallback,
      notFound: error.response?.status === 404,
    };
  }

  if (error instanceof Error) {
    return { message: error.message };
  }

  if (typeof error === 'string') {
    return { message: error };
  }

  return { message: fallback };
};


const initialState: CounterRegistryState = {
  loading: false,
  error: null,
  counter: null,
  channels: [],
  addons: [],
  summary: null,
  metricsByKey: {},
  persistedMetricsByKey: {},
  dirtyMetricKeys: [],
  savingMetrics: false,
  savingStaff: false,
  savingStatus: false,
  savingProduct: false,
  savingNotes: false,
};

const withCredentialsConfig = { withCredentials: true };

const ingestPayload = (state: CounterRegistryState, payload: CounterRegistryPayload) => {
  const normalizedMetrics = payload.metrics.map(normalizeMetric);
  state.counter = {
    ...payload,
    metrics: normalizedMetrics,
    staff: payload.staff.map((member) => ({ ...member })),
  };
  state.channels = payload.channels.map((channel) => ({ ...channel }));
  state.addons = payload.addons.map((addon) => ({ ...addon }));
  state.summary = payload.derivedSummary;
  state.metricsByKey = {};
  state.persistedMetricsByKey = {};
  normalizedMetrics.forEach((metric) => {
    if (metric.id != null) {
      state.persistedMetricsByKey[buildMetricKey(metric)] = metric;
    }
  });
  state.dirtyMetricKeys = [];
  state.error = null;
};

export const ensureCounterForDate = createAsyncThunk<
  CounterRegistryPayload,
  EnsureCounterPayload,
  { rejectValue: CounterRegistryError }
>('counterRegistry/ensureCounterForDate', async (params, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.post<CounterRegistryPayload>(
      '/counters?format=registry',
      params,
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to ensure counter for date'));
  }
});

export const fetchCounterByDate = createAsyncThunk<
  CounterRegistryPayload,
  { date: string; productId?: number | null; departureTime?: string | null },
  { rejectValue: CounterRegistryError }
>('counterRegistry/fetchCounterByDate', async ({ date, productId, departureTime }, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.get<CounterRegistryPayload>('/counters', {
      params: {
        format: 'registry',
        departureTime,
        date,
        productId: productId !== undefined ? productId : undefined,
      },
      withCredentials: true,
    });
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to load counter for date'));
  }
});

export const fetchCounterById = createAsyncThunk<
  CounterRegistryPayload,
  number,
  { rejectValue: CounterRegistryError }
>('counterRegistry/fetchCounterById', async (counterId, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.get<CounterRegistryPayload>(`/counters/${counterId}`, {
      params: { format: 'registry' },
      withCredentials: true,
    });
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to load counter'));
  }
});

export const updateCounterProduct = createAsyncThunk<
  CounterRegistryPayload,
  UpdateCounterProductArgs,
  { rejectValue: CounterRegistryError }
>('counterRegistry/updateProduct', async ({ counterId, productId }, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.patch<CounterRegistryPayload>(
      `/counters/${counterId}?format=registry`,
      { productId },
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to update product'));
  }
});

export const updateCounterManager = createAsyncThunk<
  CounterRegistryPayload,
  UpdateCounterManagerArgs,
  { rejectValue: CounterRegistryError }
>('counterRegistry/updateManager', async ({ counterId, userId }, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.patch<CounterRegistryPayload>(
      `/counters/${counterId}?format=registry`,
      { userId },
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to update manager'));
  }
});

export const updateCounterStatus = createAsyncThunk<
  CounterRegistryPayload,
  UpdateCounterStatusArgs,
  { rejectValue: CounterRegistryError }
>('counterRegistry/updateStatus', async ({ counterId, status }, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.patch<CounterRegistryPayload>(
      `/counters/${counterId}?format=registry`,
      { status },
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to update counter status'));
  }
});

export const updateCounterNotes = createAsyncThunk<
  CounterRegistryPayload,
  UpdateCounterNotesArgs,
  { rejectValue: CounterRegistryError }
>('counterRegistry/updateNotes', async ({ counterId, notes }, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.patch<CounterRegistryPayload>(
      `/counters/${counterId}?format=registry`,
      { notes },
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to update counter notes'));
  }
});

export const updateCounterStaff = createAsyncThunk<
  CounterRegistryPayload,
  UpdateCounterStaffArgs,
  { rejectValue: CounterRegistryError }
>('counterRegistry/updateStaff', async ({ counterId, userIds }, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.patch<CounterRegistryPayload>(
      `/counters/${counterId}/staff?format=registry`,
      { userIds },
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to update counter staff'));
  }
});

export const submitCounterSetup = createAsyncThunk<
  CounterRegistryPayload,
  SubmitCounterSetupArgs,
  { rejectValue: CounterRegistryError }
>('counterRegistry/submitSetup', async (payload, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.post<CounterRegistryPayload>(
      '/counters/setup?format=registry',
      payload,
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to submit counter setup'));
  }
});

export const commitCounterRegistry = createAsyncThunk<
  CounterRegistryPayload,
  CommitCounterRegistryArgs,
  { rejectValue: CounterRegistryError }
>('counterRegistry/commit', async ({ counterId, metrics, status, notes, staffFreeChanges }, { rejectWithValue }) => {
  try {
    const response = await axiosInstance.post<CounterRegistryPayload>(
      `/counters/${counterId}/commit?format=registry`,
      {
        ...(metrics ? { metrics } : {}),
        ...(status ? { status } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(staffFreeChanges ? { staffFreeChanges } : {}),
      },
      withCredentialsConfig,
    );
    return response.data;
  } catch (error) {
    return rejectWithValue(buildRejectValue(error, 'Failed to commit counter changes'));
  }
});

export const finalizeCounterReservations = createAsyncThunk<
  CounterRegistryPayload,
  FinalizeCounterReservationsArgs,
  { rejectValue: CounterRegistryError }
>(
  'counterRegistry/finalizeReservations',
  async ({ counterId, attendanceUpdates, metrics, status, notes, staffFreeChanges }, { rejectWithValue }) => {
    try {
      const response = await axiosInstance.post<CounterRegistryPayload>(
        `/counters/${counterId}/finalize-reservations?format=registry`,
        {
          ...(attendanceUpdates && attendanceUpdates.length > 0 ? { attendanceUpdates } : {}),
          ...(metrics ? { metrics } : {}),
          ...(status ? { status } : {}),
          ...(notes !== undefined ? { notes } : {}),
        ...(staffFreeChanges ? { staffFreeChanges } : {}),
        },
        withCredentialsConfig,
      );
      return response.data;
    } catch (error) {
      return rejectWithValue(buildRejectValue(error, 'Failed to finalize reservations'));
    }
  },
);

export const flushDirtyMetrics = createAsyncThunk<
  FlushMetricsResult,
  void,
  { state: RootState; rejectValue: string }
>('counterRegistry/flushDirtyMetrics', async (_, { getState, rejectWithValue }) => {
  const state = getState().counterRegistry;
  const counterId = state.counter?.counter.id;
  if (!counterId) {
    return {
      metrics: state.counter?.metrics ?? [],
      derivedSummary: state.summary ?? null,
    };
  }

  if (state.dirtyMetricKeys.length === 0) {
    return {
      metrics: state.counter?.metrics ?? [],
      derivedSummary: state.summary ?? null,
    };
  }

  const rows = state.dirtyMetricKeys
    .map((key) => state.metricsByKey[key])
    .filter((metric): metric is MetricCell => Boolean(metric))
    .filter((metric) => {
      const key = buildMetricKey(metric);
      const persisted = state.persistedMetricsByKey[key];
      const nextQty = Math.max(0, Number(metric.qty) || 0);
      if (persisted) {
        const persistedQty = Math.max(0, Number(persisted.qty) || 0);
        return nextQty !== persistedQty;
      }
      return nextQty > 0;
    })
    .map((metric) => {
      const nextQty = Math.max(0, Number(metric.qty) || 0);
      return {
        channelId: metric.channelId,
        kind: metric.kind,
        addonId: metric.addonId,
        tallyType: metric.tallyType,
        period: metric.period,
        qty: nextQty,
      } satisfies {
        channelId: number;
        kind: MetricKind;
        addonId: number | null;
        tallyType: MetricTallyType;
        period: MetricPeriod;
        qty: number;
      };
    });

  if (rows.length === 0) {
    return {
      metrics: state.counter?.metrics ?? [],
      derivedSummary: state.summary ?? null,
    };
  }

  try {
    const response = await axiosInstance.put<FlushMetricsResult>(
      `/counters/${counterId}/metrics?format=registry`,
      rows,
      withCredentialsConfig,
    );
    return {
      metrics: response.data.metrics.map(normalizeMetric),
      derivedSummary: response.data.derivedSummary,
    };
  } catch (error) {
    if (error instanceof Error) {
      return rejectWithValue(error.message);
    }
    return rejectWithValue('Failed to save counter metrics');
  }
});

const counterRegistrySlice = createSlice({
  name: 'counterRegistry',
  initialState,
  reducers: {
    clearCounter: (state) => {
      state.counter = null;
      state.channels = [];
      state.addons = [];
      state.summary = null;
      state.metricsByKey = {};
      state.dirtyMetricKeys = [];
      state.error = null;
    },
    clearDirtyMetrics: (state) => {
      state.metricsByKey = {};
      state.dirtyMetricKeys = [];
    },
    setMetric: (state, action: PayloadAction<MetricCell>) => {
      const metric = normalizeMetric(action.payload);
      const key = buildMetricKey(metric);
      const persisted = state.persistedMetricsByKey[key];
      if (!persisted && metric.qty === 0) {
        state.metricsByKey[key] = metric;
        if (!state.dirtyMetricKeys.includes(key)) {
          state.dirtyMetricKeys.push(key);
        }
      } else {
      state.metricsByKey[key] = metric;
      if (!state.dirtyMetricKeys.includes(key)) {
        state.dirtyMetricKeys.push(key);
      }
      }

      if (state.counter) {
        const existingIndex = state.counter.metrics.findIndex(
          (existing) => buildMetricKey(existing) === key,
        );
        if (existingIndex >= 0) {
          state.counter.metrics[existingIndex] = metric;
        } else {
          state.counter.metrics.push(metric);
        }
      }
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(ensureCounterForDate.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(ensureCounterForDate.fulfilled, (state, action) => {
        state.loading = false;
        ingestPayload(state, action.payload);
      })
      .addCase(ensureCounterForDate.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to ensure counter';
      })
      .addCase(submitCounterSetup.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(submitCounterSetup.fulfilled, (state, action) => {
        state.loading = false;
        ingestPayload(state, action.payload);
      })
      .addCase(submitCounterSetup.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to submit counter setup';
      })
      .addCase(fetchCounterByDate.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchCounterByDate.fulfilled, (state, action) => {
        state.loading = false;
        ingestPayload(state, action.payload);
      })
      .addCase(fetchCounterByDate.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to load counter';
      })
      .addCase(fetchCounterById.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchCounterById.fulfilled, (state, action) => {
        state.loading = false;
        ingestPayload(state, action.payload);
      })
      .addCase(fetchCounterById.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to load counter';
      })
      .addCase(updateCounterProduct.pending, (state) => {
        state.savingProduct = true;
        state.error = null;
      })
      .addCase(updateCounterProduct.fulfilled, (state, action) => {
        state.savingProduct = false;
        ingestPayload(state, action.payload);
      })
      .addCase(updateCounterProduct.rejected, (state, action) => {
        state.savingProduct = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to update product';
      })
      .addCase(updateCounterManager.pending, (state) => {
        state.loading = true;
      })
      .addCase(updateCounterManager.fulfilled, (state, action) => {
        state.loading = false;
        ingestPayload(state, action.payload);
      })
      .addCase(updateCounterManager.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to update manager';
      })
      .addCase(updateCounterStatus.pending, (state) => {
        state.savingStatus = true;
      })
      .addCase(updateCounterStatus.fulfilled, (state, action) => {
        state.savingStatus = false;
        ingestPayload(state, action.payload);
      })
      .addCase(updateCounterStatus.rejected, (state, action) => {
        state.savingStatus = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to update status';
      })
      .addCase(updateCounterNotes.pending, (state) => {
        state.savingNotes = true;
      })
      .addCase(updateCounterNotes.fulfilled, (state, action) => {
        state.savingNotes = false;
        ingestPayload(state, action.payload);
      })
      .addCase(updateCounterNotes.rejected, (state, action) => {
        state.savingNotes = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to update notes';
      })
      .addCase(updateCounterStaff.pending, (state) => {
        state.savingStaff = true;
      })
      .addCase(updateCounterStaff.fulfilled, (state, action) => {
        state.savingStaff = false;
        ingestPayload(state, action.payload);
      })
      .addCase(updateCounterStaff.rejected, (state, action) => {
        state.savingStaff = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to update staff';
      })
      .addCase(commitCounterRegistry.pending, (state) => {
        state.savingMetrics = true;
        state.error = null;
      })
      .addCase(commitCounterRegistry.fulfilled, (state, action) => {
        state.savingMetrics = false;
        ingestPayload(state, action.payload);
      })
      .addCase(commitCounterRegistry.rejected, (state, action) => {
        state.savingMetrics = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to save counter';
      })
      .addCase(finalizeCounterReservations.pending, (state) => {
        state.savingMetrics = true;
        state.error = null;
      })
      .addCase(finalizeCounterReservations.fulfilled, (state, action) => {
        state.savingMetrics = false;
        ingestPayload(state, action.payload);
      })
      .addCase(finalizeCounterReservations.rejected, (state, action) => {
        state.savingMetrics = false;
        state.error = action.payload?.message ?? action.error.message ?? 'Failed to finalize reservations';
      })
      .addCase(flushDirtyMetrics.pending, (state) => {
        state.savingMetrics = true;
      })
      .addCase(flushDirtyMetrics.fulfilled, (state, action) => {
        state.savingMetrics = false;
        const payload = action.payload;
        if (state.counter) {
          state.counter.metrics = payload.metrics.map(normalizeMetric);
        }
        state.summary = payload.derivedSummary;
        state.metricsByKey = {};
        state.persistedMetricsByKey = {};
        payload.metrics.forEach((metric) => {
          const normalized = normalizeMetric(metric);
          if (normalized.id != null) {
            state.persistedMetricsByKey[buildMetricKey(normalized)] = normalized;
          } else {
            delete state.persistedMetricsByKey[buildMetricKey(normalized)];
          }
        });
        state.dirtyMetricKeys = [];
      })
      .addCase(flushDirtyMetrics.rejected, (state, action) => {
        state.savingMetrics = false;
        state.error = action.payload ?? action.error.message ?? 'Failed to save metrics';
      });
  },
});

export const { clearCounter, clearDirtyMetrics, setMetric } = counterRegistrySlice.actions;

export const selectCounterRegistry = (state: RootState) => state.counterRegistry;

export default counterRegistrySlice.reducer;






