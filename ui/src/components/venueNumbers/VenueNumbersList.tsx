import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  Divider,
  Grid,
  IconButton,
  LinearProgress,
  List,
  ListItem,
  MenuItem,
  Pagination,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  ArrowBack,
  Add,
  Close,
  Delete,
  Edit,
  ExpandMore,
  InsertDriveFile,
  VpnKey,
  PictureAsPdf,
  Save,
  Send,
  SwapHoriz,
  UploadFile,
  Visibility,
} from "@mui/icons-material";
import dayjs from "dayjs";
import { ChangeEvent, Fragment, SyntheticEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import NightReportPhotoPreviewDialog from "./NightReportPhotoPreviewDialog";
import NightReportPhotoPreviewPanel from "./NightReportPhotoPreviewPanel";
import {
  isPreviewableInvoiceMimeType,
  resolvePhotoDownloadUrl,
  type NightReportPhotoPreview,
} from "../../utils/nightReportPhotoUtils";
import { alpha, useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";

import { useAppDispatch, useAppSelector } from "../../store/hooks";
import {
  fetchNightReports,
  fetchNightReportById,
  submitNightReport,
  updateNightReport,
  confirmNightReportNoExtraCost,
  clearNightReportNoExtraCost,
  createNightReportCost,
  createNightReportReceiptAllocations,
  deleteNightReportReceiptAllocationsForReport,
  deleteNightReportReceiptAllocations,
  fetchNightReportReceiptGroupCosts,
  updateNightReportReceiptAllocations,
  fetchNightReportAvailableCosts,
  linkNightReportCost,
  deleteNightReportCost,
  uploadNightReportPhoto,
  deleteNightReportPhoto,
} from "../../actions/nightReportActions";
import { updateFinanceTransaction, uploadFinanceFile } from "../../actions/financeActions";
import { setCountersData } from "../../reducers/counterReducer";
import { setFinanceBasics } from "../../reducers/financeReducer";
import { setNightReportList } from "../../reducers/nightReportReducer";
import { setVenuesData } from "../../reducers/venueReducer";
import axiosInstance from "../../utils/axiosInstance";
import { compressImageFile } from "../../utils/imageCompression";
import {
  releaseAsyncOperationLock,
  tryAcquireAsyncOperationLock,
} from "../../utils/asyncOperationLock";
import { executeNightReportSaveSequence } from "../../utils/nightReportSubmission";

import type {
  NightReport,
  NightReportCost,
  NightReportLinkableCost,
  NightReportPhoto,
  NightReportSummary,
  NightReportVenueInput,
} from "../../types/nightReports/NightReport";
import type { Counter } from "../../types/counters/Counter";
import type { StaffOption } from "../../types/counters/CounterRegistry";
import type { FinanceAccount } from "../../types/finance/Account";
import type { FinanceCategory } from "../../types/finance/Category";
import type { FinanceClient } from "../../types/finance/Client";
import type { FinanceVendor } from "../../types/finance/Vendor";
import type { ServerResponse } from "../../types/general/ServerResponse";
import type { User } from "../../types/users/User";
import type { Venue } from "../../types/venues/Venue";
import { DID_NOT_OPERATE_NOTE } from "../../constants/nightReports";
import {
  selectFinanceAccounts,
  selectFinanceCategories,
  selectFinanceVendors,
} from "../../selectors/financeSelectors";

type EditableVenue = {
  tempKey: string;
  id?: number;
  routeIndex: number;
  venueId: number | null;
  venueName: string;
  isOpenBar: boolean;
  totalPeople: string;
  normalCount: string;
  cocktailsCount: string;
  brunchCount: string;
  stayDurationMinutes: string;
};
type EditableVenueField = "venueName" | "totalPeople" | "normalCount" | "cocktailsCount" | "brunchCount" | "stayDurationMinutes";

type EditableReport = {
  activityDate: string;
  leaderId: number | null;
  notes: string;
  counterId: number | null;
  venues: EditableVenue[];
};

type NightReportCostDraft = {
  date: string;
  accountId: string;
  categoryId: string;
  vendorId: string;
  currency: string;
  amount: string;
  paymentMethod: string;
  description: string;
  invoiceFileId: number | null;
  invoiceFileName: string;
  invoicePreviewHref: string | null;
  invoicePreviewSrc: string | null;
  invoiceMimeType: string | null;
  invoiceSizeBytes: number | null;
};

type NightReportCostAllocationDraft = {
  tempKey: string;
  reportId: number | null;
  amount: string;
  note: string;
  items: NightReportCostAllocationItemDraft[];
};

type NightReportCostAllocationItemDraft = {
  tempKey: string;
  description: string;
  quantity: string;
  amount: string;
};

type LinkedCostGroupItem = {
  id: number;
  linkOrigin: NightReportCost["linkOrigin"];
  label: string;
  metadata: string[];
  description: string | null;
  amount: number;
  currency: string;
  receiptGroupKey: string | null;
  receiptTotalAmount: number | null;
  receiptCurrency: string;
  receiptAllocationNote: string | null;
  invoiceHref: string | null;
  invoiceName: string | null;
  rawCost: NightReportCost;
};

type LinkedCostGroup = {
  key: string;
  receiptGroupKey: string | null;
  title: string;
  subtitle: string | null;
  totalAmount: number;
  totalCurrency: string;
  invoiceHref: string | null;
  invoiceName: string | null;
  items: LinkedCostGroupItem[];
};

const OPEN_BAR_INDEX = 0;
const DATE_FORMAT = "YYYY-MM-DD";
const OPEN_BAR_MANAGER_ROLES = new Set(["admin", "administrator", "manager", "owner"]);
const ASSISTANT_MANAGER_ROLE_KEYS = new Set(["assistantmanager", "assistant-manager", "assistant_manager"]);

const generateTempKey = (): string => `tmp-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`;

const normalizeRoleKey = (value?: string | null): string =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-");

const collapseRoleKey = (value?: string | null): string =>
  normalizeRoleKey(value).replace(/[^a-z0-9]+/g, "");

const createEmptyVenue = (isOpenBar = true, routeIndex = 1): EditableVenue => ({
  tempKey: generateTempKey(),
  id: undefined,
  routeIndex,
  venueId: null,
  venueName: "",
  isOpenBar,
  totalPeople: "",
  normalCount: "",
  cocktailsCount: "",
  brunchCount: "",
  stayDurationMinutes: "",
});

const createEmptyCostDraft = (activityDate?: string | null): NightReportCostDraft => ({
  date: activityDate && dayjs(activityDate).isValid() ? dayjs(activityDate).format(DATE_FORMAT) : dayjs().format(DATE_FORMAT),
  accountId: "",
  categoryId: "",
  vendorId: "",
  currency: "PLN",
  amount: "",
  paymentMethod: "",
  description: "",
  invoiceFileId: null,
  invoiceFileName: "",
  invoicePreviewHref: null,
  invoicePreviewSrc: null,
  invoiceMimeType: null,
  invoiceSizeBytes: null,
});

const createEmptyCostAllocationItemDraft = (): NightReportCostAllocationItemDraft => ({
  tempKey: generateTempKey(),
  description: "",
  quantity: "1",
  amount: "",
});

const createEmptyCostAllocationDraft = (reportId?: number | null): NightReportCostAllocationDraft => ({
  tempKey: generateTempKey(),
  reportId: reportId ?? null,
  amount: "",
  note: "",
  items: [createEmptyCostAllocationItemDraft()],
});

const calculateCostAllocationItemTotal = (item: NightReportCostAllocationItemDraft): number => {
  const quantity = Number(item.quantity);
  const amount = Number(item.amount);
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  return quantity * amount;
};

const calculateCostAllocationItemsTotal = (items: NightReportCostAllocationItemDraft[]): number =>
  items.reduce((sum, item) => sum + calculateCostAllocationItemTotal(item), 0);

const calculateCostAllocationTotal = (allocation: NightReportCostAllocationDraft): number =>
  allocation.items.length > 0 ? calculateCostAllocationItemsTotal(allocation.items) : Number(allocation.amount);

const syncCostAllocationAmount = (allocation: NightReportCostAllocationDraft): NightReportCostAllocationDraft => ({
  ...allocation,
  amount: calculateCostAllocationItemsTotal(allocation.items).toFixed(2),
});

const createCostDraftFromExistingCost = (cost: NightReportCost): NightReportCostDraft => ({
  date: cost.date,
  accountId: cost.accountId != null ? String(cost.accountId) : "",
  categoryId: cost.categoryId != null ? String(cost.categoryId) : "",
  vendorId: cost.vendorId != null ? String(cost.vendorId) : "",
  currency: (cost.currency ?? "PLN").trim().toUpperCase(),
  amount: ((cost.amountMinor ?? 0) / 100).toFixed(2),
  paymentMethod: cost.paymentMethod ?? "",
  description: cost.description ?? "",
  invoiceFileId: cost.invoiceFileId ?? null,
  invoiceFileName: cost.invoiceFile?.originalName ?? "",
  invoicePreviewHref: cost.invoiceFile?.driveWebViewLink ?? null,
  invoicePreviewSrc: null,
  invoiceMimeType: cost.invoiceFile?.mimeType ?? null,
  invoiceSizeBytes: cost.invoiceFile?.sizeBytes ?? null,
});

const SELECT_OPEN_BAR_PLACEHOLDER = "Select Open Bar";

type OpenBarMode = "default" | "pubCrawl" | "bottomlessBrunch";

const NIGHT_REPORT_FILE_PREFIX = "night_report";
const FALLBACK_PRODUCT_SEGMENT = "general";

const sanitizeProductSegment = (name: string | null | undefined): string => {
  if (!name) {
    return FALLBACK_PRODUCT_SEGMENT;
  }
  const normalized = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized || FALLBACK_PRODUCT_SEGMENT;
};

const extractFileExtension = (fileName: string): string | null => {
  const match = /\.([a-zA-Z0-9]+)$/.exec(fileName);
  return match ? match[1].toLowerCase() : null;
};

const buildNightReportPhotoFileName = (
  activityDate: string | null | undefined,
  productName: string | null | undefined,
  originalName: string,
): string => {
  const parsedDate = activityDate ? dayjs(activityDate) : dayjs();
  const dateSegment = parsedDate.isValid() ? parsedDate.format("YYYYMMDD") : dayjs().format("YYYYMMDD");
  const productSegment = sanitizeProductSegment(productName);
  const extension = extractFileExtension(originalName) ?? "jpg";
  const base = `${NIGHT_REPORT_FILE_PREFIX}_${dateSegment}_${productSegment}`;
  return `${base}.${extension}`;
};

const buildFinanceFileDownloadUrl = (fileId: number | null | undefined): string | null => {
  if (!Number.isInteger(fileId) || Number(fileId) <= 0) {
    return null;
  }
  return `/finance/files/${Number(fileId)}/download`;
};

const formatCurrencyLabel = (
  value: number | string | null | undefined,
  currencyCode: string | null | undefined,
): string => {
  if (value == null) {
    return "-";
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return "-";
  }
  const currency = (currencyCode ?? "USD").toUpperCase();
  return `${currency} ${parsed.toFixed(2)}`;
};

const resolveOpenBarMode = (productName: string | null | undefined): OpenBarMode => {
  const normalized = productName?.trim().toLowerCase() ?? "";
  if (normalized.includes("bottomless brunch")) {
    return "bottomlessBrunch";
  }
  if (normalized.includes("pub crawl")) {
    return "pubCrawl";
  }
  return "default";
};

const computeOpenBarTotal = (normal: number, cocktails: number, brunch: number, mode: OpenBarMode): number => {
  switch (mode) {
    case "pubCrawl":
      return normal + cocktails;
    case "bottomlessBrunch":
      return brunch;
    default:
      return normal + cocktails + brunch;
  }
};

const normalizeRouteIndex = (value: unknown, fallback = 1): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.max(1, Math.floor(parsed));
};

const getNextRouteIndex = (venues: EditableVenue[]): number => {
  const maxRoute = venues.reduce((max, venue) => Math.max(max, normalizeRouteIndex(venue.routeIndex, 1)), 0);
  return maxRoute + 1;
};

const getLastRouteIndex = (venues: EditableVenue[]): number =>
  venues.reduce((max, venue) => Math.max(max, normalizeRouteIndex(venue.routeIndex, 1)), 1);

const toEditableReport = (report: NightReport | null, directory?: Map<string, Venue>): EditableReport => {
  const resolveVenueId = (name: string, fallbackId?: number | null): number | null => {
    if (fallbackId != null) {
      return fallbackId;
    }
    if (!directory) {
      return null;
    }
    const normalized = name.trim().toLowerCase();
    if (!normalized) {
      return null;
    }
    const match = directory.get(normalized);
    return match?.id ?? null;
  };

  if (!report) {
    return {
      activityDate: dayjs().format(DATE_FORMAT),
      leaderId: null,
      notes: "",
      counterId: null,
      venues: [createEmptyVenue()],
    };
  }

  let inferredRouteIndex = 0;
  const sorted = (report.venues ?? [])
    .slice()
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((venue, index) => {
      const rawIsOpenBar = (venue as { isOpenBar?: boolean | null }).isOpenBar;
      const isOpenBar = rawIsOpenBar === true || (rawIsOpenBar == null && index === OPEN_BAR_INDEX);
      const rawRouteIndex = (venue as { routeIndex?: number | null }).routeIndex;
      if (rawRouteIndex == null && isOpenBar) {
        inferredRouteIndex += 1;
      }
      const routeIndex = normalizeRouteIndex(rawRouteIndex, inferredRouteIndex || 1);
      return {
        tempKey: generateTempKey(),
        id: venue.id,
        routeIndex,
        venueId: resolveVenueId(venue.venueName ?? "", venue.venueId ?? null),
        venueName: venue.venueName ?? "",
        isOpenBar,
        totalPeople: venue.totalPeople != null ? String(venue.totalPeople) : "",
        normalCount: isOpenBar && venue.normalCount != null ? String(venue.normalCount) : "",
        cocktailsCount: isOpenBar && venue.cocktailsCount != null ? String(venue.cocktailsCount) : "",
        brunchCount: isOpenBar && venue.brunchCount != null ? String(venue.brunchCount) : "",
        stayDurationMinutes: !isOpenBar && venue.stayDurationMinutes != null ? String(venue.stayDurationMinutes) : "",
      };
    });

  return {
    activityDate: report.activityDate ?? dayjs().format(DATE_FORMAT),
    leaderId: report.leader?.id ?? null,
    notes: report.notes ?? "",
    counterId: report.counter?.id ?? null,
    venues: sorted.length > 0 ? sorted : [createEmptyVenue()],
  };
};

const normalizeNumber = (value: string, fallback: number | null = null): number | null => {
  if (!value && value !== "0") {
    return fallback;
  }
  const parsed = Number(value);
  if (Number.isNaN(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
};

const formatFileSize = (bytes: number | null | undefined): string => {
  const numeric = Number(bytes);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  let unitIndex = 0;
  let value = numeric;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const formatted = value % 1 === 0 ? value.toString() : value.toFixed(1);
  return `${formatted} ${units[unitIndex]}`;
};

const buildVenuePayload = (
  report: EditableReport,
  mode: OpenBarMode = "default",
  directory?: Map<string, Venue>,
): NightReportVenueInput[] =>
  report.venues.map((venue, index) => {
    const isOpenBar = venue.isOpenBar === true;
    const payload: NightReportVenueInput = {
      orderIndex: index + 1,
      routeIndex: normalizeRouteIndex(venue.routeIndex, 1),
      venueName: venue.venueName.trim(),
      isOpenBar,
      totalPeople: 0,
    };
    if (isOpenBar) {
      const normalValue = normalizeNumber(venue.normalCount, 0) ?? 0;
      const cocktailsValue = normalizeNumber(venue.cocktailsCount, 0) ?? 0;
      const brunchValue = normalizeNumber(venue.brunchCount, 0) ?? 0;
      payload.normalCount = normalValue;
      payload.cocktailsCount = cocktailsValue;
      payload.brunchCount = brunchValue;
      payload.totalPeople = computeOpenBarTotal(normalValue, cocktailsValue, brunchValue, mode);
    } else {
      payload.totalPeople = normalizeNumber(venue.totalPeople, 0) ?? 0;
      payload.stayDurationMinutes = normalizeNumber(venue.stayDurationMinutes);
    }
    const normalizedName = payload.venueName.toLowerCase();
    const directoryMatch = directory?.get(normalizedName);
    const resolvedVenueId = venue.venueId ?? directoryMatch?.id ?? null;
    if (resolvedVenueId != null) {
      payload.venueId = resolvedVenueId;
    }
    return payload;
  });

const formatUserFullName = (user: Partial<User> | StaffOption | undefined): string => {
  if (!user) {
    return "";
  }
  const full = (user as { fullName?: string }).fullName ?? "";
  if (full.trim()) {
    return full.trim();
  }
  const first = (user as { firstName?: string | null }).firstName ?? "";
  const last = (user as { lastName?: string | null }).lastName ?? "";
  const fallback = (user as Partial<User>).username ?? "";
  return `${first} ${last}`.trim() || fallback;
};

const formatNightReportOptionLabel = (report: NightReportSummary): string => {
  const segments = [
    dayjs(report.activityDate).format("MMM D, YYYY") + (report.departureTime ? ` - ${report.departureTime}` : ""),
    report.productName?.trim() || null,
    report.leaderName?.trim() || null,
  ].filter(Boolean);
  return segments.join(" - ");
};

const resolveErrorMessage = (error: unknown, fallback: string): string => {
  if (typeof error === "string" && error.trim()) {
    return error;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
};

const VenueNumbersList = ({ active = true }: { active?: boolean }) => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const nightReportListState = useAppSelector((state) => state.nightReports.list[0]);
  const nightReportDetail = useAppSelector((state) => state.nightReports.detail);
  const nightReportUi = useAppSelector((state) => state.nightReports.ui);
  const countersState = useAppSelector((state) => state.counters[0]);
  const venuesState = useAppSelector((state) => state.venues[0]);
  const financeAccounts = useAppSelector(selectFinanceAccounts);
  const financeCategories = useAppSelector(selectFinanceCategories);
  const financeVendors = useAppSelector(selectFinanceVendors);
  const sessionRoleSlug = useAppSelector((state) => state.session.roleSlug);

  const [selectedReportId, setSelectedReportId] = useState<number | null>(null);
  const [formState, setFormState] = useState<EditableReport>(() => toEditableReport(null));
  const [validationError, setValidationError] = useState<string | null>(null);
  const [activeReportMode, setActiveReportMode] = useState<"view" | "edit" | null>(null);
  const [pendingChanges, setPendingChanges] = useState<boolean>(false);
  const [notesExpanded, setNotesExpanded] = useState<boolean>(false);
  const [didNotOperate, setDidNotOperate] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [reportDisplayTotals, setReportDisplayTotals] = useState<Record<number, number>>({});
  const [editableVenueKeys, setEditableVenueKeys] = useState<Set<string>>(() => new Set());
  const [openBarFieldsUnlocked, setOpenBarFieldsUnlocked] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [photoPreviews, setPhotoPreviews] = useState<Record<number, string>>({});
  const [photoPreviewErrors, setPhotoPreviewErrors] = useState<Record<number, boolean>>({});
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const requestedPhotoIds = useRef<Set<number>>(new Set());
  const photoPreviewUrlsRef = useRef<Record<number, string>>({});
  const modeRequestRef = useRef<"view" | "edit" | null>(null);
  const lastLoadedReportIdRef = useRef<number | null>(null);
  const previousVenuesRef = useRef<EditableVenue[] | null>(null);
  const previousNotesRef = useRef<string | null>(null);
  const previousEditableVenueKeysRef = useRef<Set<string> | null>(null);
  const reportSaveLockRef = useRef(false);
  const [activePhotoPreview, setActivePhotoPreview] = useState<NightReportPhotoPreview | null>(null);
  const [managerOptions, setManagerOptions] = useState<StaffOption[]>([]);
  const [bootstrapLoading, setBootstrapLoading] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [reportPage, setReportPage] = useState<number>(1);
  const [reportPageSize, setReportPageSize] = useState<number>(10);
  const [costModalOpen, setCostModalOpen] = useState(false);
  const [linkCostModalOpen, setLinkCostModalOpen] = useState(false);
  const [moveCostModalOpen, setMoveCostModalOpen] = useState(false);
  const [editingCostId, setEditingCostId] = useState<number | null>(null);
  const [editingReceiptGroupKey, setEditingReceiptGroupKey] = useState<string | null>(null);
  const [assistedCostSetupOpen, setAssistedCostSetupOpen] = useState(false);
  const [costDraft, setCostDraft] = useState<NightReportCostDraft>(() => createEmptyCostDraft());
  const [splitReceiptMode, setSplitReceiptMode] = useState(false);
  const [receiptTotalAmount, setReceiptTotalAmount] = useState("");
  const [costAllocations, setCostAllocations] = useState<NightReportCostAllocationDraft[]>([]);
  const [costSubmitting, setCostSubmitting] = useState(false);
  const [costDialogError, setCostDialogError] = useState<string | null>(null);
  const [costUploadBusy, setCostUploadBusy] = useState(false);
  const [costUploadProgress, setCostUploadProgress] = useState(0);
  const [costUploadError, setCostUploadError] = useState<string | null>(null);
  const [availableCostsLoading, setAvailableCostsLoading] = useState(false);
  const [availableCostsError, setAvailableCostsError] = useState<string | null>(null);
  const [availableCosts, setAvailableCosts] = useState<NightReportLinkableCost[]>([]);
  const [selectedAvailableCost, setSelectedAvailableCost] = useState<NightReportLinkableCost | null>(null);
  const [selectedMoveCostId, setSelectedMoveCostId] = useState<number | null>(null);
  const [selectedMoveTargetReport, setSelectedMoveTargetReport] = useState<NightReportSummary | null>(null);
  const [receiptGroupDeleteTarget, setReceiptGroupDeleteTarget] = useState<LinkedCostGroup | null>(null);
  const costInvoicePreviewUrlRef = useRef<string | null>(null);

  const requestedCounterId = useMemo(() => {
    const raw = searchParams.get("counterId");
    if (!raw) {
      return null;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return null;
    }
    return parsed;
  }, [searchParams]);

  const requestedMode = useMemo(() => {
    const raw = searchParams.get("mode");
    if (raw === "view" || raw === "edit") {
      return raw;
    }
    return null;
  }, [searchParams]);

  const { venuesOptions, openBarVenueOptions, venueDirectory } = useMemo(() => {
    const venues = (venuesState.data[0]?.data as Venue[] | undefined) ?? [];
    const activeVenues = venues
      .filter((venue) => venue.isActive !== false)
      .sort((a, b) => {
        const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        if (orderDiff !== 0) {
          return orderDiff;
        }
        return (a.name ?? "").localeCompare(b.name ?? "", undefined, { sensitivity: "base" });
      });

    const allVenueNames = activeVenues.map((venue) => venue.name);
    const openBarNames = activeVenues.filter((venue) => venue.allowsOpenBar === true).map((venue) => venue.name);
    const directory = new Map<string, Venue>();
    venues.forEach((venueRecord) => {
      if (!venueRecord.name) {
        return;
      }
      directory.set(venueRecord.name.trim().toLowerCase(), venueRecord);
    });

    return {
      venuesOptions: allVenueNames,
      openBarVenueOptions: openBarNames,
      venueDirectory: directory,
    };
  }, [venuesState.data]);

  useEffect(() => {
    if (venueDirectory.size === 0) {
      return;
    }
    setFormState((prev) => {
      let changed = false;
      const nextVenues = prev.venues.map((venue) => {
        if (venue.venueId || !venue.venueName.trim()) {
          return venue;
        }
        const match = venueDirectory.get(venue.venueName.trim().toLowerCase());
        if (!match) {
          return venue;
        }
        changed = true;
        return { ...venue, venueId: match.id };
      });
      if (!changed) {
        return prev;
      }
      return {
        ...prev,
        venues: nextVenues,
      };
    });
  }, [venueDirectory]);

  const counters = useMemo(() => (countersState.data[0]?.data as Counter[] | undefined) ?? [], [countersState.data]);
  const reports = useMemo(
    () => (nightReportListState.data[0]?.data as NightReportSummary[] | undefined) ?? [],
    [nightReportListState.data],
  );
  const moveCostTargetReports = useMemo(
    () => reports.filter((report) => report.id !== selectedReportId),
    [reports, selectedReportId],
  );
  const reportOptionsById = useMemo(() => {
    const map = new Map<number, NightReportSummary>();
    reports.forEach((report) => {
      map.set(report.id, report);
    });
    return map;
  }, [reports]);
  const allocatedReceiptTotal = useMemo(
    () =>
      costAllocations.reduce((sum, allocation) => {
        const amount = calculateCostAllocationTotal(allocation);
        if (!Number.isFinite(amount) || amount <= 0) {
          return sum;
        }
        return sum + amount;
      }, 0),
    [costAllocations],
  );
  const currentReceiptAllocatedTotal = useMemo(() => {
    if (!editingReceiptGroupKey || selectedReportId == null) {
      return allocatedReceiptTotal;
    }
    return costAllocations.reduce((sum, allocation) => {
      if (allocation.reportId !== selectedReportId) {
        return sum;
      }
      const amount = calculateCostAllocationTotal(allocation);
      if (!Number.isFinite(amount) || amount <= 0) {
        return sum;
      }
        return sum + amount;
      }, 0);
  }, [costAllocations, editingReceiptGroupKey, selectedReportId, allocatedReceiptTotal]);
  const linkedReceiptAllocatedTotal = useMemo(() => {
    if (!editingReceiptGroupKey || selectedReportId == null) {
      return 0;
    }
    return costAllocations.reduce((sum, allocation) => {
      if (allocation.reportId == null || allocation.reportId === selectedReportId) {
        return sum;
      }
      const amount = calculateCostAllocationTotal(allocation);
      if (!Number.isFinite(amount) || amount <= 0) {
        return sum;
      }
      return sum + amount;
    }, 0);
  }, [costAllocations, editingReceiptGroupKey, selectedReportId]);
  const totalReports = reports.length;
  const totalReportPages = useMemo(
    () => Math.max(1, Math.ceil(totalReports / reportPageSize)),
    [reportPageSize, totalReports],
  );
  const pagedReports = useMemo(() => {
    const startIndex = (reportPage - 1) * reportPageSize;
    return reports.slice(startIndex, startIndex + reportPageSize);
  }, [reportPage, reportPageSize, reports]);
  const compensationByOrder = useMemo(() => {
    const map = new Map<
      number,
      {
        direction: "payable" | "receivable" | null;
        rateApplied: number | null;
        rateUnit: "per_person" | "flat" | null;
        payoutAmount: number | null;
        currencyCode: string | null;
      }
    >();
    (nightReportDetail.data?.venues ?? []).forEach((venue) => {
      map.set(venue.orderIndex, {
        direction: venue.compensationDirection ?? null,
        rateApplied: venue.rateApplied != null ? Number(venue.rateApplied) : null,
        rateUnit: venue.rateUnit ?? null,
        payoutAmount: venue.payoutAmount != null ? Number(venue.payoutAmount) : null,
        currencyCode: venue.currencyCode ?? "USD",
      });
    });
    return map;
  }, [nightReportDetail.data?.venues]);
  const detailReportId = nightReportDetail.data?.id ?? null;
  const currentCounter = useMemo(
    () => counters.find((counter) => counter.id === formState.counterId),
    [counters, formState.counterId],
  );
  const financeAccountOptions = useMemo(
    () =>
      financeAccounts.data
        .filter((account) => (account.isActive ?? true) && (account.type === "cash" || account.type === "bank"))
        .map((account: FinanceAccount) => ({
          value: String(account.id),
          label: `${account.name} (${account.currency})`,
        })),
    [financeAccounts.data],
  );
  const financeExpenseCategoryOptions = useMemo(
    () =>
      financeCategories.data
        .filter((category: FinanceCategory) => category.kind === "expense")
        .map((category) => ({
          value: String(category.id),
          label: category.name,
        })),
    [financeCategories.data],
  );
  const financeVendorOptions = useMemo(
    () =>
      financeVendors.data.map((vendor: FinanceVendor) => ({
        value: String(vendor.id),
        label: vendor.name,
      })),
    [financeVendors.data],
  );
  const openBarMode = useMemo(
    () => resolveOpenBarMode(currentCounter?.product?.name),
    [currentCounter?.product?.name],
  );
  const isPubCrawlProduct = openBarMode === "pubCrawl";
  const isBottomlessBrunchProduct = openBarMode === "bottomlessBrunch";
  const normalizedSessionRole = normalizeRoleKey(sessionRoleSlug);
  const collapsedSessionRole = collapseRoleKey(sessionRoleSlug);
  const isOpenBarManagerRole = OPEN_BAR_MANAGER_ROLES.has(normalizedSessionRole);
  const isAssistantManagerRole =
    ASSISTANT_MANAGER_ROLE_KEYS.has(normalizedSessionRole) ||
    ASSISTANT_MANAGER_ROLE_KEYS.has(collapsedSessionRole);
  const openBarFieldsRequireUnlock = isAssistantManagerRole && !isOpenBarManagerRole;
  const openBarFieldsLocked = openBarFieldsRequireUnlock && !openBarFieldsUnlocked;
  useEffect(() => {
    if (selectedReportId == null) {
      return;
    }
    if (detailReportId !== selectedReportId) {
      return;
    }
    if (didNotOperate) {
      setReportDisplayTotals((prev) => {
        if (prev[selectedReportId] === 0) {
          return prev;
        }
        return { ...prev, [selectedReportId]: 0 };
      });
      return;
    }

    const openBarVenues = formState.venues.filter((venue) => venue.isOpenBar);
    if (openBarVenues.length === 0) {
      return;
    }
    const totalForMode = openBarVenues.reduce((sum, openBar) => {
      const normalValue = normalizeNumber(openBar.normalCount, 0) ?? 0;
      const cocktailsValue = normalizeNumber(openBar.cocktailsCount, 0) ?? 0;
      const brunchValue = normalizeNumber(openBar.brunchCount, 0) ?? 0;
      return sum + computeOpenBarTotal(normalValue, cocktailsValue, brunchValue, openBarMode);
    }, 0);
    setReportDisplayTotals((prev) => {
      if (prev[selectedReportId] === totalForMode) {
        return prev;
      }
      return { ...prev, [selectedReportId]: totalForMode };
    });
  }, [formState.venues, openBarMode, selectedReportId, didNotOperate, detailReportId]);
  const photos = useMemo(() => nightReportDetail.data?.photos ?? [], [nightReportDetail.data?.photos]);
  const costs = useMemo(() => nightReportDetail.data?.costs ?? [], [nightReportDetail.data?.costs]);
  const costReconciliation = nightReportDetail.data?.costReconciliation ?? null;
  const totalCostsAmountMinor = useMemo(
    () => costs.reduce((sum, cost) => sum + (Number.isFinite(cost.amountMinor) ? cost.amountMinor : 0), 0),
    [costs],
  );
  const openBarPayoutSummary = useMemo(() => {
    const openBarVenues = (nightReportDetail.data?.venues ?? []).filter(
      (venue) =>
        venue.isOpenBar === true &&
        venue.compensationType === "open_bar" &&
        venue.payoutAmount != null &&
        Number.isFinite(Number(venue.payoutAmount)),
    );
    if (openBarVenues.length === 0) {
      return null;
    }
    const payoutAmount = openBarVenues.reduce((sum, venue) => sum + Number(venue.payoutAmount ?? 0), 0);
    const firstOpenBarVenue = openBarVenues[0];
    return {
      venueName: openBarVenues.length === 1 ? firstOpenBarVenue.venueName || "Open Bar" : `${openBarVenues.length} Open Bars`,
      payoutAmount,
      currencyCode: firstOpenBarVenue.currencyCode ?? "PLN",
      rateApplied: null,
      rateUnit: null,
    };
  }, [nightReportDetail.data?.venues]);
  const fallbackFinanceSummary = useMemo(() => {
    const venues = nightReportDetail.data?.venues ?? [];
    const revenueEntries = venues.filter(
      (venue) =>
        venue.compensationDirection === "receivable" &&
        venue.payoutAmount != null &&
        Number.isFinite(Number(venue.payoutAmount)),
    );

    const revenueAmount = revenueEntries.reduce((sum, venue) => sum + Number(venue.payoutAmount ?? 0), 0);
    const revenueCurrency =
      revenueEntries.find((venue) => (venue.currencyCode ?? "").trim())?.currencyCode ??
      openBarPayoutSummary?.currencyCode ??
      "PLN";

    const openBarCostAmount = openBarPayoutSummary?.payoutAmount ?? 0;
    const linkedCostAmount = totalCostsAmountMinor / 100;
    const totalCostAmount = linkedCostAmount + openBarCostAmount;
    const costCurrency = openBarPayoutSummary?.currencyCode ?? revenueCurrency ?? "PLN";

    return {
      revenueAmount,
      revenueCurrency,
      openBarCostAmount,
      revenueItems: [],
      linkedCostAmount,
      staffPayoutAmount: 0,
      totalCostAmount,
      costCurrency,
      earningsAmount: revenueAmount - totalCostAmount,
      costItems: [],
      earningsCurrency: revenueCurrency,
    };
  }, [nightReportDetail.data?.venues, openBarPayoutSummary, totalCostsAmountMinor]);
  const financeSummary = nightReportDetail.data?.financeSummary ?? fallbackFinanceSummary;
  const formatLinkableCostLabel = useCallback((cost: NightReportLinkableCost) => {
    const segments = [
      dayjs(cost.date).format("MMM D, YYYY"),
      `${(cost.amountMinor / 100).toFixed(2)} ${cost.currency}`,
      cost.vendorName || "No vendor",
      cost.description?.trim() || "No description",
    ];
    if (cost.productName) {
      segments.push(cost.productName);
    }
    if (cost.serviceDate) {
      segments.push(`service ${dayjs(cost.serviceDate).format("MMM D, YYYY")}`);
    }
    if (cost.linkedReport) {
      segments.push(`linked to report #${cost.linkedReport.id}`);
    }
    return segments.join(" - ");
  }, []);
  const photoLimitReached = photos.length >= 1;
  const limitedPhotos = useMemo(() => photos.slice(0, 1), [photos]);
  const leaderOptions = useMemo(() => {
    const base = managerOptions.filter((item): item is StaffOption => item != null);
    if (formState.leaderId == null) {
      return base;
    }
    if (base.some((manager) => manager.id === formState.leaderId)) {
      return base;
    }
    const reportLeader = nightReportDetail.data?.leader;
    if (reportLeader && reportLeader.id === formState.leaderId) {
      const nameParts = reportLeader.fullName?.trim().split(/\s+/).filter(Boolean) ?? [];
      const firstName = nameParts[0] ?? "";
      const lastName = nameParts.slice(1).join(" ");
      const fallbackOption: StaffOption = {
        id: reportLeader.id,
        firstName,
        lastName,
        fullName: reportLeader.fullName,
        userTypeSlug: null,
        userTypeName: null,
      };
      return [...base, fallbackOption];
    }
    return base;
  }, [managerOptions, formState.leaderId, nightReportDetail.data?.leader]);
  const selectedLeaderOption = useMemo(
    () => leaderOptions.find((leader) => leader.id === formState.leaderId) ?? null,
    [leaderOptions, formState.leaderId],
  );

  useEffect(() => {
    photoPreviewUrlsRef.current = photoPreviews;
  }, [photoPreviews]);

  useEffect(() => {
    setOpenBarFieldsUnlocked(false);
  }, [selectedReportId, activeReportMode]);

  useEffect(() => {
    return () => {
      if (costInvoicePreviewUrlRef.current) {
        URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
        costInvoicePreviewUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!costModalOpen) {
      return;
    }
    if (!costDraft.invoiceFileId || costDraft.invoicePreviewSrc || !isPreviewableInvoiceMimeType(costDraft.invoiceMimeType)) {
      return;
    }

    const downloadUrl = buildFinanceFileDownloadUrl(costDraft.invoiceFileId);
    if (!downloadUrl) {
      return;
    }

    let cancelled = false;

    void axiosInstance
      .get(downloadUrl, {
        responseType: "blob",
        withCredentials: true,
      })
      .then((response) => {
        if (cancelled) {
          return;
        }
        const objectUrl = URL.createObjectURL(response.data);
        if (costInvoicePreviewUrlRef.current) {
          URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
        }
        costInvoicePreviewUrlRef.current = objectUrl;
        setCostDraft((prev) => ({
          ...prev,
          invoicePreviewSrc: objectUrl,
        }));
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to load finance file thumbnail preview", error);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    costDraft.invoiceFileId,
    costDraft.invoiceMimeType,
    costDraft.invoicePreviewSrc,
    costModalOpen,
  ]);

  const entriesBootstrapRequestedRef = useRef(false);
  const loadEntriesBootstrap = useCallback(async () => {
    setBootstrapError(null);
    setBootstrapLoading(true);
    try {
      const response = await axiosInstance.get<{
        counters: Array<{ data: Partial<Counter>[]; columns: unknown[] }>;
        venues: Array<{ data: Venue[]; columns: unknown[] }>;
        nightReports: Array<{ data: NightReportSummary[]; columns: unknown[] }>;
        finance: {
          accounts: FinanceAccount[];
          categories: FinanceCategory[];
          vendors: FinanceVendor[];
          clients: FinanceClient[];
        };
        managers: StaffOption[];
      }>("/venueNumbers/bootstrap", {
        params: { tab: "entries" },
        withCredentials: true,
      });
      const payload = response.data;
      if (payload?.counters) {
        dispatch(setCountersData(payload.counters as ServerResponse<Partial<Counter>>));
      }
      if (payload?.venues) {
        dispatch(setVenuesData(payload.venues as ServerResponse<Partial<Venue>>));
      }
      if (payload?.nightReports) {
        dispatch(setNightReportList(payload.nightReports as ServerResponse<NightReportSummary>));
      }
      if (payload?.finance) {
        dispatch(
          setFinanceBasics({
            accounts: payload.finance.accounts ?? [],
            categories: payload.finance.categories ?? [],
            vendors: payload.finance.vendors ?? [],
            clients: payload.finance.clients ?? [],
          }),
        );
      }
      setManagerOptions(payload?.managers ?? []);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load venue numbers data";
      setBootstrapError(message);
    } finally {
      setBootstrapLoading(false);
    }
  }, [dispatch]);

  useEffect(() => {
    if (!active) {
      return;
    }
    if (entriesBootstrapRequestedRef.current) {
      return;
    }
    entriesBootstrapRequestedRef.current = true;
    loadEntriesBootstrap();
  }, [active, loadEntriesBootstrap]);

  useEffect(() => {
    if (!reports.length) {
      if (selectedReportId !== null) {
        setSelectedReportId(null);
        setSearchParams({});
      }
      return;
    }
    if (selectedReportId !== null && !reports.some((report) => report.id === selectedReportId)) {
      setSelectedReportId(null);
      setSearchParams({});
    }
  }, [reports, selectedReportId, setSearchParams]);

  useEffect(() => {
    if (reportPage > totalReportPages) {
      setReportPage(totalReportPages);
    }
  }, [reportPage, totalReportPages]);

  useEffect(() => {
    if (requestedCounterId == null) {
      return;
    }
    if (!reports.length) {
      return;
    }
    if (pendingChanges) {
      return;
    }
    const matching = reports.find((report) => report.counterId === requestedCounterId);
    if (matching && matching.id !== selectedReportId) {
      setSelectedReportId(matching.id);
    }
  }, [pendingChanges, requestedCounterId, reports, selectedReportId]);

  useEffect(() => {
    if (selectedReportId != null) {
      dispatch(fetchNightReportById(selectedReportId));
    }
  }, [dispatch, selectedReportId]);

  const getVenueKey = useCallback(
    (venue: EditableVenue, index: number) =>
      venue.id != null ? `id-${venue.id}` : venue.tempKey ?? `temp-${index}`,
    [],
  );

  const computeInitialEditableKeys = useCallback(
    (venues: EditableVenue[]) => {
      const initial = new Set<string>();
      venues.forEach((venue, idx) => {
        const trimmed = venue.venueName.trim().toLowerCase();
        if (!trimmed || trimmed === SELECT_OPEN_BAR_PLACEHOLDER.toLowerCase()) {
          initial.add(getVenueKey(venue, idx));
        }
      });
      return initial;
    },
    [getVenueKey],
  );

  useEffect(() => {
    if (selectedReportId == null) {
      return;
    }
    const detailId = nightReportDetail.data?.id ?? null;
    if (detailId !== selectedReportId) {
      return;
    }

    const next = toEditableReport(nightReportDetail.data, venueDirectory);
    const serverVenues = nightReportDetail.data?.venues ?? [];
    const initialDidNotOperate = Array.isArray(serverVenues) && serverVenues.length === 0;

    const normalizedForm: EditableReport = initialDidNotOperate
      ? {
          ...next,
          venues: [],
          notes: next.notes?.trim().length ? next.notes : DID_NOT_OPERATE_NOTE,
        }
      : next;

    if (initialDidNotOperate) {
      previousVenuesRef.current = next.venues.map((venue) => ({ ...venue }));
      previousNotesRef.current = next.notes ?? "";
    } else {
      previousVenuesRef.current = null;
      previousNotesRef.current = null;
    }

    const counterForForm = counters.find((counter) => counter.id === normalizedForm.counterId);
    const modeForForm = resolveOpenBarMode(counterForForm?.product?.name);
    const adjustedForm: EditableReport = {
      ...normalizedForm,
      venues: normalizedForm.venues.map((venue, idx) => {
        if (!venue.isOpenBar) {
          return venue;
        }
        const normalValue = normalizeNumber(venue.normalCount, 0) ?? 0;
        const cocktailsValue = normalizeNumber(venue.cocktailsCount, 0) ?? 0;
        const brunchValue = normalizeNumber(venue.brunchCount, 0) ?? 0;
        const totalForMode = computeOpenBarTotal(normalValue, cocktailsValue, brunchValue, modeForForm);
        return {
          ...venue,
          totalPeople: String(totalForMode),
        };
      }),
    };

    setFormState(adjustedForm);
    setDidNotOperate(initialDidNotOperate);
    setPendingChanges(false);
    const initialEditableKeys = computeInitialEditableKeys(adjustedForm.venues);
    setEditableVenueKeys(initialEditableKeys);
    previousEditableVenueKeysRef.current = null;
    setValidationError(null);
    setNotesExpanded(Boolean(adjustedForm.notes) || initialDidNotOperate);

    const status = nightReportDetail.data?.status ?? "draft";
    if (!modeRequestRef.current && requestedMode) {
      modeRequestRef.current = requestedMode;
    }
    const requestedModeFromRef = modeRequestRef.current;
    modeRequestRef.current = null;

    setActiveReportMode((prev) => {
      const lastLoadedId = lastLoadedReportIdRef.current;
      const isNewReport = lastLoadedId == null || lastLoadedId !== selectedReportId;
      lastLoadedReportIdRef.current = selectedReportId;

      if (requestedModeFromRef) {
        return requestedModeFromRef;
      }
      if (prev === "edit" && status === "submitted") {
        return "view";
      }
      if (isNewReport) {
        return initialDidNotOperate ? "view" : prev;
      }
      return prev;
    });
  }, [nightReportDetail.data, selectedReportId, computeInitialEditableKeys, counters, requestedMode, venueDirectory]);

  useEffect(() => {
    if (selectedReportId === null) {
      setActiveReportMode(null);
      modeRequestRef.current = null;
      lastLoadedReportIdRef.current = null;
      setPendingChanges(false);
      previousEditableVenueKeysRef.current = null;
      setEditableVenueKeys(new Set());
      previousEditableVenueKeysRef.current = null;
      previousEditableVenueKeysRef.current = null;
      setValidationError(null);
      setNotesExpanded(false);
      setDidNotOperate(false);
      previousVenuesRef.current = null;
      previousNotesRef.current = null;
    }
  }, [selectedReportId]);

  useEffect(() => {
    if (openBarVenueOptions.length === 0 || didNotOperate) {
      return;
    }
    setFormState((prev) => {
      if (prev.venues.length === 0) {
        return prev;
      }
      const openBarBlankIndex = prev.venues.findIndex((venue) => venue.isOpenBar && !venue.venueName);
      if (openBarBlankIndex === -1) {
        return prev;
      }
      const updated = [...prev.venues];
      updated[openBarBlankIndex] = { ...updated[openBarBlankIndex], venueName: openBarVenueOptions[0] };
      return { ...prev, venues: updated };
    });
  }, [openBarVenueOptions, didNotOperate]);

  useEffect(() => {
    const currentIds = new Set(photos.map((photo) => photo.id));
    setPhotoPreviews((prev) => {
      let changed = false;
      const next: Record<number, string> = {};
      Object.entries(prev).forEach(([key, url]) => {
        const id = Number(key);
        if (currentIds.has(id)) {
          next[id] = url;
        } else {
          if (url) {
            URL.revokeObjectURL(url);
          }
          requestedPhotoIds.current.delete(id);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    setPhotoPreviewErrors((prev) => {
      let changed = false;
      const next: Record<number, boolean> = {};
      Object.entries(prev).forEach(([key, hasError]) => {
        const id = Number(key);
        if (currentIds.has(id)) {
          next[id] = hasError;
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [photos]);

  useEffect(() => {
    let isActive = true;
    const previews = photoPreviewUrlsRef.current;
    const pending = photos.filter(
      (photo) => photo.downloadUrl && !requestedPhotoIds.current.has(photo.id) && !previews[photo.id],
    );
    if (pending.length === 0) {
      return () => {
        isActive = false;
      };
    }
    pending.forEach((photo) => {
      requestedPhotoIds.current.add(photo.id);
      const downloadUrl = resolvePhotoDownloadUrl(photo.downloadUrl);
      
      axiosInstance
        .get(downloadUrl, { responseType: "blob", withCredentials: true, baseURL: undefined })
        .then((response) => {
          if (!isActive) {
            return;
          }
          const objectUrl = URL.createObjectURL(response.data);
          setPhotoPreviewErrors((prev) => {
            if (!prev[photo.id]) {
              return prev;
            }
            const next = { ...prev };
            delete next[photo.id];
            return next;
          });
          setPhotoPreviews((prev) => {
            const previousUrl = prev[photo.id];
            if (previousUrl) {
              URL.revokeObjectURL(previousUrl);
            }
            return { ...prev, [photo.id]: objectUrl };
          });
        })
        .catch(() => {
          if (!isActive) {
            return;
          }
          setPhotoPreviewErrors((prev) => ({ ...prev, [photo.id]: true }));
        });
    });
    return () => {
      isActive = false;
    };
  }, [photos]);

  useEffect(
    () => () => {
      Object.values(photoPreviewUrlsRef.current).forEach((url) => {
        if (url) {
          URL.revokeObjectURL(url);
        }
      });
    },
    [],
  );

  const handleOpenReport = useCallback(
    (report: NightReportSummary, mode: "view" | "edit") => {
      if (pendingChanges && selectedReportId && report.id !== selectedReportId) {
        setValidationError("Submit or discard your edits before switching reports.");
        return;
      }

      setValidationError(null);
      setSearchParams({ counterId: String(report.counterId), mode });

      if (report.id === selectedReportId) {
        setActiveReportMode(mode);
        modeRequestRef.current = null;
        return;
      }

      modeRequestRef.current = mode;
      setActiveReportMode(mode);
      setSelectedReportId(report.id);
    },
    [pendingChanges, selectedReportId, setSearchParams],
  );
  const handleOpenReportById = useCallback(
    (reportId: number, mode: "view" | "edit") => {
      const target = reports.find((report) => report.id === reportId);
      if (!target) {
        return;
      }
      handleOpenReport(target, mode);
    },
    [handleOpenReport, reports],
  );

  const handleCloseDetails = useCallback(() => {
    if (pendingChanges) {
      setValidationError("Submit or discard your edits before closing.");
      return;
    }

    setValidationError(null);
    setSelectedReportId(null);
    setActiveReportMode(null);
    modeRequestRef.current = null;
    lastLoadedReportIdRef.current = null;
    setFormState(toEditableReport(null, venueDirectory));
    setNotesExpanded(false);
    setSearchParams({});
  }, [pendingChanges, setSearchParams, venueDirectory]);

  const validateForm = (report: EditableReport): string | null => {
    if (!report.counterId) {
      return "This report is missing its counter link.";
    }
    if (!report.leaderId) {
      return "Assign a leader.";
    }
    if (!report.activityDate) {
      return "Date is missing.";
    }
    if (didNotOperate) {
      return null;
    }
    if (report.venues.length === 0) {
      return "Add at least one venue.";
    }
    if (!report.venues.some((venue) => venue.isOpenBar)) {
      return "Add at least one open bar.";
    }

    const venueSet = new Set(venuesOptions.map((name) => name.toLowerCase()));
    const openBarAllowedSet = new Set(openBarVenueOptions.map((name) => name.toLowerCase()));

    for (const [index, venue] of report.venues.entries()) {
      const trimmed = venue.venueName.trim();
      if (!trimmed) {
        return "Select a venue from the list.";
      }

      if (!venueSet.has(trimmed.toLowerCase())) {
        return `"${venue.venueName}" is not part of the venues directory.`;
      }

      if (venue.isOpenBar) {
        if (trimmed.toLowerCase() === SELECT_OPEN_BAR_PLACEHOLDER.toLowerCase()) {
          return "Select the open-bar venue.";
        }
        if (openBarAllowedSet.size > 0 && !openBarAllowedSet.has(trimmed.toLowerCase())) {
          return `"${venue.venueName}" cannot be used for the open bar.`;
        }

        const normal = normalizeNumber(venue.normalCount);
        const cocktails = normalizeNumber(venue.cocktailsCount);
        const brunch = normalizeNumber(venue.brunchCount);
        if (openBarMode === "bottomlessBrunch") {
          if (brunch == null) {
            return "Provide Brunch count for the open-bar venue.";
          }
        } else if (openBarMode === "pubCrawl") {
          if (normal == null || cocktails == null) {
            return "Provide Normal and Cocktails counts for the open-bar venue.";
          }
        } else if (normal == null || cocktails == null || brunch == null) {
          return "Provide Normal, Cocktails, and Brunch counts for the open-bar venue.";
        }
      } else {
        const total = normalizeNumber(venue.totalPeople);
        if (total == null) {
          const fallbackVenueName = `Venue ${index}`;
          return `Provide total people for ${venue.venueName || fallbackVenueName}.`;
        }
      }
    }

    return null;
  };
  const handleVenueChange = (index: number, field: EditableVenueField, value: string) => {
    setValidationError(null);
    setPendingChanges(true);
    setFormState((prev) => {
      const nextVenues = prev.venues.map((venue, idx) => {
        if (idx !== index) {
          return venue;
        }
        const updated: EditableVenue = {
          ...venue,
          [field]: value,
        };
        if (field === "venueName") {
          const match = venueDirectory.get(value.trim().toLowerCase());
          updated.venueId = match?.id ?? null;
        }
        return updated;
      });
      if (nextVenues[index]?.isOpenBar) {
        const openBar = nextVenues[index];
        const normalValue = normalizeNumber(openBar.normalCount, 0) ?? 0;
        const cocktailsValue = normalizeNumber(openBar.cocktailsCount, 0) ?? 0;
        const brunchValue = normalizeNumber(openBar.brunchCount, 0) ?? 0;
        const totalForMode = computeOpenBarTotal(normalValue, cocktailsValue, brunchValue, openBarMode);
        nextVenues[index] = {
          ...openBar,
          totalPeople: String(totalForMode),
        };
      }
      return {
        ...prev,
        venues: nextVenues,
      };
    });
  };

  const handleAddVenue = (routeIndex?: number) => {
    setValidationError(null);
    setPendingChanges(true);
    const targetRouteIndex = normalizeRouteIndex(routeIndex, getLastRouteIndex(formState.venues));
    const newVenue = { ...createEmptyVenue(false, targetRouteIndex), venueName: "" };
    const newKey = getVenueKey(newVenue, formState.venues.length);
    setFormState((prev) => {
      const insertAfterIndex = prev.venues.reduce(
        (lastIndex, venue, index) =>
          normalizeRouteIndex(venue.routeIndex, 1) === targetRouteIndex ? index : lastIndex,
        -1,
      );
      const nextVenues =
        insertAfterIndex >= 0
          ? [
              ...prev.venues.slice(0, insertAfterIndex + 1),
              newVenue,
              ...prev.venues.slice(insertAfterIndex + 1),
            ]
          : [...prev.venues, newVenue];
      return {
        ...prev,
        venues: nextVenues,
      };
    });
    setEditableVenueKeys((prev) => {
      const next = new Set(prev);
      next.add(newKey);
      return next;
    });
  };

  const handleAddSplitRoute = () => {
    setValidationError(null);
    setPendingChanges(true);
    const newVenue = { ...createEmptyVenue(true, getNextRouteIndex(formState.venues)), venueName: openBarVenueOptions[0] ?? "" };
    const newKey = getVenueKey(newVenue, formState.venues.length);
    setFormState((prev) => ({
      ...prev,
      venues: [...prev.venues, newVenue],
    }));
    setEditableVenueKeys((prev) => {
      const next = new Set(prev);
      next.add(newKey);
      return next;
    });
  };

  const handleRemoveVenue = (index: number) => {
    const openBarCount = formState.venues.filter((venue) => venue.isOpenBar).length;
    if (formState.venues[index]?.isOpenBar && openBarCount <= 1) {
      return;
    }
    const venueToRemove = formState.venues[index];
    setValidationError(null);
    setPendingChanges(true);
    setFormState((prev) => ({
      ...prev,
      venues: prev.venues.filter((_, idx) => idx !== index),
    }));
    if (venueToRemove) {
      const keyToRemove = getVenueKey(venueToRemove, index);
      setEditableVenueKeys((prev) => {
        const next = new Set(prev);
        next.delete(keyToRemove);
        return next;
      });
    }
  };

  const handleVenueEditToggle = (index: number) => {
    setValidationError(null);
    const venue = formState.venues[index];
    if (!venue) {
      return;
    }
    const key = getVenueKey(venue, index);
    setEditableVenueKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleLeaderChange = (_: SyntheticEvent, value: StaffOption | null) => {
    setValidationError(null);
    setPendingChanges(true);
    setFormState((prev) => ({
      ...prev,
      leaderId: value?.id ?? null,
    }));
  };

  const handleDateChange = (event: ChangeEvent<HTMLInputElement>) => {
    setValidationError(null);
    setPendingChanges(true);
    setFormState((prev) => ({
      ...prev,
      activityDate: event.target.value,
    }));
  };

  const handleNotesChange = (event: ChangeEvent<HTMLInputElement>) => {
    setValidationError(null);
    setPendingChanges(true);
    setFormState((prev) => ({
      ...prev,
      notes: event.target.value,
    }));
  };

  const handlePhotoUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handlePhotoFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = "";
    if (!file || !selectedReportId || photoLimitReached) {
      return;
    }

    setValidationError(null);
    const activeReportId = selectedReportId;
    const productNameForFile = currentCounter?.product?.name ?? null;
    const renamedOriginalFile = new File(
      [file],
      buildNightReportPhotoFileName(formState.activityDate, productNameForFile, file.name),
      { type: file.type, lastModified: file.lastModified },
    );
    let preparedFile: File = renamedOriginalFile;

    try {
      setPreparingPhoto(true);
      preparedFile = await compressImageFile(renamedOriginalFile, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.8,
        maxSizeBytes: 700 * 1024,
      });
    } catch (compressionError) {
      console.error("Failed to compress image before upload", compressionError);
    } finally {
      setPreparingPhoto(false);
    }

    if (photoLimitReached) {
      return;
    }

    dispatch(uploadNightReportPhoto({ reportId: activeReportId, file: preparedFile }));
  };

  const handleViewFullSize = useCallback(
    async (photo: NightReportPhoto, previewUrl?: string, downloadHref?: string) => {
      const openWithSource = (source: string) => {
        setActivePhotoPreview({
          src: source,
          name: photo.originalName,
          capturedAt: photo.capturedAt,
          downloadHref,
        });
      };

      if (previewUrl) {
        openWithSource(previewUrl);
        return;
      }

      if (downloadHref) {
        const hadRequest = requestedPhotoIds.current.has(photo.id);
        if (!hadRequest) {
          requestedPhotoIds.current.add(photo.id);
        }
        try {
          const response = await axiosInstance.get(downloadHref, {
            responseType: "blob",
            withCredentials: true,
            baseURL: undefined,
          });
          const objectUrl = URL.createObjectURL(response.data);
          setPhotoPreviewErrors((prev) => {
            if (!prev[photo.id]) {
              return prev;
            }
            const next = { ...prev };
            delete next[photo.id];
            return next;
          });
          setPhotoPreviews((prev) => {
            const previousUrl = prev[photo.id];
            if (previousUrl) {
              URL.revokeObjectURL(previousUrl);
            }
            return { ...prev, [photo.id]: objectUrl };
          });
          openWithSource(objectUrl);
          return;
        } catch (error) {
          console.error("Failed to fetch full-size night report photo", error);
          if (!hadRequest) {
            requestedPhotoIds.current.delete(photo.id);
          }
          setValidationError("Unable to open this photo preview. Please download the file instead.");
          return;
        }
      }

      setValidationError("Unable to open this photo preview. Please download the file instead.");
    },
    [setValidationError],
  );

  const handleClosePhotoPreview = useCallback(() => {
    setActivePhotoPreview((prev) => {
      if (prev?.src?.startsWith("blob:")) {
        URL.revokeObjectURL(prev.src);
      }
      return null;
    });
  }, []);

  const handleOpenInvoicePreview = useCallback(
    async (file: {
      id: number | null;
      originalName: string;
      driveWebViewLink: string | null;
      mimeType: string | null;
    }) => {
      const downloadUrl = buildFinanceFileDownloadUrl(file.id);
      if (!downloadUrl) {
        setValidationError("Unable to open this invoice preview. Please try again.");
        return;
      }

      try {
        const response = await axiosInstance.get(downloadUrl, {
          responseType: "blob",
          withCredentials: true,
        });
        const objectUrl = URL.createObjectURL(response.data);
        setActivePhotoPreview({
          src: objectUrl,
          name: file.originalName,
          capturedAt: null,
          downloadHref: downloadUrl,
          mimeType: file.mimeType,
        });
      } catch (error) {
        console.error("Failed to fetch finance file preview", error);
        setValidationError("Unable to open this invoice preview. Please try again.");
      }
    },
    [setValidationError],
  );

  const handleDidNotOperateToggle = () => {
    setValidationError(null);
    setPendingChanges(true);
    if (didNotOperate) {
      const restoredVenues =
        previousVenuesRef.current && previousVenuesRef.current.length > 0
          ? previousVenuesRef.current.map((venue) => ({ ...venue }))
          : [createEmptyVenue()];
      const restoredNotes = previousNotesRef.current ?? "";
      const restoredEditableKeys =
        previousEditableVenueKeysRef.current ??
        computeInitialEditableKeys(restoredVenues);
      setFormState((prev) => ({
        ...prev,
        venues: restoredVenues,
        notes: restoredNotes,
      }));
      setDidNotOperate(false);
      setNotesExpanded(Boolean(restoredNotes));
      setEditableVenueKeys(restoredEditableKeys);
      previousVenuesRef.current = null;
      previousNotesRef.current = null;
      return;
    }

    previousVenuesRef.current = formState.venues.map((venue) => ({ ...venue }));
    previousNotesRef.current = formState.notes;
    previousEditableVenueKeysRef.current = new Set(editableVenueKeys);
    setFormState((prev) => ({
      ...prev,
      venues: [],
      notes: DID_NOT_OPERATE_NOTE,
    }));
    setNotesExpanded(true);
    setDidNotOperate(true);
    setEditableVenueKeys(new Set());
      previousEditableVenueKeysRef.current = null;
      previousEditableVenueKeysRef.current = null;
  };

  const handleDeletePhoto = (photoId: number) => {
    if (!selectedReportId) {
      return;
    }
    dispatch(deleteNightReportPhoto({ reportId: selectedReportId, photoId }));
  };

  const createUpdatePayload = useCallback(
    () => ({
      activityDate: formState.activityDate,
      leaderId: formState.leaderId ?? undefined,
      notes: formState.notes || undefined,
      venues: buildVenuePayload(formState, openBarMode, venueDirectory),
    }),
    [formState, openBarMode, venueDirectory],
  );

  const handleSaveVenues = async () => {
    if (!selectedReportId) {
      setValidationError("Select a report to save.");
      return;
    }
    const error = validateForm(formState);
    if (error) {
      setValidationError(error);
      return;
    }
    if (!tryAcquireAsyncOperationLock(reportSaveLockRef)) {
      return;
    }
    setValidationError(null);
    setSaving(true);
    try {
      const payload = createUpdatePayload();
      await dispatch(updateNightReport({ reportId: selectedReportId, payload })).unwrap();
      await dispatch(fetchNightReportById(selectedReportId));
      await dispatch(fetchNightReports());
      setPendingChanges(false);
      setEditableVenueKeys(new Set());
      previousEditableVenueKeysRef.current = null;
    } catch (saveError) {
      const message =
        typeof saveError === "string"
          ? saveError
          : saveError instanceof Error
            ? saveError.message
            : "Failed to save venues.";
      setValidationError(message);
    } finally {
      releaseAsyncOperationLock(reportSaveLockRef);
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    if (
      reportSaveLockRef.current ||
      nightReportUi.saving ||
      nightReportUi.submitting ||
      preparingPhoto ||
      nightReportUi.uploadingPhoto
    ) {
      return;
    }
    if (!selectedReportId) {
      setValidationError("Select a report to submit.");
      return;
    }
    const error = validateForm(formState);
    if (error) {
      setValidationError(error);
      return;
    }
    if (!tryAcquireAsyncOperationLock(reportSaveLockRef)) {
      return;
    }
    setValidationError(null);
    setSaving(true);
    const isAlreadySubmitted = currentStatus === "submitted";
    try {
      const payload = createUpdatePayload();
      await executeNightReportSaveSequence({
        alreadySubmitted: isAlreadySubmitted,
        update: () => dispatch(updateNightReport({ reportId: selectedReportId, payload })).unwrap(),
        submit: () => dispatch(submitNightReport(selectedReportId)).unwrap(),
        refresh: () => dispatch(fetchNightReports()),
      });
      setEditableVenueKeys(new Set());
      previousEditableVenueKeysRef.current = null;
      setActiveReportMode("view");
      setPendingChanges(false);
    } catch (submissionError) {
      const fallbackMessage = isAlreadySubmitted ? "Failed to save report." : "Failed to submit report.";
      const message =
        typeof submissionError === "string"
          ? submissionError
          : submissionError instanceof Error
            ? submissionError.message
            : fallbackMessage;
      setValidationError(message);
    } finally {
      releaseAsyncOperationLock(reportSaveLockRef);
      setSaving(false);
    }
  };

  const reportsLoading = nightReportListState.loading || bootstrapLoading;
  const detailLoading = nightReportDetail.loading;
  const submitting = nightReportUi.submitting;
  const uploadingPhoto = nightReportUi.uploadingPhoto;
  const photoUploadBusy = uploadingPhoto || preparingPhoto;
  const reportSaveBusy = saving || nightReportUi.saving;
  const submitBusy = reportSaveBusy || submitting || photoUploadBusy;
  const currentStatus = nightReportDetail.data?.status ?? "draft";
  const isSubmittedReport = currentStatus === "submitted";
  const submitButtonLabel = isSubmittedReport ? "Save Changes" : "Submit Report";
  const readOnly = activeReportMode !== "edit";
  const inEditMode = activeReportMode === "edit";
  const showDetails = selectedReportId != null && activeReportMode != null;
  const canManageCosts = selectedReportId != null;
  const costPrerequisitesMet = Boolean(costDraft.accountId && costDraft.categoryId && costDraft.vendorId);
  const showReceiptAllocationEditor = splitReceiptMode && !editingCostId;
  const formHasFieldErrors = useMemo(() => {
    if (readOnly || didNotOperate) {
      return false;
    }
    if (formState.venues.length === 0) {
      return true;
    }
    if (!formState.venues.some((venue) => venue.isOpenBar)) {
      return true;
    }
    const venueSet = new Set(venuesOptions.map((name) => name.toLowerCase()));
    const openBarAllowedSet = new Set(openBarVenueOptions.map((name) => name.toLowerCase()));

    return formState.venues.some((venue, index) => {
      const trimmed = venue.venueName.trim();
      if (!trimmed) {
        return true;
      }
      if (venue.isOpenBar) {
        const lowerTrimmed = trimmed.toLowerCase();
        if (
          lowerTrimmed === SELECT_OPEN_BAR_PLACEHOLDER.toLowerCase() ||
          (openBarAllowedSet.size > 0 && !openBarAllowedSet.has(lowerTrimmed))
        ) {
          return true;
        }
        if (!venueSet.has(lowerTrimmed)) {
          return true;
        }
        const normal = normalizeNumber(venue.normalCount);
        const cocktails = normalizeNumber(venue.cocktailsCount);
        const brunch = normalizeNumber(venue.brunchCount);
        if (openBarMode === "bottomlessBrunch") {
          return brunch == null;
        }
        if (openBarMode === "pubCrawl") {
          return normal == null || cocktails == null;
        }
        return normal == null || cocktails == null || brunch == null;
      }
      if (!venueSet.has(trimmed.toLowerCase())) {
        return true;
      }
      const total = normalizeNumber(venue.totalPeople);
      return total == null;
    });
  }, [readOnly, didNotOperate, formState.venues, venuesOptions, openBarVenueOptions, openBarMode]);

  const leaderHasError = useMemo(
    () => !readOnly && !didNotOperate && (!formState.leaderId || !selectedLeaderOption),
    [readOnly, didNotOperate, formState.leaderId, selectedLeaderOption],
  );

  const resetCostDraftState = (activityDate?: string | null, reportId?: number | null) => {
    setCostDraft(createEmptyCostDraft(activityDate));
    setSplitReceiptMode(false);
    setReceiptTotalAmount("");
    setCostAllocations([createEmptyCostAllocationDraft(reportId)]);
  };

  const handleAddCostAllocation = () => {
    setCostAllocations((prev) => [...prev, createEmptyCostAllocationDraft(null)]);
  };

  const handleUpdateCostAllocation = (
    tempKey: string,
    field: keyof Omit<NightReportCostAllocationDraft, "tempKey">,
    value: string | number | null,
  ) => {
    setCostAllocations((prev) =>
      prev.map((allocation) => (allocation.tempKey === tempKey ? { ...allocation, [field]: value } : allocation)),
    );
  };

  const handleAddCostAllocationItem = (allocationTempKey: string) => {
    setCostAllocations((prev) =>
      prev.map((allocation) =>
        allocation.tempKey === allocationTempKey
          ? syncCostAllocationAmount({
              ...allocation,
              items: [...allocation.items, createEmptyCostAllocationItemDraft()],
            })
          : allocation,
      ),
    );
  };

  const handleUpdateCostAllocationItem = (
    allocationTempKey: string,
    itemTempKey: string,
    field: keyof Omit<NightReportCostAllocationItemDraft, "tempKey">,
    value: string,
  ) => {
    setCostAllocations((prev) =>
      prev.map((allocation) =>
        allocation.tempKey === allocationTempKey
          ? {
              ...allocation,
              items: allocation.items.map((item) => (item.tempKey === itemTempKey ? { ...item, [field]: value } : item)),
            }
          : allocation,
      ).map((allocation) => (allocation.tempKey === allocationTempKey ? syncCostAllocationAmount(allocation) : allocation)),
    );
  };

  const handleRemoveCostAllocationItem = (allocationTempKey: string, itemTempKey: string) => {
    setCostAllocations((prev) =>
      prev.map((allocation) => {
        if (allocation.tempKey !== allocationTempKey) {
          return allocation;
        }
        if (allocation.items.length <= 1) {
          return allocation;
        }
        return syncCostAllocationAmount({
          ...allocation,
          items: allocation.items.filter((item) => item.tempKey !== itemTempKey),
        });
      }),
    );
  };

  const handleRemoveCostAllocation = (tempKey: string) => {
    setCostAllocations((prev) => {
      if (prev.length <= 1) {
        return prev;
      }
      return prev.filter((allocation) => allocation.tempKey !== tempKey);
    });
  };

  const buildReceiptGroupAllocations = (rows: NightReportLinkableCost[]) => {
    return rows.map((row) =>
      syncCostAllocationAmount({
        tempKey: generateTempKey(),
        reportId: row.nightReportId ?? null,
        amount: ((Number.isFinite(Number(row.amountMinor)) ? Number(row.amountMinor) : 0) / 100).toFixed(2),
        note: row.receiptAllocationNote ?? "",
        items:
          row.receiptItems.length > 0
            ? row.receiptItems.map((receiptItem) => ({
                tempKey: generateTempKey(),
                description: receiptItem.description ?? "",
                quantity: String(Math.max(1, Math.round(Number(receiptItem.quantity) || 1))),
                amount: ((Number.isFinite(Number(receiptItem.amountMinor)) ? Number(receiptItem.amountMinor) : 0) / 100).toFixed(2),
              }))
            : [
                {
                  tempKey: generateTempKey(),
                  description: row.receiptAllocationNote ?? "",
                  quantity: "1",
                  amount: ((Number.isFinite(Number(row.amountMinor)) ? Number(row.amountMinor) : 0) / 100).toFixed(2),
                },
          ],
      }),
    );
  };

  const openCostModal = () => {
    const activityDate = nightReportDetail.data?.activityDate ?? formState.activityDate;
    if (costInvoicePreviewUrlRef.current) {
      URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
      costInvoicePreviewUrlRef.current = null;
    }
    setEditingCostId(null);
    setEditingReceiptGroupKey(null);
    setAssistedCostSetupOpen(false);
    resetCostDraftState(activityDate, selectedReportId);
    setCostDialogError(null);
    setCostUploadError(null);
    setCostUploadProgress(0);
    setCostModalOpen(true);
  };

  const openEditCostModal = (cost: NightReportCost) => {
    if (costInvoicePreviewUrlRef.current) {
      URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
      costInvoicePreviewUrlRef.current = null;
    }
    setEditingCostId(cost.id);
    setEditingReceiptGroupKey(null);
    setAssistedCostSetupOpen(false);
    setCostDraft(createCostDraftFromExistingCost(cost));
    setSplitReceiptMode(false);
    setReceiptTotalAmount("");
    setCostAllocations([createEmptyCostAllocationDraft(selectedReportId)]);
    setCostDialogError(null);
    setCostUploadError(null);
    setCostUploadProgress(0);
    setCostModalOpen(true);
  };

  const openEditReceiptGroupModal = (group: LinkedCostGroup) => {
    if (!group.receiptGroupKey || group.items.length === 0) {
      return;
    }
    if (costInvoicePreviewUrlRef.current) {
      URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
      costInvoicePreviewUrlRef.current = null;
    }

    const primaryCost = group.items[0].rawCost;
    const reportId = primaryCost.nightReportId ?? selectedReportId;
    if (!reportId) {
      setAvailableCostsError("Unable to load the shared receipt because the report could not be resolved.");
      return;
    }

    setEditingCostId(null);
    setEditingReceiptGroupKey(group.receiptGroupKey);
    setAssistedCostSetupOpen(false);
    setSelectedReportId(reportId);
    setCostDraft(createCostDraftFromExistingCost(primaryCost));
    setSplitReceiptMode(true);
    setReceiptTotalAmount(group.totalAmount.toFixed(2));
    setCostAllocations(
      group.items.map((item) => ({
        tempKey: crypto.randomUUID(),
        reportId: item.rawCost.nightReportId ?? null,
        amount: item.amount.toFixed(2),
        note: item.receiptAllocationNote ?? "",
        items:
          item.rawCost.receiptItems.length > 0
            ? item.rawCost.receiptItems.map((receiptItem) => ({
                tempKey: crypto.randomUUID(),
                description: receiptItem.description ?? "",
                quantity: String(Math.max(1, Math.round(Number(receiptItem.quantity ?? 1)) || 1)),
                amount: ((Number.isFinite(Number(receiptItem.amountMinor)) ? Number(receiptItem.amountMinor) : 0) / 100).toFixed(2),
              }))
            : [
                {
                  tempKey: crypto.randomUUID(),
                  description: item.receiptAllocationNote ?? "",
                  quantity: "1",
                  amount: item.amount.toFixed(2),
                },
              ],
      })).map((allocation) => syncCostAllocationAmount(allocation)),
    );
    setCostDialogError(null);
    setCostUploadError(null);
    setCostUploadProgress(0);
    setCostModalOpen(true);
    void dispatch(fetchNightReportReceiptGroupCosts({ reportId, receiptGroupKey: group.receiptGroupKey }))
      .unwrap()
      .then((rows) => {
        if (rows.length === 0) {
          throw new Error("Shared receipt data could not be loaded.");
        }
        const nextAllocations = buildReceiptGroupAllocations(rows);
        setCostAllocations(
          rows.some((row) => row.nightReportId === reportId)
            ? nextAllocations
            : [
                ...nextAllocations,
                syncCostAllocationAmount({
                  tempKey: generateTempKey(),
                  reportId,
                  amount: "",
                  note: "",
                  items: [createEmptyCostAllocationItemDraft()],
                }),
              ],
        );
      })
      .catch((error) => {
        const message =
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "Shared receipt data could not be loaded.";
        setCostDialogError(message);
      });
  };

  const closeCostModal = () => {
    setCostModalOpen(false);
    setEditingCostId(null);
    setEditingReceiptGroupKey(null);
    setAssistedCostSetupOpen(false);
    if (costInvoicePreviewUrlRef.current) {
      URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
      costInvoicePreviewUrlRef.current = null;
    }
  };

  const renderReceiptAllocationEditor = () => (
    <Card variant="outlined">
      <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
        <Stack spacing={2}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
            <Typography variant="subtitle2" fontWeight={600}>
              Receipt Allocations
            </Typography>
            <IconButton
              size="small"
              onClick={handleAddCostAllocation}
              disabled={costSubmitting || costUploadBusy}
              aria-label="Add allocation line"
            >
              <Add fontSize="small" />
            </IconButton>
          </Stack>
          {costAllocations.map((allocation, index) => (
            <Card key={allocation.tempKey} variant="outlined">
              <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                <Stack spacing={1.5}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="subtitle2" fontWeight={600}>
                      Allocation {index + 1}
                    </Typography>
                    <IconButton
                      size="small"
                      onClick={() => handleRemoveCostAllocation(allocation.tempKey)}
                      disabled={costAllocations.length <= 1 || costSubmitting || costUploadBusy}
                    >
                      <Delete fontSize="small" />
                    </IconButton>
                  </Stack>
                  <Autocomplete<NightReportSummary>
                    options={reports}
                    value={allocation.reportId != null ? reportOptionsById.get(allocation.reportId) ?? null : null}
                    onChange={(_, value) => handleUpdateCostAllocation(allocation.tempKey, "reportId", value?.id ?? null)}
                    getOptionLabel={formatNightReportOptionLabel}
                    isOptionEqualToValue={(option, value) => option.id === value.id}
                    renderOption={(props, option) => (
                      <li {...props} key={option.id}>
                        {formatNightReportOptionLabel(option)}
                      </li>
                    )}
                    renderInput={(params) => <TextField {...params} label="Night Report" fullWidth />}
                    fullWidth
                  />
                  <Box>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} mb={1}>
                      <Typography variant="caption" color="text.secondary">
                        Items
                      </Typography>
                      <IconButton
                        size="small"
                        onClick={() => handleAddCostAllocationItem(allocation.tempKey)}
                        disabled={costSubmitting || costUploadBusy}
                        aria-label="Add item"
                      >
                        <Add fontSize="small" />
                      </IconButton>
                    </Stack>
                    <Stack spacing={1}>
                      {allocation.items.map((item, itemIndex) => (
                        <Box key={item.tempKey}>
                          <Grid container spacing={1} alignItems="center">
                            <Grid size={{ xs: 12, sm: 7 }}>
                              <TextField
                                label={`Item ${itemIndex + 1}`}
                                value={item.description}
                                onChange={(event) =>
                                  handleUpdateCostAllocationItem(allocation.tempKey, item.tempKey, "description", event.target.value)
                                }
                                placeholder="Cake, nachos, etc."
                                fullWidth
                              />
                            </Grid>
                          <Grid size={{ xs: 4, sm: 2 }}>
                            <TextField
                              label="Qty"
                              type="number"
                              inputProps={{ min: 1, step: "1" }}
                              value={item.quantity}
                              onChange={(event) =>
                                handleUpdateCostAllocationItem(allocation.tempKey, item.tempKey, "quantity", event.target.value)
                              }
                              fullWidth
                            />
                          </Grid>
                            <Grid size={{ xs: 6, sm: 2.5 }}>
                            <TextField
                              label="Amount"
                              type="number"
                              inputProps={{ min: 0, step: "0.01" }}
                              value={item.amount}
                              onChange={(event) =>
                                handleUpdateCostAllocationItem(allocation.tempKey, item.tempKey, "amount", event.target.value)
                              }
                              fullWidth
                              />
                            </Grid>
                            <Grid size={{ xs: 2, sm: 0.5 }}>
                            <IconButton
                              size="small"
                              onClick={() => handleRemoveCostAllocationItem(allocation.tempKey, item.tempKey)}
                              disabled={allocation.items.length <= 1 || costSubmitting || costUploadBusy}
                              aria-label="Remove item"
                            >
                              <Delete fontSize="small" />
                            </IconButton>
                          </Grid>
                          </Grid>
                          <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 0.5 }}>
                            <Typography variant="caption" color="text.secondary">
                              Line total: {calculateCostAllocationItemTotal(item).toFixed(2)} {costDraft.currency.trim().toUpperCase()}
                            </Typography>
                          </Box>
                        </Box>
                      ))}
                    </Stack>
                  </Box>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="caption" color="text.secondary">
                      Allocation note
                    </Typography>
                    <Typography variant="caption" fontWeight={600} color="text.primary">
                      {calculateCostAllocationItemsTotal(allocation.items).toFixed(2)} {costDraft.currency.trim().toUpperCase()}
                    </Typography>
                  </Stack>
                  <TextField
                    label="Allocation Note"
                    value={allocation.note}
                    onChange={(event) => handleUpdateCostAllocation(allocation.tempKey, "note", event.target.value)}
                    placeholder="Optional note for this allocation"
                    fullWidth
                  />
                </Stack>
              </CardContent>
            </Card>
          ))}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <Chip
              label={`Current Allocated: ${currentReceiptAllocatedTotal.toFixed(2)} ${costDraft.currency.trim().toUpperCase()}`}
              color="primary"
              variant="outlined"
            />
            <Chip
              label={`Linked Allocated: ${linkedReceiptAllocatedTotal.toFixed(2)} ${costDraft.currency.trim().toUpperCase()}`}
              color="secondary"
              variant="outlined"
            />
            <Chip
              label={`Remaining: ${(
                (Number.isFinite(Number(receiptTotalAmount)) ? Number(receiptTotalAmount) : 0) - allocatedReceiptTotal
              ).toFixed(2)} ${costDraft.currency.trim().toUpperCase()}`}
              color={
                Math.round(allocatedReceiptTotal * 100) ===
                Math.round((Number.isFinite(Number(receiptTotalAmount)) ? Number(receiptTotalAmount) : 0) * 100)
                  ? "success"
                  : "warning"
              }
              variant="outlined"
            />
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );

  const openLinkCostModal = async () => {
    if (!selectedReportId) {
      setValidationError("Select a report first.");
      return;
    }
    setAvailableCostsLoading(true);
    setAvailableCostsError(null);
    setSelectedAvailableCost(null);
    setLinkCostModalOpen(true);
    try {
      const rows = await dispatch(fetchNightReportAvailableCosts(selectedReportId)).unwrap();
      setAvailableCosts(rows);
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to load available costs.";
      setAvailableCostsError(message);
      setAvailableCosts([]);
    } finally {
      setAvailableCostsLoading(false);
    }
  };

  const handleCostInvoiceSelected = async (file: File | null) => {
    if (!file) {
      return;
    }

    setCostUploadBusy(true);
    setCostUploadProgress(0);
    setCostUploadError(null);

    let preparedFile = file;
    if (file.type?.startsWith("image/")) {
      try {
        preparedFile = await compressImageFile(file, {
          maxWidth: 1600,
          maxHeight: 1600,
          quality: 0.8,
          maxSizeBytes: 700 * 1024,
        });
      } catch (compressionError) {
        console.error("Failed to compress invoice before upload", compressionError);
      }
    }

    const localPreviewUrl = isPreviewableInvoiceMimeType(preparedFile.type) ? URL.createObjectURL(preparedFile) : null;
    if (costInvoicePreviewUrlRef.current) {
      URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
      costInvoicePreviewUrlRef.current = null;
    }
    if (localPreviewUrl) {
      costInvoicePreviewUrlRef.current = localPreviewUrl;
    }

    const formData = new FormData();
    formData.append("file", preparedFile);

    try {
      const result = await dispatch(
        uploadFinanceFile({
          formData,
          onUploadProgress: (percent) => setCostUploadProgress(percent),
        }),
      );
      if (uploadFinanceFile.fulfilled.match(result)) {
        setCostDraft((prev) => ({
          ...prev,
          invoiceFileId: result.payload.id,
          invoiceFileName: result.payload.originalName,
          invoicePreviewHref: result.payload.driveWebViewLink,
          invoicePreviewSrc: localPreviewUrl,
          invoiceMimeType: result.payload.mimeType,
          invoiceSizeBytes: result.payload.sizeBytes,
        }));
        return;
      }
      setCostUploadError(result.error.message ?? "Failed to upload invoice.");
    } catch (error) {
      setCostUploadError(resolveErrorMessage(error, "Failed to upload invoice."));
    } finally {
      setCostUploadBusy(false);
      setCostUploadProgress(0);
    }
  };

  const openCostInvoicePicker = (options?: { capture?: boolean }) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = options?.capture ? "image/*" : "image/*,application/pdf";
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.style.top = "-9999px";
    if (options?.capture) {
      input.setAttribute("capture", "environment");
    }

    const cleanup = () => {
      input.removeEventListener("change", handleChange);
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };

    const handleChange = () => {
      const nextFile = input.files?.[0] ?? null;
      void handleCostInvoiceSelected(nextFile);
      cleanup();
    };

    input.addEventListener("change", handleChange, { once: true });
    document.body.appendChild(input);
    input.click();
  };

  const handleSubmitCost = async () => {
    if (!selectedReportId) {
      setValidationError("Select a report first.");
      return;
    }
    if (!costDraft.accountId || !costDraft.categoryId || !costDraft.vendorId) {
      setCostDialogError("Account, category, and vendor are required.");
      return;
    }
    const amountValue = Number(costDraft.amount);
    const receiptTotalValue = Number(receiptTotalAmount);
    if (editingCostId || !splitReceiptMode) {
      if (!Number.isFinite(amountValue) || amountValue <= 0) {
        setCostDialogError("Enter a valid positive amount.");
        return;
      }
    } else {
      if (!Number.isFinite(receiptTotalValue) || receiptTotalValue <= 0) {
        setCostDialogError("Enter a valid positive receipt total.");
        return;
      }
      const invalidAllocation = costAllocations.find((allocation) => {
        const lineAmount = calculateCostAllocationItemsTotal(allocation.items);
        return allocation.reportId == null || !Number.isFinite(lineAmount) || lineAmount <= 0;
      });
      if (invalidAllocation) {
        setCostDialogError("Each allocation line needs a target night report and at least one positive item amount.");
        return;
      }
      const duplicateReportIds = new Set<number>();
      for (const allocation of costAllocations) {
        if (allocation.reportId == null) {
          continue;
        }
        if (duplicateReportIds.has(allocation.reportId)) {
          setCostDialogError("Use one allocation line per night report.");
          return;
        }
        duplicateReportIds.add(allocation.reportId);
      }
      if (Math.round(allocatedReceiptTotal * 100) > Math.round(receiptTotalValue * 100)) {
        setCostDialogError("Allocated total cannot exceed the receipt total.");
        return;
      }
    }
    setCostDialogError(null);
    setCostSubmitting(true);
    try {
      if (editingReceiptGroupKey) {
        await dispatch(
          updateNightReportReceiptAllocations({
            reportId: selectedReportId,
            receiptGroupKey: editingReceiptGroupKey,
            payload: {
              date: costDraft.date,
              accountId: Number(costDraft.accountId),
              categoryId: Number(costDraft.categoryId),
              counterpartyId: Number(costDraft.vendorId),
              currency: costDraft.currency.trim().toUpperCase(),
              receiptTotalMinor: Math.round(receiptTotalValue * 100),
              paymentMethod: costDraft.paymentMethod.trim() || null,
              status: "paid",
              description: costDraft.description.trim() || null,
              invoiceFileId: costDraft.invoiceFileId,
              lines: costAllocations.map((allocation) => ({
                reportId: allocation.reportId as number,
                amountMinor: Math.round(calculateCostAllocationItemsTotal(allocation.items) * 100),
                receiptAllocationNote: allocation.note.trim() || null,
                receiptItems: allocation.items.map((item) => ({
                  description: item.description.trim() || null,
                  quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
                  amountMinor: Math.round(Number(item.amount) * 100),
                })),
              })),
            },
          }),
        ).unwrap();
        await dispatch(fetchNightReportById(selectedReportId)).unwrap();
        await dispatch(fetchNightReports()).unwrap();
      } else if (editingCostId) {
        await dispatch(
          updateFinanceTransaction({
            id: editingCostId,
            changes: {
              date: costDraft.date,
              accountId: Number(costDraft.accountId),
              categoryId: Number(costDraft.categoryId),
              counterpartyType: "vendor",
              counterpartyId: Number(costDraft.vendorId),
              currency: costDraft.currency.trim().toUpperCase(),
              amountMinor: Math.round(amountValue * 100),
              paymentMethod: costDraft.paymentMethod.trim() || null,
              status: "paid",
              description: costDraft.description.trim() || null,
              invoiceFileId: costDraft.invoiceFileId,
            },
          }),
        ).unwrap();
        await dispatch(fetchNightReportById(selectedReportId)).unwrap();
      } else if (splitReceiptMode) {
        await dispatch(
          createNightReportReceiptAllocations({
            reportId: selectedReportId,
            payload: {
              date: costDraft.date,
              accountId: Number(costDraft.accountId),
              categoryId: Number(costDraft.categoryId),
              counterpartyId: Number(costDraft.vendorId),
              currency: costDraft.currency.trim().toUpperCase(),
              receiptTotalMinor: Math.round(receiptTotalValue * 100),
              paymentMethod: costDraft.paymentMethod.trim() || null,
              status: "paid",
              description: costDraft.description.trim() || null,
              invoiceFileId: costDraft.invoiceFileId,
              lines: costAllocations.map((allocation) => ({
                reportId: allocation.reportId as number,
                amountMinor: Math.round(calculateCostAllocationItemsTotal(allocation.items) * 100),
                receiptAllocationNote: allocation.note.trim() || null,
                receiptItems: allocation.items.map((item) => ({
                  description: item.description.trim() || null,
                  quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
                  amountMinor: Math.round(Number(item.amount) * 100),
                })),
              })),
            },
          }),
        ).unwrap();
        await dispatch(fetchNightReportById(selectedReportId)).unwrap();
        await dispatch(fetchNightReports()).unwrap();
      } else {
        await dispatch(
          createNightReportCost({
            reportId: selectedReportId,
            payload: {
              date: costDraft.date,
              accountId: Number(costDraft.accountId),
              categoryId: Number(costDraft.categoryId),
              counterpartyId: Number(costDraft.vendorId),
              currency: costDraft.currency.trim().toUpperCase(),
              amountMinor: Math.round(amountValue * 100),
              paymentMethod: costDraft.paymentMethod.trim() || null,
              status: "paid",
              description: costDraft.description.trim() || null,
              invoiceFileId: costDraft.invoiceFileId,
            },
          }),
        ).unwrap();
      }
      setCostModalOpen(false);
      setEditingCostId(null);
      setEditingReceiptGroupKey(null);
      if (costInvoicePreviewUrlRef.current) {
        URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
        costInvoicePreviewUrlRef.current = null;
      }
      resetCostDraftState(nightReportDetail.data?.activityDate ?? formState.activityDate, selectedReportId);
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : editingReceiptGroupKey
              ? "Failed to update shared receipt."
              : editingCostId
              ? "Failed to update cost."
              : "Failed to create cost.";
      setCostDialogError(message);
    } finally {
      setCostSubmitting(false);
    }
  };

  const handleLinkExistingCost = async () => {
    if (!selectedReportId || !selectedAvailableCost) {
      return;
    }
    if (selectedAvailableCost.receiptGroupKey) {
      let sharedRows = availableCosts.filter(
        (cost) => cost.receiptGroupKey === selectedAvailableCost.receiptGroupKey,
      );
      try {
        const fetchedRows = await dispatch(
          fetchNightReportReceiptGroupCosts({
            reportId: selectedReportId,
            receiptGroupKey: selectedAvailableCost.receiptGroupKey,
          }),
        ).unwrap();
        if (fetchedRows.length > 0) {
          sharedRows = fetchedRows;
        }
      } catch (error) {
        console.warn("Failed to load shared receipt group details", error);
      }
      if (sharedRows.length === 0) {
        setAvailableCostsError("Shared receipt data could not be loaded.");
        return;
      }
      const primaryRow = sharedRows[0];
      const existingReportIds = new Set(sharedRows.map((cost) => cost.nightReportId).filter((id): id is number => id != null));
      const nextAllocations = buildReceiptGroupAllocations(sharedRows);

      if (!existingReportIds.has(selectedReportId)) {
        nextAllocations.push(
          syncCostAllocationAmount({
            tempKey: generateTempKey(),
            reportId: selectedReportId,
            amount: "",
            note: "",
            items: [createEmptyCostAllocationItemDraft()],
          }),
        );
      }

      setLinkCostModalOpen(false);
      setEditingCostId(null);
      setEditingReceiptGroupKey(selectedAvailableCost.receiptGroupKey);
      setAssistedCostSetupOpen(false);
      setCostDraft({
        ...createEmptyCostDraft(selectedAvailableCost.date),
        date: selectedAvailableCost.date,
        accountId: selectedAvailableCost.accountId != null ? String(selectedAvailableCost.accountId) : "",
        categoryId: selectedAvailableCost.categoryId != null ? String(selectedAvailableCost.categoryId) : "",
        vendorId: selectedAvailableCost.vendorId != null ? String(selectedAvailableCost.vendorId) : "",
        currency: (selectedAvailableCost.currency ?? "PLN").trim().toUpperCase(),
        amount: ((selectedAvailableCost.amountMinor ?? 0) / 100).toFixed(2),
        paymentMethod: selectedAvailableCost.paymentMethod ?? "",
        description: selectedAvailableCost.description ?? "",
        invoiceFileId: selectedAvailableCost.invoiceFileId ?? null,
        invoiceFileName: selectedAvailableCost.invoiceFile?.originalName ?? "",
        invoicePreviewHref: selectedAvailableCost.invoiceFile?.driveWebViewLink ?? null,
        invoicePreviewSrc: null,
        invoiceMimeType: selectedAvailableCost.invoiceFile?.mimeType ?? null,
        invoiceSizeBytes: selectedAvailableCost.invoiceFile?.sizeBytes ?? null,
      });
      setSplitReceiptMode(true);
      setReceiptTotalAmount(((selectedAvailableCost.receiptTotalMinor ?? primaryRow.receiptTotalMinor ?? 0) / 100).toFixed(2));
      setCostAllocations(nextAllocations);
      setCostDialogError(null);
      setCostUploadError(null);
      setCostUploadProgress(0);
      setCostModalOpen(true);
      return;
    }
    setAvailableCostsError(null);
    setCostSubmitting(true);
    try {
      await dispatch(
        linkNightReportCost({
          reportId: selectedReportId,
          transactionId: selectedAvailableCost.id,
        }),
      ).unwrap();
      setLinkCostModalOpen(false);
      setAvailableCosts([]);
      setSelectedAvailableCost(null);
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to link existing cost.";
      setAvailableCostsError(message);
    } finally {
      setCostSubmitting(false);
    }
  };

  const openMoveCostModal = (transactionId: number) => {
    setSelectedMoveCostId(transactionId);
    setSelectedMoveTargetReport(null);
    setCostDialogError(null);
    setMoveCostModalOpen(true);
  };

  const handleMoveCost = async () => {
    if (!selectedReportId) {
      setValidationError("Select a report first.");
      return;
    }
    if (!selectedMoveCostId || !selectedMoveTargetReport) {
      setCostDialogError("Select the target night report.");
      return;
    }
    setCostDialogError(null);
    setValidationError(null);
    setCostSubmitting(true);
    try {
      await axiosInstance.post(
        `/nightReports/${selectedMoveTargetReport.id}/costs/${selectedMoveCostId}/link`,
        null,
        { withCredentials: true },
      );
      setMoveCostModalOpen(false);
      setSelectedMoveCostId(null);
      setSelectedMoveTargetReport(null);
      await dispatch(fetchNightReportById(selectedReportId));
      await dispatch(fetchNightReports());
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to move cost.";
      setCostDialogError(message);
    } finally {
      setCostSubmitting(false);
    }
  };

  const handleDeleteCost = async (transactionId: number) => {
    if (!selectedReportId) {
      setValidationError("Select a report first.");
      return;
    }
    const targetCost = costs.find((cost) => cost.id === transactionId) ?? null;
    const isLastInvoiceReference =
      Boolean(targetCost?.invoiceFileId) && (targetCost?.invoiceReferenceCount ?? 0) <= 1;
    const deleteMessage = isLastInvoiceReference
      ? "Delete this cost permanently?\n\nThis is the last cost linked to its invoice, so the invoice file will also be deleted from OmniLodge and Google Drive."
      : "Delete this cost permanently?";
    const confirmed = window.confirm(deleteMessage);
    if (!confirmed) {
      return;
    }
    setValidationError(null);
    setCostSubmitting(true);
    try {
      await dispatch(
        deleteNightReportCost({
          reportId: selectedReportId,
          transactionId,
        }),
      ).unwrap();
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to delete cost.";
      setValidationError(message);
    } finally {
      setCostSubmitting(false);
    }
  };

  const handleDeleteReceiptGroup = async (receiptGroupKey: string) => {
    if (!selectedReportId) {
      setValidationError("Select a report first.");
      return;
    }
    setValidationError(null);
    setCostSubmitting(true);
    try {
      await dispatch(
        deleteNightReportReceiptAllocations({
          reportId: selectedReportId,
          receiptGroupKey,
        }),
      ).unwrap();
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to delete shared receipt.";
      setValidationError(message);
    } finally {
      setCostSubmitting(false);
      setReceiptGroupDeleteTarget(null);
    }
  };

  const handleDeleteReceiptGroupAllocationsForCurrentReport = async (group: LinkedCostGroup) => {
    if (!selectedReportId) {
      setValidationError("Select a report first.");
      return;
    }
    const currentReportItems = group.items.filter((item) => item.rawCost.nightReportId === selectedReportId);
    if (currentReportItems.length === 0) {
      setValidationError("No allocations from the current night report were found in this shared receipt.");
      return;
    }

    setValidationError(null);
    setCostSubmitting(true);
    try {
      await dispatch(
        deleteNightReportReceiptAllocationsForReport({
          reportId: selectedReportId,
          receiptGroupKey: group.receiptGroupKey ?? "",
          targetReportId: selectedReportId,
        }),
      ).unwrap();
      const refreshedRows = await dispatch(
        fetchNightReportReceiptGroupCosts({
          reportId: selectedReportId,
          receiptGroupKey: group.receiptGroupKey ?? "",
        }),
      ).unwrap();
      if (refreshedRows.length > 0) {
        setCostAllocations(buildReceiptGroupAllocations(refreshedRows));
        setEditingReceiptGroupKey(group.receiptGroupKey ?? null);
      } else {
        setCostAllocations([createEmptyCostAllocationDraft(selectedReportId)]);
      }
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to delete allocations for this report.";
      setValidationError(message);
    } finally {
      setCostSubmitting(false);
      setReceiptGroupDeleteTarget(null);
    }
  };

  const handleConfirmNoExtraCost = async () => {
    if (!selectedReportId) {
      return;
    }
    try {
      await dispatch(confirmNightReportNoExtraCost(selectedReportId)).unwrap();
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to confirm no extra cost.";
      setValidationError(message);
    }
  };

  const handleClearNoExtraCost = async () => {
    if (!selectedReportId) {
      return;
    }
    try {
      await dispatch(clearNightReportNoExtraCost(selectedReportId)).unwrap();
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Failed to clear no extra cost confirmation.";
      setValidationError(message);
    }
  };

  const renderCostReconciliationPanel = () => {
    if (!costReconciliation || !costReconciliation.required) {
      return null;
    }
    const resolutionCopy =
      costReconciliation.resolution === "linked_costs"
        ? `Resolved by ${costReconciliation.linkedCostCount} linked cost${costReconciliation.linkedCostCount === 1 ? "" : "s"}.`
        : costReconciliation.resolution === "no_extra_cost_confirmed"
          ? `Resolved by explicit no extra cost confirmation${costReconciliation.noExtraCostConfirmedBy?.fullName ? ` from ${costReconciliation.noExtraCostConfirmedBy.fullName}` : ""}.`
          : "This product requires cost reconciliation before submission.";
    const severity: "warning" | "success" = costReconciliation.resolution === "unresolved" ? "warning" : "success";
    return (
      <Alert
        severity={severity}
        action={
          costReconciliation.noExtraCostConfirmed ? (
            <Button size="small" variant="outlined" onClick={handleClearNoExtraCost}>
              Clear No Extra Cost
            </Button>
          ) : (
            <Button
              size="small"
              variant="outlined"
              onClick={handleConfirmNoExtraCost}
              disabled={costReconciliation.linkedCostCount > 0}
            >
              Confirm No Extra Cost
            </Button>
          )
        }
      >
        <Stack spacing={0.5}>
          <Typography variant="body2" fontWeight={600}>
            Cost Reconciliation
          </Typography>
          <Typography variant="body2">{resolutionCopy}</Typography>
        </Stack>
      </Alert>
    );
  };

  const renderFinanceSummaryTiles = () => {
    const linkedCostItems: LinkedCostGroupItem[] = costs.map((cost) => ({
      id: cost.id,
      linkOrigin: cost.linkOrigin,
      label: cost.vendorName?.trim() || cost.description?.trim() || "Night report cost",
      metadata: [
        dayjs(cost.date).format("MMM D, YYYY"),
        cost.categoryName,
        cost.productName,
        cost.paymentMethod,
      ]
        .filter(Boolean)
        .map((part) => String(part)),
      description: cost.description?.trim() || null,
      amount: Number((cost.amountMinor ?? 0) / 100),
      currency: (cost.currency ?? financeSummary.costCurrency).trim().toUpperCase(),
      receiptGroupKey: cost.receiptGroupKey ?? null,
      receiptTotalAmount:
        cost.receiptTotalMinor != null && Number.isFinite(Number(cost.receiptTotalMinor))
          ? Number(cost.receiptTotalMinor) / 100
          : null,
      receiptCurrency: (cost.receiptCurrency ?? cost.currency ?? financeSummary.costCurrency).trim().toUpperCase(),
      receiptAllocationNote: cost.receiptAllocationNote?.trim() || null,
      invoiceHref: cost.invoiceFile?.driveWebViewLink ?? null,
      invoiceName: cost.invoiceFile?.originalName ?? null,
      rawCost: cost,
    }));
    const linkedCostGroups = Array.from(
      linkedCostItems
        .reduce<Map<string, LinkedCostGroup>>((groups, item) => {
          const key = item.receiptGroupKey ?? `single-${item.id}`;
          const existing = groups.get(key);
          if (existing) {
            existing.items.push(item);
            existing.totalAmount += item.amount;
            if (!existing.invoiceHref && item.invoiceHref) {
              existing.invoiceHref = item.invoiceHref;
            }
            if (!existing.invoiceName && item.invoiceName) {
              existing.invoiceName = item.invoiceName;
            }
            return groups;
          }

          groups.set(key, {
            key,
            receiptGroupKey: item.receiptGroupKey,
            title: item.receiptGroupKey ? item.rawCost.vendorName?.trim() || item.label : item.label,
            subtitle: item.receiptGroupKey
              ? item.label
              : item.metadata.length > 0
                ? item.metadata.join(" - ")
                : null,
            totalAmount: item.receiptGroupKey && item.receiptTotalAmount != null ? item.receiptTotalAmount : item.amount,
            totalCurrency: item.receiptGroupKey ? item.receiptCurrency : item.currency,
            invoiceHref: item.invoiceHref,
            invoiceName: item.invoiceName,
            items: [item],
          });
          return groups;
        }, new Map())
        .values(),
    );

    const openBarItems = financeSummary.costItems.filter((item) => item.kind === "open_bar");
    const staffPayoutItems = financeSummary.costItems.filter((item) => item.kind === "staff_payout");
    const openBarTotal = openBarItems.reduce((sum, item) => sum + item.amount, 0);
    const staffPayoutTotal = staffPayoutItems.reduce((sum, item) => sum + item.amount, 0);
    const bookingRevenueTotal = financeSummary.revenueItems.reduce((sum, item) => sum + item.amount, 0);

    const venueCommissionItems = (nightReportDetail.data?.venues ?? [])
      .filter(
        (venue) =>
          venue.compensationType === "commission" &&
          venue.compensationDirection === "receivable" &&
          venue.payoutAmount != null &&
          Number.isFinite(Number(venue.payoutAmount)),
      )
      .map((venue, index) => ({
        id: `venue-commission-${venue.id ?? index}`,
        label: venue.venueName || `Venue ${index + 1}`,
        subtitle: [
          venue.rateApplied != null
            ? `Rate ${formatCurrencyLabel(Number(venue.rateApplied), venue.currencyCode ?? financeSummary.revenueCurrency)}${venue.rateUnit === "per_person" ? "/person" : venue.rateUnit === "flat" ? " flat" : ""}`
            : null,
          typeof venue.totalPeople === "number" ? `${venue.totalPeople} people` : null,
        ]
          .filter(Boolean)
          .join(" • "),
        amount: Number(venue.payoutAmount),
        currency: (venue.currencyCode ?? financeSummary.revenueCurrency).toUpperCase(),
      }));

    const venueCommissionTotal = venueCommissionItems.reduce((sum, item) => sum + item.amount, 0);
    const revenueDisplayTotal = Number((bookingRevenueTotal + venueCommissionTotal).toFixed(2));
    const earningsDisplayTotal = Number((revenueDisplayTotal - financeSummary.totalCostAmount).toFixed(2));

    const summaryItemCardSx = {
      p: 1.25,
      border: 1,
      borderColor: "divider",
      borderRadius: 1.5,
      backgroundColor: (muiTheme: any) => alpha(muiTheme.palette.primary.light, 0.04),
    };

    const renderSimpleAccordion = (
      title: string,
      count: number,
      singularLabel: string,
      totalAmount: number,
      totalCurrency: string,
      items: Array<{ id: string | number; label: string; subtitle?: string | null; amount: number; currency: string }>,
    ) => {
      if (items.length === 0) {
        return null;
      }

      return (
        <Accordion
          disableGutters
          elevation={0}
          sx={{ mt: 0.5, border: 1, borderColor: "divider", borderRadius: 1, "&:before": { display: "none" } }}
        >
          <AccordionSummary
            expandIcon={<ExpandMore />}
            sx={{ px: 1.5, minHeight: 44, "& .MuiAccordionSummary-content": { my: 0.75 } }}
          >
            <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center" width="100%">
              <Typography variant="body2" fontWeight={700}>
                {title}
              </Typography>
              <Typography variant="caption" color="text.secondary" textAlign="center">
                {count} {singularLabel}
                {count === 1 ? "" : "s"} • {formatCurrencyLabel(totalAmount, totalCurrency)}
              </Typography>
            </Stack>
          </AccordionSummary>
          <AccordionDetails sx={{ pt: 0, px: 1.5, pb: 1.5 }}>
            <Stack spacing={1}>
              {items.map((item) => (
                <Box key={item.id} sx={summaryItemCardSx}>
                  <Stack
                    direction={isMobile ? "column" : "row"}
                    spacing={1}
                    justifyContent="space-between"
                    alignItems={isMobile ? "stretch" : "flex-start"}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography variant="body2" fontWeight={700} sx={{ wordBreak: "break-word" }}>
                        {item.label}
                      </Typography>
                      {item.subtitle ? (
                        <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-word" }}>
                          {item.subtitle}
                        </Typography>
                      ) : null}
                    </Box>
                    <Typography variant="body2" fontWeight={700} whiteSpace="nowrap" textAlign={isMobile ? "left" : "right"}>
                      {formatCurrencyLabel(item.amount, item.currency)}
                    </Typography>
                  </Stack>
                </Box>
              ))}
            </Stack>
          </AccordionDetails>
        </Accordion>
      );
    };

    return (
      <Grid container spacing={1.5}>
        <Grid size={{ xs: 12, md: 4 }}>
          <Card variant="outlined">
            <CardContent sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
              <Typography variant="overline" color="text.secondary" textAlign="center">
                Costs
              </Typography>
              <Typography variant="h6" fontWeight={700} textAlign="center">
                {formatCurrencyLabel(financeSummary.totalCostAmount, financeSummary.costCurrency)}
              </Typography>
              {linkedCostItems.length > 0 ? (
                <Accordion
                  disableGutters
                  elevation={0}
                  sx={{ mt: 0.5, border: 1, borderColor: "divider", borderRadius: 1, "&:before": { display: "none" } }}
                >
                  <AccordionSummary
                    expandIcon={<ExpandMore />}
                    sx={{ px: 1.5, minHeight: 44, "& .MuiAccordionSummary-content": { my: 0.75 } }}
                  >
                    <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center" width="100%">
                      <Typography variant="body2" fontWeight={700}>
                        Linked Costs
                      </Typography>
                      <Typography variant="caption" color="text.secondary" textAlign="center">
                        {linkedCostItems.length} item{linkedCostItems.length === 1 ? "" : "s"} - {formatCurrencyLabel(financeSummary.linkedCostAmount, financeSummary.costCurrency)}
                      </Typography>
                    </Stack>
                  </AccordionSummary>
                  <AccordionDetails sx={{ pt: 0, px: 1.5, pb: 1.5 }}>
                    <Stack spacing={1}>
                      {linkedCostGroups.map((group) => (
                        <Box key={group.key} sx={summaryItemCardSx}>
                          <Stack spacing={1.25}>
                            {group.receiptGroupKey ? (
                              <>
                                <Stack
                                  direction={isMobile ? "column" : "row"}
                                  spacing={1}
                                  justifyContent="space-between"
                                  alignItems={isMobile ? "stretch" : "flex-start"}
                                >
                                  <Box sx={{ minWidth: 0, flex: 1 }}>
                                    <Typography variant="body2" fontWeight={700} sx={{ wordBreak: "break-word" }}>
                                      {group.title}
                                    </Typography>
                                    {group.subtitle ? (
                                      <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-word" }}>
                                        {group.subtitle}
                                      </Typography>
                                    ) : null}
                                  </Box>
                                  <Stack
                                    direction={isMobile ? "row" : "column"}
                                    spacing={0.5}
                                    alignItems={isMobile ? "center" : "flex-end"}
                                    sx={{
                                      width: isMobile ? "100%" : "auto",
                                      justifyContent: isMobile ? "space-between" : "flex-start",
                                    }}
                                  >
                                    <Typography variant="body2" fontWeight={700} whiteSpace="nowrap">
                                      {formatCurrencyLabel(group.totalAmount, group.totalCurrency)}
                                    </Typography>
                                    <Stack direction="row" spacing={0.25} justifyContent={isMobile ? "flex-end" : "flex-start"}>
                                      {group.invoiceHref ? (
                                        <Tooltip title="Open invoice">
                                          <span>
                                            <IconButton
                                              size="small"
                                              color="inherit"
                                              onClick={() =>
                                                handleOpenInvoicePreview({
                                                  id: group.items[0]?.rawCost.invoiceFileId ?? null,
                                                  originalName: group.invoiceName ?? group.title,
                                                  driveWebViewLink: group.invoiceHref,
                                                  mimeType: group.items[0]?.rawCost.invoiceFile?.mimeType ?? null,
                                                })
                                              }
                                            >
                                              <InsertDriveFile fontSize="small" />
                                            </IconButton>
                                          </span>
                                        </Tooltip>
                                      ) : null}
                                      {group.receiptGroupKey && canManageCosts ? (
                                        <Tooltip title="Edit shared receipt">
                                          <span>
                                            <IconButton
                                              size="small"
                                              color="inherit"
                                              disabled={costSubmitting}
                                              onClick={() => openEditReceiptGroupModal(group)}
                                            >
                                              <Edit fontSize="small" />
                                            </IconButton>
                                          </span>
                                        </Tooltip>
                                      ) : null}
                                      {group.receiptGroupKey && canManageCosts ? (
                                        <Tooltip title="Delete shared receipt">
                                          <span>
                                            <IconButton
                                              size="small"
                                              color="error"
                                              disabled={costSubmitting}
                                              onClick={() => setReceiptGroupDeleteTarget(group)}
                                            >
                                              <Delete fontSize="small" />
                                            </IconButton>
                                          </span>
                                        </Tooltip>
                                      ) : null}
                                    </Stack>
                                  </Stack>
                                </Stack>
                                <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                                  <Chip size="small" variant="outlined" color="primary" label="Shared Receipt" />
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`${group.items.length} allocation${group.items.length === 1 ? "" : "s"}`}
                                  />
                                </Stack>
                              </>
                            ) : null}
                            <Stack spacing={0.75}>
                              {group.items.map((item) => (
                                <Box
                                  key={item.id}
                                  sx={{
                                    p: 1,
                                    borderRadius: 1.25,
                                    border: 1,
                                    borderColor: "divider",
                                    backgroundColor: (muiTheme) => alpha(muiTheme.palette.common.white, 0.55),
                                  }}
                                >
                                  <Stack spacing={0.75}>
                                    <Stack
                                      direction={isMobile ? "column" : "row"}
                                      spacing={1}
                                      justifyContent="space-between"
                                      alignItems={isMobile ? "stretch" : "flex-start"}
                                    >
                                      <Box sx={{ minWidth: 0, flex: 1 }}>
                                        <Typography variant="body2" fontWeight={700} sx={{ wordBreak: "break-word" }}>
                                          {group.receiptGroupKey
                                            ? item.rawCost.productName?.trim() || item.rawCost.categoryName?.trim() || "Receipt allocation"
                                            : item.label}
                                        </Typography>
                                      </Box>
                                      <Stack
                                        direction={isMobile ? "row" : "column"}
                                        spacing={0.5}
                                        alignItems={isMobile ? "center" : "flex-end"}
                                        sx={{
                                          width: isMobile ? "100%" : "auto",
                                          justifyContent: isMobile ? "space-between" : "flex-start",
                                        }}
                                      >
                                        <Typography variant="body2" fontWeight={700} whiteSpace="nowrap">
                                          {formatCurrencyLabel(item.amount, item.currency)}
                                        </Typography>
                                        <Stack direction="row" spacing={0.25} justifyContent={isMobile ? "flex-end" : "flex-start"}>
                                          {!group.receiptGroupKey && item.invoiceHref ? (
                                            <Tooltip title="Open invoice">
                                              <span>
                                                <IconButton
                                                  size="small"
                                                  color="inherit"
                                                  onClick={() =>
                                                    handleOpenInvoicePreview({
                                                      id: item.rawCost.invoiceFileId,
                                                      originalName: item.invoiceName ?? item.label,
                                                      driveWebViewLink: item.invoiceHref,
                                                      mimeType: item.rawCost.invoiceFile?.mimeType ?? null,
                                                    })
                                                  }
                                                >
                                                  <InsertDriveFile fontSize="small" />
                                                </IconButton>
                                              </span>
                                            </Tooltip>
                                          ) : null}
                                          {!group.receiptGroupKey && canManageCosts ? (
                                            <Tooltip title="Edit cost">
                                              <span>
                                                <IconButton
                                                  size="small"
                                                  color="inherit"
                                                  disabled={costSubmitting}
                                                  onClick={() => openEditCostModal(item.rawCost)}
                                                >
                                                  <Edit fontSize="small" />
                                                </IconButton>
                                              </span>
                                            </Tooltip>
                                          ) : null}
                                          {!group.receiptGroupKey && canManageCosts ? (
                                            <Tooltip title="Move cost">
                                              <span>
                                                <IconButton
                                                  size="small"
                                                  color="primary"
                                                  disabled={costSubmitting || moveCostTargetReports.length === 0}
                                                  onClick={() => openMoveCostModal(item.id)}
                                                >
                                                  <SwapHoriz fontSize="small" />
                                                </IconButton>
                                              </span>
                                            </Tooltip>
                                          ) : null}
                                          {!group.receiptGroupKey && canManageCosts ? (
                                            <Tooltip title="Delete cost">
                                              <span>
                                                <IconButton
                                                  size="small"
                                                  color="error"
                                                  disabled={costSubmitting}
                                                  onClick={() => handleDeleteCost(item.id)}
                                                >
                                                  <Delete fontSize="small" />
                                                </IconButton>
                                              </span>
                                            </Tooltip>
                                          ) : null}
                                        </Stack>
                                      </Stack>
                                    </Stack>
                                    {item.metadata.length > 0 ? (
                                      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                                        {item.metadata.map((meta) => (
                                          <Chip key={`${item.id}-${meta}`} size="small" variant="outlined" label={meta} />
                                        ))}
                                      </Stack>
                                    ) : null}
                                    {group.receiptGroupKey && item.receiptAllocationNote ? (
                                      <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-word" }}>
                                        {item.receiptAllocationNote}
                                      </Typography>
                                    ) : null}
                                    {!group.receiptGroupKey && item.description ? (
                                      <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-word" }}>
                                        {item.description}
                                      </Typography>
                                    ) : null}
                                  </Stack>
                                </Box>
                              ))}
                            </Stack>
                          </Stack>
                        </Box>
                      ))}
                    </Stack>
                  </AccordionDetails>
                </Accordion>
              ) : null}
              {renderSimpleAccordion("Open Bar", openBarItems.length, "item", openBarTotal, financeSummary.costCurrency, openBarItems)}
              {renderSimpleAccordion("Staff Payments", staffPayoutItems.length, "item", staffPayoutTotal, financeSummary.costCurrency, staffPayoutItems)}
            </CardContent>
          </Card>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <Card variant="outlined">
            <CardContent sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
              <Typography variant="overline" color="text.secondary" textAlign="center">
                Revenue
              </Typography>
              <Typography variant="h6" fontWeight={700} textAlign="center">
                {formatCurrencyLabel(revenueDisplayTotal, financeSummary.revenueCurrency)}
              </Typography>
              {renderSimpleAccordion(
                "Bookings",
                financeSummary.revenueItems.length,
                "booking",
                bookingRevenueTotal,
                financeSummary.revenueCurrency,
                financeSummary.revenueItems,
              )}
              {renderSimpleAccordion(
                "Venue Commission",
                venueCommissionItems.length,
                "venue",
                venueCommissionTotal,
                financeSummary.revenueCurrency,
                venueCommissionItems,
              )}
            </CardContent>
          </Card>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <Card variant="outlined">
            <CardContent sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
              <Typography variant="overline" color="text.secondary" textAlign="center">
                Earnings
              </Typography>
              <Typography variant="h6" fontWeight={700} textAlign="center">
                {formatCurrencyLabel(earningsDisplayTotal, financeSummary.earningsCurrency)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Revenue minus costs
              </Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    );
  };

  const renderReportDetails = () => {
    if (readOnly) {
      type DisplayVenue = {
        key: string;
        routeIndex: number;
        name: string;
        totalPeople: number | null;
        isOpenBar: boolean;
        normalCount: number | null;
        cocktailsCount: number | null;
        brunchCount: number | null;
      };

      const detailVenues = nightReportDetail.data?.venues ?? [];
      const detailVenuesForDisplay: DisplayVenue[] = detailVenues.map((venue, index) => ({
        key: `detail-${venue.id ?? index}`,
        routeIndex: normalizeRouteIndex((venue as { routeIndex?: number | null }).routeIndex, 1),
        name: venue.venueName || (venue.isOpenBar ? "Open Bar" : `Venue ${index + 1}`),
        totalPeople: typeof venue.totalPeople === "number" ? venue.totalPeople : null,
        isOpenBar: Boolean(venue.isOpenBar),
        normalCount: typeof venue.normalCount === "number" ? venue.normalCount : null,
        cocktailsCount: typeof venue.cocktailsCount === "number" ? venue.cocktailsCount : null,
        brunchCount: typeof venue.brunchCount === "number" ? venue.brunchCount : null,
      }));

      const fallbackVenues: DisplayVenue[] = formState.venues.map((venue, index) => {
        const isOpenBar = venue.isOpenBar;
        const venueName = venue.venueName?.trim() || (isOpenBar ? "Open Bar" : `Venue ${index + 1}`);
        const totalValue = normalizeNumber(venue.totalPeople, isOpenBar ? 0 : null);
        const normalValue = normalizeNumber(venue.normalCount);
        const cocktailsValue = normalizeNumber(venue.cocktailsCount);
        const brunchValue = normalizeNumber(venue.brunchCount);
        return {
          key: `fallback-${index}`,
          routeIndex: normalizeRouteIndex(venue.routeIndex, 1),
          name: venueName,
          totalPeople: typeof totalValue === "number" ? totalValue : null,
          isOpenBar,
          normalCount: typeof normalValue === "number" ? normalValue : null,
          cocktailsCount: typeof cocktailsValue === "number" ? cocktailsValue : null,
          brunchCount: typeof brunchValue === "number" ? brunchValue : null,
        };
      });

      const venuesForDisplay =
        detailVenuesForDisplay.length > 0 ? detailVenuesForDisplay : fallbackVenues;

      const defaultTotalGuests = venuesForDisplay.reduce(
        (sum, venue) => sum + (typeof venue.totalPeople === "number" ? venue.totalPeople : 0),
        0,
      );
      const openBarSummaries = venuesForDisplay.filter((venue) => venue.isOpenBar);
      const totalGuests = (() => {
        if (openBarSummaries.length === 0) {
          return defaultTotalGuests;
        }
        return openBarSummaries.reduce((sum, openBarSummary) => {
          const normalValue =
            typeof openBarSummary.normalCount === "number" && Number.isFinite(openBarSummary.normalCount)
              ? openBarSummary.normalCount
              : null;
          const cocktailsValue =
            typeof openBarSummary.cocktailsCount === "number" && Number.isFinite(openBarSummary.cocktailsCount)
              ? openBarSummary.cocktailsCount
              : null;
          const brunchValue =
            typeof openBarSummary.brunchCount === "number" && Number.isFinite(openBarSummary.brunchCount)
              ? openBarSummary.brunchCount
              : null;
          const hasBreakdown =
            normalValue != null || cocktailsValue != null || brunchValue != null;
          if (hasBreakdown) {
            return sum + computeOpenBarTotal(normalValue ?? 0, cocktailsValue ?? 0, brunchValue ?? 0, openBarMode);
          }
          if (typeof openBarSummary.totalPeople === "number" && Number.isFinite(openBarSummary.totalPeople)) {
            return sum + openBarSummary.totalPeople;
          }
          return sum;
        }, 0);
      })();

      const routeGroups = Array.from(
        venuesForDisplay.reduce<Map<number, DisplayVenue[]>>((map, venue) => {
          const routeIndex = normalizeRouteIndex(venue.routeIndex, 1);
          if (!map.has(routeIndex)) {
            map.set(routeIndex, []);
          }
          map.get(routeIndex)!.push(venue);
          return map;
        }, new Map()),
      )
        .map(([routeIndex, venues]) => ({ routeIndex, venues }))
        .sort((left, right) => left.routeIndex - right.routeIndex);
      const venuesAfterOpenBar = routeGroups.flatMap((group) => {
        const openBarIndex = group.venues.findIndex((venue) => venue.isOpenBar);
        return openBarIndex >= 0 ? group.venues.slice(openBarIndex + 1) : group.venues;
      });
      const targetBase = routeGroups.reduce((sum, group) => {
        const openBarIndex = group.venues.findIndex((venue) => venue.isOpenBar);
        if (openBarIndex === -1) {
          return sum;
        }
        const nextVenue = group.venues.slice(openBarIndex + 1).find((venue) => !venue.isOpenBar);
        const value =
          nextVenue && typeof nextVenue.totalPeople === "number" && Number.isFinite(nextVenue.totalPeople)
            ? nextVenue.totalPeople
            : 0;
        return sum + value;
      }, 0);
      const hasTargetBase = routeGroups.some((group) => {
        const openBarIndex = group.venues.findIndex((venue) => venue.isOpenBar);
        return openBarIndex >= 0 && group.venues.slice(openBarIndex + 1).some((venue) => !venue.isOpenBar);
      });
      const totalAfterOpenBar =
        venuesAfterOpenBar.length > 0
          ? venuesAfterOpenBar.reduce((sum, venue) => {
              const value =
                typeof venue.totalPeople === "number" && Number.isFinite(venue.totalPeople)
                  ? venue.totalPeople
                  : 0;
              return sum + value;
            }, 0)
          : null;
      const minimumTarget = hasTargetBase ? targetBase * 4 : null;
      const retentionTarget = hasTargetBase ? targetBase * 5 : null;

      const formatNumberValue = (value: number | null | undefined): string =>
        typeof value === "number" && Number.isFinite(value) ? value.toLocaleString() : "-";

      const renderSummaryItem = (label: string, value: string) => (
        <Stack key={label} spacing={0.4} sx={{ minWidth: { xs: "auto", sm: 160 } }}>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ textTransform: "uppercase", letterSpacing: 0.3 }}
          >
            {label}
          </Typography>
          <Typography variant="body1" fontWeight={600}>
            {value}
          </Typography>
        </Stack>
      );

      const activityDateRaw = nightReportDetail.data?.activityDate ?? formState.activityDate;
      const formattedActivityDate = activityDateRaw ? dayjs(activityDateRaw).format("dddd, MMM D, YYYY") : "-";
      const counterDateRaw = currentCounter?.date ?? null;
      const formattedCounterDate = counterDateRaw ? dayjs(counterDateRaw).format("dddd, MMM D, YYYY") + (currentCounter?.departureTime ? ` - ${currentCounter.departureTime}` : "") : null;
      const leaderName =
        selectedLeaderOption?.fullName?.trim() ||
        nightReportDetail.data?.leader?.fullName?.trim() ||
        "-";
      const statusLabel = currentStatus === "submitted" ? "Submitted" : "Draft";
      const statusChipColor: "success" | "warning" = currentStatus === "submitted" ? "success" : "warning";
      const submittedTimestamp =
        nightReportDetail.data?.submittedAt ??
        nightReportDetail.data?.updatedAt ??
        nightReportDetail.data?.createdAt ??
        null;
      const submittedLabel = nightReportDetail.data?.submittedAt ? "Submitted At" : "Last Updated";
      const submittedDisplay = submittedTimestamp ? dayjs(submittedTimestamp).format("MMM D, YYYY HH:mm") : null;
      const productName = currentCounter?.product?.name ?? "-";
      const openBarModeLabel =
        openBarMode === "pubCrawl"
          ? "Pub Crawl"
          : openBarMode === "bottomlessBrunch"
            ? "Bottomless Brunch"
            : null;

      const summaryItems: Array<{ label: string; value: string }> = [
        { label: "Activity Date", value: formattedActivityDate },
        { label: "Product", value: productName },
        { label: "Leader", value: leaderName },
        { label: "Total People", value: formatNumberValue(totalGuests) },
        { label: "Total Entries In Venues", value: formatNumberValue(totalAfterOpenBar) },
        { label: "Minimum Target - Entries In Venues", value: formatNumberValue(minimumTarget) },
        { label: "Retention Target - Entries In Venues", value: formatNumberValue(retentionTarget) },
      ];
      if (formattedCounterDate) {
        summaryItems.push({ label: "Counter Date", value: formattedCounterDate });
      }
      if (openBarModeLabel) {
        summaryItems.push({ label: "Open Bar Mode", value: openBarModeLabel });
      }
      if (submittedDisplay) {
        summaryItems.push({ label: submittedLabel, value: submittedDisplay });
      }

      const trimmedNotes = (formState.notes ?? "").trim();
      const hasStandaloneNotes = !didNotOperate && trimmedNotes.length > 0;
      const totalVenuesLabel = venuesForDisplay.length
        ? `${venuesForDisplay.length} venue${venuesForDisplay.length === 1 ? "" : "s"}`
        : "No venues";

      const overviewCard = (
        <Card variant="outlined" key="overview">
          <CardContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" rowGap={0.5}>
              <Typography variant="h6">Report Overview</Typography>
              <Chip label={statusLabel} color={statusChipColor} size="small" />
            </Stack>
            <Stack direction={{ xs: "column", md: "row" }} spacing={{ xs: 1.5, md: 3 }} flexWrap="wrap">
              {summaryItems.map((item) => renderSummaryItem(item.label, item.value))}
            </Stack>
          </CardContent>
        </Card>
      );

      const readOnlyVenuesSection = didNotOperate ? (
        <Card variant="outlined" key="not-operated">
          <CardContent>
            <Stack spacing={1}>
              <Typography variant="subtitle1" fontWeight={600}>
                Activity Not Operated
              </Typography>
              <Typography variant="body2" color="text.secondary">
                The activity did not operate on this date.
              </Typography>
              {trimmedNotes.length > 0 && (
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                  {trimmedNotes}
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>
      ) : (
        <Card variant="outlined" key="venues-summary">
          <CardContent sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" rowGap={0.5}>
              <Typography variant="h6" flexGrow={1}>
                Venue Breakdown
              </Typography>
              <Chip label={totalVenuesLabel} size="small" variant="outlined" />
            </Stack>
            {venuesForDisplay.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No venue data recorded.
              </Typography>
            ) : (
              <Stack spacing={1.25}>
                {routeGroups.map((group) => (
                  <Box
                    key={`route-${group.routeIndex}`}
                    sx={(theme) => ({
                      borderRadius: 2,
                      border: "1px solid",
                      borderColor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.35 : 0.18),
                      backgroundColor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.08 : 0.04),
                      p: { xs: 1.25, sm: 1.5 },
                    })}
                  >
                    <Stack spacing={1.25}>
                      <Stack direction="row" spacing={1} alignItems="center" justifyContent="center">
                        <Chip label={`Route ${group.routeIndex}`} size="small" color="primary" variant="outlined" />
                      </Stack>
                      {group.venues.map((venue) => {
                  const index = venuesForDisplay.findIndex((item) => item.key === venue.key);
                  const normalValue =
                    typeof venue.normalCount === "number" && Number.isFinite(venue.normalCount)
                      ? venue.normalCount
                      : null;
                  const cocktailsValue =
                    typeof venue.cocktailsCount === "number" && Number.isFinite(venue.cocktailsCount)
                      ? venue.cocktailsCount
                      : null;
                  const brunchValue =
                    typeof venue.brunchCount === "number" && Number.isFinite(venue.brunchCount)
                      ? venue.brunchCount
                      : null;

                  const openBarTiles = venue.isOpenBar
                    ? openBarMode === "bottomlessBrunch"
                      ? [{ label: "Brunch", value: brunchValue, palette: "secondary" as const }].filter(
                          (tile) => tile.value != null && Number.isFinite(tile.value),
                        )
                      : [
                          { label: "Normal", value: normalValue, palette: "primary" as const },
                          { label: "Cocktails", value: cocktailsValue, palette: "info" as const },
                        ].filter((tile) => tile.value != null && Number.isFinite(tile.value))
                    : [];

                  const venueTotalRaw =
                    typeof venue.totalPeople === "number" && Number.isFinite(venue.totalPeople)
                      ? venue.totalPeople
                      : null;
                  const metricCard = (
                    label: string,
                    value: number | null,
                    palette: "primary" | "info" | "secondary",
                  ) => (
                    <Box
                      key={`${venue.key}-${label}`}
                      sx={(theme) => ({
                        borderRadius: 1.5,
                        px: 1.5,
                        py: 1.25,
                        border: "1px solid",
                        borderColor: alpha(theme.palette[palette].main, theme.palette.mode === "dark" ? 0.45 : 0.3),
                        backgroundColor: alpha(
                          theme.palette[palette].main,
                          theme.palette.mode === "dark" ? 0.2 : 0.08,
                        ),
                        width: "100%",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        textAlign: "center",
                      })}
                    >
                      <Typography
                        variant="caption"
                        color={palette === "secondary" ? "secondary.main" : `${palette}.main`}
                        sx={{ letterSpacing: 0.4, fontWeight: 600 }}
                      >
                        {label.toUpperCase()}
                      </Typography>
                      <Typography variant="h6" fontWeight={700}>
                        {formatNumberValue(value)}
                      </Typography>
                    </Box>
                  );

                  const detailContent = venue.isOpenBar ? (
                    openBarTiles.length > 0 ? (
                      <Box
                        sx={{
                          display: "grid",
                          gap: 1.5,
                          width: "100%",
                          gridTemplateColumns:
                            openBarTiles.length === 1
                              ? "1fr"
                              : {
                                  xs: "repeat(2, minmax(0, 1fr))",
                                  sm: `repeat(${openBarTiles.length}, minmax(0, 1fr))`,
                                },
                          justifyItems: "stretch",
                        }}
                      >
                        {openBarTiles.map((tile) => (
                          <Box key={`${venue.key}-${tile.label}`} sx={{ width: "100%" }}>
                            {metricCard(tile.label, tile.value ?? null, tile.palette)}
                          </Box>
                        ))}
                      </Box>
                    ) : (
                      <Typography variant="body2" color="text.secondary">
                        No open bar breakdown recorded.
                      </Typography>
                    )
                  ) : (
                    <Grid container spacing={1.5}>
                      <Grid size={{ xs: 12, sm: 6, md: 4 }} sx={{ width: "100%" }}>
                        {metricCard("People", venueTotalRaw, "primary")}
                      </Grid>
                    </Grid>
                  );

                  return (
                    <Box
                      key={venue.key}
                      sx={(theme) => ({
                        borderRadius: 2,
                        border: "1px solid",
                        borderColor: alpha(theme.palette.divider, 0.8),
                        boxShadow: theme.shadows[1],
                        backgroundImage:
                          theme.palette.mode === "dark"
                            ? "linear-gradient(135deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.02) 100%)"
                            : "linear-gradient(135deg, #ffffff 0%, #f5f7fb 100%)",
                        px: { xs: 1.5, sm: 2 },
                        py: { xs: 1.5, sm: 2 },
                        display: "flex",
                        flexDirection: "column",
                        gap: 1,
                      })}
                    >
                      <Stack spacing={0.5} alignItems="center" textAlign="center">
                        {venue.isOpenBar && (
                          <Stack
                            direction="row"
                            alignItems="center"
                            spacing={0.75}
                            sx={{
                              px: 1.5,
                              py: 0.6,
                              borderRadius: 999,
                              bgcolor: (theme) =>
                                theme.palette.mode === "dark"
                                  ? alpha(theme.palette.info.main, 0.2)
                                  : alpha(theme.palette.info.main, 0.1),
                              border: (theme) => `1px solid ${alpha(theme.palette.info.main, 0.25)}`,
                            }}
                          >
                            <Typography
                              component="span"
                              variant="subtitle2"
                              sx={{
                                fontWeight: 700,
                                letterSpacing: 0.8,
                                color: (theme) => theme.palette.info.main,
                                textTransform: "uppercase",
                              }}
                            >
                              Open Bar
                            </Typography>
                          </Stack>
                        )}
                        <Typography variant="subtitle1" fontWeight={700}>
                          {`${index + 1}. ${venue.name}`}
                        </Typography>
                      </Stack>
                      {detailContent}
                    </Box>
                  );
                })}
                    </Stack>
                  </Box>
                ))}
              </Stack>
            )}
          </CardContent>
        </Card>
      );

      const readOnlyPhotosSection = (
        <Card variant="outlined" key="photos-summary">
          <CardContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="h6" flexGrow={1}>
                Report Evidence
              </Typography>
            </Stack>
            {photos.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No photos attached to this report.
              </Typography>
            ) : (
              <Grid container spacing={2}>
                {limitedPhotos.map((photo) => {
                  const previewUrl = photoPreviews[photo.id];
                  const previewError = photoPreviewErrors[photo.id];
                  const downloadHref = resolvePhotoDownloadUrl(photo.downloadUrl);
                  const canViewPhoto = Boolean(downloadHref || previewUrl);
                  return (
                    <Grid size={{ xs: 12, sm: 6, md: 4 }} key={photo.id}>
                      <Card variant="outlined">
                        <CardContent>
                          <Stack spacing={1}>
                            <Box
                              sx={{
                                width: "100%",
                                height: 180,
                                borderRadius: 1,
                                bgcolor: "grey.100",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                overflow: "hidden",
                                border: "1px solid",
                                borderColor: "divider",
                                position: "relative",
                              }}
                            >
                              {previewUrl ? (
                                <Box
                                  component="img"
                                  src={previewUrl}
                                  alt={photo.originalName}
                                  sx={{ width: "100%", height: "100%", objectFit: "cover" }}
                                />
                              ) : previewError ? (
                                <Typography variant="caption" color="text.secondary" align="center" px={2}>
                                  Preview unavailable
                                </Typography>
                              ) : (
                                <CircularProgress size={24} />
                              )}
                            </Box>
                            <Stack direction="row" spacing={1} alignItems="flex-start">
                              <Box flexGrow={1}>
                                <Typography variant="body2" fontWeight={600} noWrap title={photo.originalName}>
                                  {photo.originalName}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                  {formatFileSize(photo.fileSize)}
                                  {photo.capturedAt ? (
                                    <>
                                      {" \u2022 "}
                                      {dayjs(photo.capturedAt).format("MMM D, YYYY h:mm A")}
                                    </>
                                  ) : null}
                                </Typography>
                              </Box>
                            </Stack>
                            <Button
                              variant="outlined"
                              size="small"
                              onClick={() => handleViewFullSize(photo, previewUrl, downloadHref)}
                              disabled={!canViewPhoto}
                            >
                              View Full Size
                            </Button>
                          </Stack>
                        </CardContent>
                      </Card>
                    </Grid>
                  );
                })}
              </Grid>
            )}
          </CardContent>
        </Card>
      );

      const financeSummarySection =
        financeSummary.revenueAmount > 0 || financeSummary.totalCostAmount > 0 || financeSummary.earningsAmount !== 0 ? (
          <Card variant="outlined" key="finance-summary">
            <CardContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Typography variant="h6" textAlign="center">Finance Summary</Typography>
              {renderFinanceSummaryTiles()}
            </CardContent>
          </Card>
        ) : null;

      const sections: JSX.Element[] = [overviewCard, readOnlyVenuesSection];
      if (financeSummarySection) {
        sections.push(financeSummarySection);
      }
      sections.push(readOnlyPhotosSection);

      if (hasStandaloneNotes) {
        sections.push(
          <Card variant="outlined" key="notes">
            <CardContent>
              <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                Notes
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                {trimmedNotes}
              </Typography>
            </CardContent>
          </Card>,
        );
      }

      return (
        <Stack spacing={3}>
          {sections.map((element) => (
            <Fragment key={element.key as string}>{element}</Fragment>
          ))}
        </Stack>
      );
    }

    const showOpenBarNormalField = !isBottomlessBrunchProduct;
    const showOpenBarCocktailsField = !isBottomlessBrunchProduct;
    const showOpenBarBrunchField = !isPubCrawlProduct;
    const visibleOpenBarFields = [
      showOpenBarNormalField,
      showOpenBarCocktailsField,
      showOpenBarBrunchField,
    ].filter(Boolean).length;
    const openBarMdSpan =
      visibleOpenBarFields >= 3 ? 4 : visibleOpenBarFields === 2 ? 6 : 12;

    const notesSection = (
      <Stack spacing={1}>
        <Button variant="outlined" size="small" onClick={() => setNotesExpanded((prev) => !prev)}>
          {notesExpanded || formState.notes
            ? notesExpanded
              ? "Hide Notes"
              : "View Notes"
            : "Add Notes"}
        </Button>
        {(notesExpanded || formState.notes) && (
          <TextField
            label="Notes"
            value={formState.notes}
            onChange={handleNotesChange}
            multiline
            minRows={3}
            fullWidth
          />
        )}
      </Stack>
    );

    const venuesSection = (
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="h6" flexGrow={1}>
            Venues
          </Typography>
          {!readOnly && openBarFieldsRequireUnlock && (
            <Tooltip
              title={
                openBarFieldsUnlocked
                  ? "Emergency open-bar editing is unlocked for this report"
                  : "Unlock open-bar count fields for an emergency correction"
              }
            >
              <IconButton
                size="small"
                color={openBarFieldsUnlocked ? "warning" : "default"}
                onClick={() => setOpenBarFieldsUnlocked((prev) => !prev)}
                aria-label={openBarFieldsUnlocked ? "Lock open bar fields" : "Unlock open bar fields"}
              >
                <VpnKey fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          {!readOnly && (
            <Button
              variant={didNotOperate ? "contained" : "outlined"}
              color={didNotOperate ? "warning" : "inherit"}
              onClick={handleDidNotOperateToggle}
            >
              DIDN'T OPERATE
            </Button>
          )}
        </Stack>
        <Divider />
        <Stack spacing={2}>
          {formState.venues.map((venue, index) => {
            const isOpenBar = venue.isOpenBar;
            const routeIndex = normalizeRouteIndex(venue.routeIndex, 1);
            const previousRouteIndex =
              index > 0 ? normalizeRouteIndex(formState.venues[index - 1]?.routeIndex, 1) : null;
            const showRouteHeader = index === 0 || routeIndex !== previousRouteIndex;
            const compensationSnapshot = compensationByOrder.get(index + 1);
            const availableOptions = (() => {
              const baseOptions = isOpenBar ? openBarVenueOptions : venuesOptions;
              if (!venue.venueName) {
                return baseOptions;
              }
              const set = new Set(baseOptions.map((name) => name.toLowerCase()));
              if (!set.has(venue.venueName.toLowerCase())) {
                return [...baseOptions, venue.venueName];
              }
              return baseOptions;
            })();
            const venueKey = getVenueKey(venue, index);
            const isEditableVenue = editableVenueKeys.has(venueKey);
            const fieldsDisabled = readOnly || !isEditableVenue;
            const openBarCountFieldsDisabled = fieldsDisabled || (isOpenBar && openBarFieldsLocked);
            const openBarCountHelperText =
              isOpenBar && openBarFieldsLocked
                ? "Assistant managers must use the key toggle above to edit open-bar counts."
                : undefined;
            const normalizedVenueName = venue.venueName.trim();
            const showVenueError =
              !fieldsDisabled &&
              (!normalizedVenueName ||
                (isOpenBar && normalizedVenueName.toLowerCase() === SELECT_OPEN_BAR_PLACEHOLDER.toLowerCase()));
            const showTotalError =
              !fieldsDisabled && !isOpenBar && (venue.totalPeople == null || venue.totalPeople.trim().length === 0);

            return (
              <Fragment key={getVenueKey(venue, index)}>
              {showRouteHeader && (
                <Stack
                  direction="row"
                  spacing={1}
                  alignItems="center"
                  justifyContent="center"
                  flexWrap="wrap"
                  useFlexGap
                  sx={(theme) => ({
                    mt: index === 0 ? 0 : 1,
                    px: 1.5,
                    py: 1,
                    borderRadius: 2,
                    border: "1px solid",
                    borderColor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.35 : 0.18),
                    backgroundColor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.12 : 0.06),
                  })}
                >
                  <Typography variant="subtitle1" fontWeight={800} textAlign="center">
                    Route {routeIndex}
                  </Typography>
                </Stack>
              )}
              <Stack spacing={1}>
                <Card variant="outlined">
                  <CardContent>
                    <Stack spacing={2}>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <Typography fontWeight={600} sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                          {isOpenBar ? "Open Bar" : `Venue ${index}`}
                        </Typography>
                        <Box flexGrow={1} />
                        {!readOnly && (
                          <Tooltip title={isEditableVenue ? "Lock venue" : "Edit venue"}>
                            <IconButton size="small" onClick={() => handleVenueEditToggle(index)}>
                              <Edit fontSize="small" color={isEditableVenue ? "primary" : "inherit"} />
                            </IconButton>
                          </Tooltip>
                        )}
                        {!readOnly && (!isOpenBar || formState.venues.filter((item) => item.isOpenBar).length > 1) && (
                          <Tooltip title="Remove venue">
                            <IconButton size="small" onClick={() => handleRemoveVenue(index)}>
                              <Delete fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                      <Grid container spacing={2}>
                        <Grid size={12}>
                          <Autocomplete<string>
                            options={availableOptions}
                            value={venue.venueName}
                            onChange={(_, value) => handleVenueChange(index, "venueName", value ?? "")}
                            renderInput={(params) => (
                              <TextField
                                {...params}
                                label="Venue"
                                placeholder="Select venue"
                                required
                                error={showVenueError}
                                helperText={showVenueError ? "Select a venue." : undefined}
                                fullWidth
                                sx={{
                                  "& .MuiInputBase-root": {
                                    alignItems: "flex-start",
                                  },
                                  "& .MuiInputBase-input": {
                                    whiteSpace: "normal",
                                    overflow: "visible",
                                    textOverflow: "unset",
                                    lineHeight: 1.4,
                                  },
                                }}
                              />
                            )}
                            disabled={fieldsDisabled}
                            fullWidth
                            componentsProps={{
                              popper: {
                                style: { width: "auto" },
                              },
                              paper: {
                                sx: {
                                  width: "fit-content",
                                  minWidth: "auto",
                                  maxWidth: "min(440px, calc(100vw - 48px))",
                                },
                              },
                            }}
                            ListboxProps={{ style: { paddingRight: 8 } }}
                            sx={{
                              "& .MuiAutocomplete-inputRoot": {
                                alignItems: "flex-start",
                                flexWrap: "wrap",
                                paddingTop: 1,
                                paddingBottom: 1,
                              },
                              "& .MuiAutocomplete-input": {
                                display: "block",
                                height: "auto",
                                whiteSpace: "normal",
                                wordBreak: "break-word",
                                textOverflow: "unset",
                                width: "100% !important",
                                lineHeight: 1.4,
                              },
                            }}
                          />
                        </Grid>
                        {isOpenBar ? (
                          <>
                            {showOpenBarNormalField && (
                              <Grid size={{ xs: 12, md: openBarMdSpan }}>
                                <TextField
                                  label="Normal"
                                  value={venue.normalCount ?? ""}
                                  onChange={(event) => handleVenueChange(index, "normalCount", event.target.value)}
                                  type="number"
                                  inputProps={{ min: 0 }}
                                  fullWidth
                                  disabled={openBarCountFieldsDisabled}
                                  helperText={openBarCountHelperText}
                                />
                              </Grid>
                            )}
                            {showOpenBarCocktailsField && (
                              <Grid size={{ xs: 12, md: openBarMdSpan }}>
                                <TextField
                                  label="Cocktails"
                                  value={venue.cocktailsCount ?? ""}
                                  onChange={(event) => handleVenueChange(index, "cocktailsCount", event.target.value)}
                                  type="number"
                                  inputProps={{ min: 0 }}
                                  fullWidth
                                  disabled={openBarCountFieldsDisabled}
                                  helperText={openBarCountHelperText}
                                />
                              </Grid>
                            )}
                            {showOpenBarBrunchField && (
                              <Grid size={{ xs: 12, md: openBarMdSpan }}>
                                <TextField
                                  label="Brunch"
                                  value={venue.brunchCount ?? ""}
                                  onChange={(event) => handleVenueChange(index, "brunchCount", event.target.value)}
                                  type="number"
                                  inputProps={{ min: 0 }}
                                  fullWidth
                                  disabled={openBarCountFieldsDisabled}
                                  helperText={openBarCountHelperText}
                                />
                              </Grid>
                            )}
                          </>
                        ) : (
                          <>
                            <Grid size={{ xs: 12, md: 6 }}>
                              <TextField
                                label="Total People"
                                value={venue.totalPeople}
                                onChange={(event) => handleVenueChange(index, "totalPeople", event.target.value)}
                                type="number"
                                inputProps={{ min: 0 }}
                                fullWidth
                                disabled={fieldsDisabled}
                                required
                                error={showTotalError}
                                helperText={showTotalError ? "Total people is required." : undefined}
                              />
                            </Grid>
                            <Grid size={{ xs: 12, md: 6 }}>
                              <TextField
                                label="Stay Duration (minutes)"
                                value={venue.stayDurationMinutes}
                                onChange={(event) => handleVenueChange(index, "stayDurationMinutes", event.target.value)}
                                type="number"
                                inputProps={{ min: 1, step: 1 }}
                                fullWidth
                                disabled={fieldsDisabled}
                                helperText="Required when this venue has duration-based commission rates."
                              />
                            </Grid>
                          </>
                        )}
                      </Grid>
                      {compensationSnapshot && (
                        <Typography variant="caption" color="text.secondary">
                          {compensationSnapshot.direction === "receivable"
                            ? "Commission"
                            : "Open bar payout"}
                          :{" "}
                          {formatCurrencyLabel(
                            compensationSnapshot.payoutAmount,
                            compensationSnapshot.currencyCode,
                          )}
                          {compensationSnapshot.rateApplied != null && (
                            <>
                              {" "}
                              - Rate{" "}
                              {formatCurrencyLabel(
                                compensationSnapshot.rateApplied,
                                compensationSnapshot.currencyCode,
                              )}
                              {compensationSnapshot.rateUnit === "per_person" ? "/person" : ""}
                            </>
                          )}
                        </Typography>
                      )}
                    </Stack>
                  </CardContent>
                </Card>
                {!readOnly &&
                  !didNotOperate &&
                  (index === formState.venues.length - 1 ||
                    normalizeRouteIndex(formState.venues[index + 1]?.routeIndex, 1) !== routeIndex) && (
                    <Box display="flex" justifyContent="center">
                      <Button size="small" startIcon={<Add />} variant="text" onClick={() => handleAddVenue(routeIndex)}>
                        Add Venue
                      </Button>
                    </Box>
                  )}
              </Stack>
              </Fragment>
            );
          })}
          {!readOnly && !didNotOperate ? (
            <Stack direction="row" spacing={1} justifyContent="center" alignItems="center" flexWrap="wrap" useFlexGap>
              <Button startIcon={<Add />} variant="outlined" color="info" onClick={handleAddSplitRoute} sx={{ minWidth: 180 }}>
                Add Split Route
              </Button>
              <Button
                startIcon={<Save />}
                variant="contained"
                color="primary"
                onClick={handleSaveVenues}
                disabled={
                  !selectedReportId ||
                  readOnly ||
                  submitting ||
                  reportSaveBusy ||
                  formHasFieldErrors ||
                  leaderHasError ||
                  !pendingChanges
                }
              >
                Save
              </Button>
            </Stack>
          ) : null}
        </Stack>
      </Stack>
    );

    const photosSection = (
      <Card variant="outlined">
        <CardContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="h6" flexGrow={1}>
              Report Evidence
            </Typography>
            {!readOnly && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<UploadFile />}
                onClick={handlePhotoUploadClick}
                disabled={!selectedReportId || photoUploadBusy || photoLimitReached}
              >
                Upload Photo
              </Button>
            )}
          </Stack>
          {!readOnly && (
            <Typography variant="caption" color="text.secondary">
              Only one photo can be attached.
            </Typography>
          )}
          <input
            type="file"
            accept="image/*"
            ref={fileInputRef}
            style={{ display: "none" }}
            onChange={handlePhotoFileChange}
          />
          {photoUploadBusy && <CircularProgress size={20} />}
          {photos.length === 0 ? (
            <Box
              sx={{
                borderRadius: 1.5,
                border: "1px dashed",
                borderColor: (theme) => alpha(theme.palette.info.main, 0.4),
                px: 2,
                py: 3,
                textAlign: "center",
                bgcolor: (theme) =>
                  theme.palette.mode === "dark"
                    ? alpha(theme.palette.info.main, 0.08)
                    : alpha(theme.palette.info.main, 0.05),
              }}
            >
              <Typography variant="body2" color="text.secondary">
                {readOnly
                  ? "No photos attached to this report."
                  : "No photos yet. Upload supporting photos for this report."}
              </Typography>
            </Box>
          ) : (
            <Grid container spacing={2}>
              {limitedPhotos.map((photo) => {
                const previewUrl = photoPreviews[photo.id];
                const previewError = photoPreviewErrors[photo.id];
                const downloadHref = resolvePhotoDownloadUrl(photo.downloadUrl);
                const canViewPhoto = Boolean(downloadHref || previewUrl);
                return (
                  <Grid size={{ xs: 12, sm: 6, md: 4 }} key={photo.id}>
                    <Card variant="outlined">
                      <CardContent>
                        <Stack spacing={1}>
                          <Box
                            sx={{
                              width: "100%",
                              height: 180,
                              borderRadius: 1,
                              bgcolor: "grey.100",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              overflow: "hidden",
                              border: "1px solid",
                              borderColor: "divider",
                              position: "relative",
                            }}
                          >
                            {previewUrl ? (
                              <Box
                                component="img"
                                src={previewUrl}
                                alt={photo.originalName}
                                sx={{ width: "100%", height: "100%", objectFit: "cover" }}
                              />
                            ) : previewError ? (
                              <Typography variant="caption" color="text.secondary" align="center" px={2}>
                                Preview unavailable
                              </Typography>
                            ) : (
                              <CircularProgress size={24} />
                            )}
                            {!readOnly && (
                              <Tooltip title="Delete photo">
                                <span>
                                  <IconButton
                                    size="small"
                                    aria-label="Delete photo"
                                    onClick={() => handleDeletePhoto(photo.id)}
                                    disabled={photoUploadBusy}
                                    sx={{
                                      position: "absolute",
                                      top: 8,
                                      right: 8,
                                      bgcolor: "rgba(0, 0, 0, 0.6)",
                                      color: "common.white",
                                      "&:hover": {
                                        bgcolor: "error.main",
                                        color: "common.white",
                                      },
                                    }}
                                  >
                                    <Delete fontSize="small" />
                                  </IconButton>
                                </span>
                              </Tooltip>
                            )}
                          </Box>
                          <Stack direction="row" spacing={1} alignItems="flex-start">
                            <Box flexGrow={1}>
                              <Typography variant="body2" fontWeight={600} noWrap title={photo.originalName}>
                                {photo.originalName}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {formatFileSize(photo.fileSize)}
                                {photo.capturedAt ? (
                                  <>
                                    {" \u2022 "}
                                    {dayjs(photo.capturedAt).format("MMM D, YYYY h:mm A")}
                                  </>
                                ) : null}
                              </Typography>
                            </Box>
                          </Stack>
                          <Button
                            variant="outlined"
                            size="small"
                            onClick={() => handleViewFullSize(photo, previewUrl, downloadHref)}
                            disabled={!canViewPhoto}
                          >
                            View Full Size
                          </Button>
                        </Stack>
                      </CardContent>
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          )}
        </CardContent>
      </Card>
    );

    const financeSection = (
      <Card variant="outlined">
        <CardContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Typography variant="h6" textAlign="center">
            Finance Summary
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" justifyContent="center">
            <Button variant="outlined" size="small" onClick={openCostModal} disabled={!selectedReportId || costSubmitting}>
              Add Cost
            </Button>
            <Button variant="outlined" size="small" onClick={openLinkCostModal} disabled={!selectedReportId || costSubmitting}>
              Link Existing Cost
            </Button>
          </Stack>
          {renderCostReconciliationPanel()}
          {renderFinanceSummaryTiles()}
        </CardContent>
      </Card>
    );

    return (
      <Stack spacing={3}>
        {venuesSection}
        {financeSection}
        {photosSection}
        {notesSection}
      </Stack>
    );
  };

  const detailContent = detailLoading ? (
    <Stack alignItems="center" justifyContent="center" minHeight={220}>
      <CircularProgress size={36} />
    </Stack>
  ) : (
    <Stack spacing={3}>
      {inEditMode ? (
        <Box>
          <Typography variant="body2" color="text.secondary">
            Date:{" "}
            <Typography component="span" variant="body1" fontWeight={600}>
              {formState.activityDate ? dayjs(formState.activityDate).format("MMM D, YYYY") : "-"}
            </Typography>
            {currentCounter?.product?.name ? (
              <>
                {" \u2022 "}
                <Typography component="span" variant="body1" fontWeight={600}>
                  {currentCounter.product.name}
                </Typography>
              </>
            ) : null}
          </Typography>
        </Box>
      ) : null}

      {inEditMode ? (
        <>
          <Grid container spacing={2}>
            <Grid size={12}>
              <Autocomplete<StaffOption>
                options={leaderOptions}
                value={selectedLeaderOption}
                onChange={handleLeaderChange}
                getOptionLabel={(option) => formatUserFullName(option)}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                renderOption={(props, option) => {
                  const { style, ...rest } = props;
                  return (
                    <li
                      {...rest}
                      style={{ ...style, whiteSpace: "normal", wordBreak: "break-word", lineHeight: 1.3 }}
                      title={formatUserFullName(option)}
                    >
                      {formatUserFullName(option)}
                    </li>
                  );
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Leader"
                    placeholder="Select leader"
                    required
                    error={leaderHasError}
                    helperText={leaderHasError ? "Leader is required." : undefined}
                    fullWidth
                    sx={{
                      "& .MuiInputBase-root": {
                        alignItems: "flex-start",
                      },
                      "& .MuiInputBase-input": {
                        whiteSpace: "normal",
                        overflow: "visible",
                        textOverflow: "unset",
                        lineHeight: 1.4,
                      },
                    }}
                  />
                )}
                fullWidth
                componentsProps={{
                  popper: {
                    style: { width: "auto" },
                  },
                  paper: {
                    sx: {
                      width: "fit-content",
                      minWidth: "auto",
                      maxWidth: "min(440px, calc(100vw - 48px))",
                    },
                  },
                }}
                ListboxProps={{ style: { paddingRight: 8 } }}
                sx={{
                  "& .MuiAutocomplete-inputRoot": {
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    paddingTop: 1,
                    paddingBottom: 1,
                  },
                  "& .MuiAutocomplete-input": {
                    display: "block",
                    height: "auto",
                    whiteSpace: "normal",
                    wordBreak: "break-word",
                    textOverflow: "unset",
                    width: "100% !important",
                    lineHeight: 1.4,
                  },
                }}
              />
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <TextField
                label="Date"
                type="date"
                value={formState.activityDate}
                onChange={handleDateChange}
                InputLabelProps={{ shrink: true }}
                fullWidth
                required
              />
            </Grid>
          </Grid>
          <Divider />
        </>
      ) : null}

      {renderReportDetails()}

      {inEditMode ? (
        <Button
          variant="contained"
          color="success"
          startIcon={<Send />}
          onClick={handleSubmit}
          disabled={!selectedReportId || submitBusy || readOnly || formHasFieldErrors || leaderHasError}
          sx={{ alignSelf: "center" }}
        >
          {submitButtonLabel}
        </Button>
      ) : null}
    </Stack>
  );

  return (
    <>
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <Button variant="text" startIcon={<ArrowBack />} onClick={() => navigate(-1)}>
            Back
          </Button>
          <Box flexGrow={1} />
        </Stack>

        {validationError && (
          <Alert severity="warning" onClose={() => setValidationError(null)}>
            {validationError}
          </Alert>
        )}
        {bootstrapError && (
          <Alert severity="error" onClose={() => setBootstrapError(null)}>
            {bootstrapError}
          </Alert>
        )}

        <Stack direction={isMobile ? "column" : "row"} spacing={2} alignItems="stretch">
          <Card sx={{ flex: isMobile ? "unset" : "0 0 320px" }}>
            <CardContent sx={{ p: 0 }}>
              {reportsLoading ? (
                <Stack alignItems="center" py={3}>
                  <CircularProgress size={32} />
                </Stack>
              ) : reports.length === 0 ? (
                <Box px={2} py={3}>
                  <Typography variant="body2" color="text.secondary">
                    No night reports found. Create counters first to generate reports.
                  </Typography>
                </Box>
              ) : (
                <Stack spacing={1}>
                  <List disablePadding>
                    {pagedReports.map((report) => {
                      const isActive = selectedReportId === report.id && activeReportMode != null;
                      const isViewing = isActive && activeReportMode === "view";
                      const isEditing = isActive && activeReportMode === "edit";
                      const disableActions = pendingChanges && selectedReportId !== report.id;
                      const isDraftReport = (report.status ?? "").toLowerCase() === "draft";
                      const updateLabel = isDraftReport ? "Fill" : "Update";
                      const counterForReport = counters.find((counter) => counter.id === report.counterId);
                      const modeForReport =
                        report.id === selectedReportId
                          ? openBarMode
                          : resolveOpenBarMode(counterForReport?.product?.name);
                      const overriddenTotal = reportDisplayTotals[report.id];
                      const displayPeopleCount =
                        overriddenTotal != null &&
                        (modeForReport === "pubCrawl" || modeForReport === "bottomlessBrunch" || report.id === selectedReportId)
                          ? overriddenTotal
                          : report.totalPeople;

                      return (
                        <ListItem
                          key={report.id}
                          disablePadding
                          sx={{
                            px: 2,
                            py: 1.5,
                            display: "block",
                            bgcolor: isActive ? "action.selected" : "inherit",
                            "&:not(:last-of-type)": { borderBottom: "1px solid", borderColor: "divider" },
                          }}
                        >
                          <Stack spacing={1}>
                            <Stack
                              direction={{ xs: "column", sm: "row" }}
                              spacing={1}
                              alignItems={{ xs: "flex-start", sm: "center" }}
                            >
                              <Stack direction="row" spacing={1} alignItems="center" sx={{ flexGrow: 1 }}>
                                <Typography fontWeight={600} sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                                  {`${dayjs(report.activityDate).format("MMM D, YYYY")}${report.departureTime ? ` - ${report.departureTime}` : ""}${counterForReport?.product?.name ? " \u2022 " + counterForReport.product.name : ""}`}
                                </Typography>
                                <Chip
                                  size="small"
                                  label={report.status === "submitted" ? "Submitted" : "Draft"}
                                  color={report.status === "submitted" ? "success" : "default"}
                                />
                              </Stack>
                              <Stack
                                direction="row"
                                spacing={1}
                                flexWrap="wrap"
                                justifyContent={{ xs: "flex-start", sm: "flex-end" }}
                                sx={{ width: { xs: "100%", sm: "auto" } }}
                              >
                                <Button
                                  size="small"
                                  variant={isViewing ? "contained" : "outlined"}
                                  startIcon={<Visibility fontSize="small" />}
                                  onClick={() => handleOpenReport(report, "view")}
                                  disabled={disableActions}
                                >
                                  View
                                </Button>
                                <Button
                                  size="small"
                                  variant={isEditing ? "contained" : "outlined"}
                                  startIcon={<Edit fontSize="small" />}
                                  onClick={() => handleOpenReport(report, "edit")}
                                  disabled={disableActions}
                                >
                                  {updateLabel}
                                </Button>
                              </Stack>
                            </Stack>
                            <Stack spacing={0.5}>
                              <Typography variant="body2" color="text.secondary">
                                Leader: {report.leaderName || "-"}
                              </Typography>
                              <Typography variant="body2" color="text.secondary">
                                Venues: {report.venuesCount} {"\u2022"} People: {displayPeopleCount}
                              </Typography>
                            </Stack>
                          </Stack>
                        </ListItem>
                      );
                    })}
                  </List>
                  <Box
                    sx={{
                      borderTop: (theme) => `1px solid ${theme.palette.divider}`,
                      px: 2,
                      py: 1,
                    }}
                  >
                    <Stack spacing={1.5} alignItems="stretch">
                      <Stack direction="row" justifyContent="center" sx={{ width: "100%" }}>
                        <Chip
                          size="small"
                          variant="outlined"
                          sx={{ width: "100%", justifyContent: "center" }}
                          label={
                            totalReports === 0
                              ? "0 reports"
                              : (() => {
                                  const start = (reportPage - 1) * reportPageSize + 1;
                                  const end = Math.min(totalReports, reportPage * reportPageSize);
                                  return `Showing ${start}-${end} of ${totalReports}`;
                                })()
                          }
                        />
                      </Stack>
                      <Stack direction="row" justifyContent="center" sx={{ width: "100%" }}>
                        <TextField
                          select
                          size="small"
                          fullWidth
                          label="Rows"
                          value={reportPageSize}
                          onChange={(event) => {
                            const nextSize = Number(event.target.value) || 10;
                            setReportPageSize(nextSize);
                            setReportPage(1);
                          }}
                          SelectProps={{
                            displayEmpty: true,
                            MenuProps: { PaperProps: { sx: { minWidth: 120 } } },
                          }}
                          sx={{
                            "& .MuiSelect-select": {
                              textAlign: "center",
                            },
                          }}
                        >
                          {[5, 10, 15, 20, 30].map((size) => (
                            <MenuItem key={`report-page-size-${size}`} value={size}>
                              <Box sx={{ width: "100%", textAlign: "center" }}>{size}</Box>
                            </MenuItem>
                          ))}
                        </TextField>
                      </Stack>
                      <Stack direction="row" justifyContent="center">
                        <Pagination
                          count={totalReportPages}
                          page={reportPage}
                          onChange={(_event, value) => setReportPage(value)}
                          size="small"
                          color="primary"
                          shape="rounded"
                          showFirstButton
                          showLastButton
                          siblingCount={1}
                          boundaryCount={1}
                          disabled={totalReportPages <= 1}
                        />
                      </Stack>
                    </Stack>
                  </Box>
                </Stack>
              )}
            </CardContent>
          </Card>

          {!isMobile &&
            (showDetails ? (
              <Card sx={{ flex: 1, minHeight: 420 }}>
                <CardContent sx={{ p: { xs: 2, sm: 3 } }}>{detailContent}</CardContent>
              </Card>
            ) : (
              <Stack
                flex={1}
                minHeight={420}
                alignItems="center"
                justifyContent="center"
                spacing={1}
                sx={{ border: "1px dashed", borderColor: "divider", borderRadius: 1, p: 3 }}
              >
                <Typography variant="body2" color="text.secondary">
                  Select a report to view details.
                </Typography>
              </Stack>
            ))}
        </Stack>
      </Stack>
      <Dialog
        open={isMobile && showDetails}
        onClose={() => handleCloseDetails()}
        fullScreen
        fullWidth
        scroll="body"
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" px={2} py={1}>
          <Typography variant="h6" component="h2">
            Night Report Details
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            {!inEditMode && selectedReportId != null && (
              <Button
                size="small"
                variant="outlined"
                startIcon={<Edit fontSize="small" />}
                onClick={() => handleOpenReportById(selectedReportId, "edit")}
              >
                Edit
              </Button>
            )}
            <IconButton onClick={handleCloseDetails}>
              <Close />
            </IconButton>
          </Stack>
        </Stack>
        <DialogContent dividers sx={{ p: { xs: 2, sm: 3 } }}>{detailContent}</DialogContent>
      </Dialog>
      <Dialog
        open={costModalOpen}
        onClose={() => {
          if (!costSubmitting) {
            closeCostModal();
          }
        }}
        fullScreen={Boolean(isMobile)}
        fullWidth
        maxWidth={isMobile ? false : "sm"}
        scroll={isMobile ? "body" : "paper"}
        PaperProps={{
          sx: {
            display: "flex",
            flexDirection: "column",
            maxHeight: isMobile ? "100%" : "90vh",
          },
        }}
      >
        <DialogContent sx={{ p: 0, display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
          <Box sx={{ flex: "1 1 auto", overflow: "auto", px: { xs: 2, sm: 3 }, pt: 2, pb: 2 }}>
            <Stack spacing={2}>
            <Typography variant="h6">
              {editingReceiptGroupKey ? "Edit Shared Receipt" : editingCostId ? "Edit Cost" : "Add Cost"}
            </Typography>
            {costDialogError ? <Alert severity="warning">{costDialogError}</Alert> : null}
            {!editingCostId && !editingReceiptGroupKey ? (
              <Stack spacing={1}>
                <Typography variant="subtitle2" fontWeight={600}>
                  Receipt Mode
                </Typography>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                  <Button
                    variant={!splitReceiptMode ? "contained" : "outlined"}
                    onClick={() => {
                      setSplitReceiptMode(false);
                      setReceiptTotalAmount("");
                    }}
                    disabled={costSubmitting || costUploadBusy}
                  >
                    Single Cost
                  </Button>
                  <Button
                    variant={splitReceiptMode ? "contained" : "outlined"}
                    onClick={() => {
                      setSplitReceiptMode(true);
                      setCostAllocations((prev) =>
                        prev.length > 0 ? prev : [createEmptyCostAllocationDraft(selectedReportId)],
                      );
                    }}
                    disabled={costSubmitting || costUploadBusy}
                  >
                    Split Receipt
                  </Button>
                </Stack>
                {splitReceiptMode ? (
                  <Typography variant="caption" color="text.secondary">
                    One uploaded invoice can be allocated across multiple night reports. The allocated line total
                    cannot exceed the receipt total.
                  </Typography>
                ) : null}
              </Stack>
            ) : null}
            <TextField
              label="Date"
              type="date"
              value={costDraft.date}
              onChange={(event) => setCostDraft((prev) => ({ ...prev, date: event.target.value }))}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <TextField
              select
              label="Account"
              value={costDraft.accountId}
              onChange={(event) => setCostDraft((prev) => ({ ...prev, accountId: event.target.value }))}
              fullWidth
              required
            >
              {financeAccountOptions.map((option) => (
                <MenuItem key={option.value} value={option.value}>
                  {option.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Category"
              value={costDraft.categoryId}
              onChange={(event) => setCostDraft((prev) => ({ ...prev, categoryId: event.target.value }))}
              fullWidth
              required
            >
              {financeExpenseCategoryOptions.map((option) => (
                <MenuItem key={option.value} value={option.value}>
                  {option.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Vendor"
              value={costDraft.vendorId}
              onChange={(event) => setCostDraft((prev) => ({ ...prev, vendorId: event.target.value }))}
              fullWidth
              required
            >
              {financeVendorOptions.map((option) => (
                <MenuItem key={option.value} value={option.value}>
                  {option.label}
                </MenuItem>
              ))}
            </TextField>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 4 }}>
                <TextField
                  label="Currency"
                  value={costDraft.currency}
                  onChange={(event) => setCostDraft((prev) => ({ ...prev, currency: event.target.value.toUpperCase() }))}
                  fullWidth
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 8 }}>
                <TextField
                  label={splitReceiptMode && !editingCostId ? "Receipt Total" : "Amount"}
                  type="number"
                  inputProps={{ min: 0, step: "0.01" }}
                  value={splitReceiptMode && !editingCostId ? receiptTotalAmount : costDraft.amount}
                  onChange={(event) =>
                    splitReceiptMode && !editingCostId
                      ? setReceiptTotalAmount(event.target.value)
                      : setCostDraft((prev) => ({ ...prev, amount: event.target.value }))
                  }
                  fullWidth
                  required
                />
              </Grid>
            </Grid>
            <TextField
              label="Payment Method"
              value={costDraft.paymentMethod}
              onChange={(event) => setCostDraft((prev) => ({ ...prev, paymentMethod: event.target.value }))}
              fullWidth
            />
            <TextField
              label="Description"
              value={costDraft.description}
              onChange={(event) => setCostDraft((prev) => ({ ...prev, description: event.target.value }))}
              multiline
              minRows={2}
              fullWidth
            />
            {editingReceiptGroupKey || (splitReceiptMode && !editingCostId) ? renderReceiptAllocationEditor() : null}
            <Stack spacing={1}>
              <Typography variant="subtitle2" fontWeight={600}>
                Invoice / Receipt
              </Typography>
              {costUploadError ? <Alert severity="warning">{costUploadError}</Alert> : null}
              {costUploadBusy ? <LinearProgress variant="determinate" value={costUploadProgress} /> : null}
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                {!costDraft.invoiceFileId ? (
                  <>
                    <Button
                      variant="outlined"
                      startIcon={<UploadFile fontSize="small" />}
                      onClick={() => openCostInvoicePicker()}
                      disabled={costSubmitting || costUploadBusy || !costPrerequisitesMet}
                    >
                      Upload Invoice
                    </Button>
                    <Button
                      variant="outlined"
                      startIcon={<UploadFile fontSize="small" />}
                      onClick={() => openCostInvoicePicker({ capture: true })}
                      disabled={costSubmitting || costUploadBusy || !costPrerequisitesMet}
                    >
                      Take Photo
                    </Button>
                  </>
                ) : null}
              </Stack>
              {costDraft.invoiceFileId ? (
                <Card variant="outlined">
                  <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                    <Stack spacing={1}>
                      <Box
                        sx={{
                          width: "100%",
                          height: 180,
                          borderRadius: 1,
                          bgcolor: "grey.100",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          overflow: "hidden",
                          border: "1px solid",
                          borderColor: "divider",
                          position: "relative",
                        }}
                      >
                        <Tooltip title="Remove file">
                          <span>
                            <IconButton
                              color="error"
                              onClick={() => {
                                if (costInvoicePreviewUrlRef.current) {
                                  URL.revokeObjectURL(costInvoicePreviewUrlRef.current);
                                  costInvoicePreviewUrlRef.current = null;
                                }
                                setAssistedCostSetupOpen(false);
                                setCostDraft((prev) => ({
                                  ...prev,
                                  invoiceFileId: null,
                                  invoiceFileName: "",
                                  invoicePreviewHref: null,
                                  invoicePreviewSrc: null,
                                  invoiceMimeType: null,
                                  invoiceSizeBytes: null,
                                }));
                              }}
                              disabled={costSubmitting || costUploadBusy}
                              aria-label="Remove file"
                              sx={{
                                position: "absolute",
                                top: 8,
                                right: 8,
                                zIndex: 2,
                                bgcolor: "rgba(255,255,255,0.85)",
                                "&:hover": { bgcolor: "rgba(255,255,255,1)" },
                              }}
                            >
                              <Delete />
                            </IconButton>
                          </span>
                        </Tooltip>
                        {(costDraft.invoicePreviewSrc || costDraft.invoicePreviewHref) &&
                        isPreviewableInvoiceMimeType(costDraft.invoiceMimeType) ? (
                          (costDraft.invoiceMimeType ?? "").toLowerCase().includes("pdf") ? (
                            <Stack spacing={1} alignItems="center" justifyContent="center" px={2}>
                              <PictureAsPdf color="action" sx={{ fontSize: 52 }} />
                              <Typography variant="caption" color="text.secondary" align="center">
                                PDF preview available
                              </Typography>
                            </Stack>
                          ) : (
                            <Box
                              component="img"
                              src={costDraft.invoicePreviewSrc || costDraft.invoicePreviewHref || ""}
                              alt={costDraft.invoiceFileName || "Attached invoice"}
                              sx={{ width: "100%", height: "100%", objectFit: "cover" }}
                            />
                          )
                        ) : (
                          <Stack spacing={1} alignItems="center" justifyContent="center" px={2}>
                            <InsertDriveFile color="action" sx={{ fontSize: 48 }} />
                            <Typography variant="caption" color="text.secondary" align="center">
                              Preview unavailable
                            </Typography>
                          </Stack>
                        )}
                      </Box>
                      <Stack direction="row" spacing={1} alignItems="flex-start">
                        <Box flexGrow={1}>
                          <Typography
                            variant="body2"
                            fontWeight={600}
                            noWrap
                            title={costDraft.invoiceFileName || `File #${costDraft.invoiceFileId}`}
                          >
                            {costDraft.invoiceFileName || `File #${costDraft.invoiceFileId}`}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {formatFileSize(costDraft.invoiceSizeBytes)}
                          </Typography>
                        </Box>
                      </Stack>
                      <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                        <Button
                          variant="outlined"
                          size="small"
                          onClick={() =>
                            handleOpenInvoicePreview({
                              id: costDraft.invoiceFileId,
                              originalName: costDraft.invoiceFileName || `File #${costDraft.invoiceFileId}`,
                              driveWebViewLink: costDraft.invoicePreviewSrc || costDraft.invoicePreviewHref,
                              mimeType: costDraft.invoiceMimeType,
                            })
                          }
                          disabled={
                            !(costDraft.invoicePreviewSrc || costDraft.invoicePreviewHref) ||
                            !isPreviewableInvoiceMimeType(costDraft.invoiceMimeType)
                          }
                        >
                          View Full Size
                        </Button>
                        <Button
                          variant="contained"
                          size="small"
                          onClick={() => setAssistedCostSetupOpen(true)}
                          disabled={!costDraft.invoiceFileId}
                        >
                          Assisted Setup
                        </Button>
                      </Stack>
                    </Stack>
                  </CardContent>
                </Card>
              ) : (
                <Typography variant="caption" color="text.secondary">
                  Optional. Upload a PDF/image or take a photo directly from the device camera.
                </Typography>
              )}
            </Stack>
            </Stack>
          </Box>
          <Box
            sx={{
              flex: "0 0 auto",
              bgcolor: "background.paper",
              borderTop: "1px solid",
              borderColor: "divider",
              px: { xs: 2, sm: 3 },
              py: 2,
            }}
          >
              <Stack direction="row" spacing={1} justifyContent="flex-end">
                <Button onClick={closeCostModal} disabled={costSubmitting}>
                  Cancel
                </Button>
                <Button variant="contained" onClick={handleSubmitCost} disabled={costSubmitting || costUploadBusy}>
                  {editingReceiptGroupKey ? "Save Shared Receipt" : editingCostId ? "Save Changes" : "Create Cost"}
                </Button>
              </Stack>
          </Box>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(receiptGroupDeleteTarget)}
        onClose={() => setReceiptGroupDeleteTarget(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogContent>
          <Stack spacing={2} pt={1}>
            <Typography variant="h6">Delete Receipt Allocations</Typography>
            <Typography variant="body2" color="text.secondary">
              Choose whether you want to remove only the allocations for this report or delete the whole shared receipt.
            </Typography>
            <Stack spacing={1}>
              <Button
                variant="outlined"
                color="warning"
                onClick={() => {
                  const target = receiptGroupDeleteTarget;
                  if (!target) {
                    return;
                  }
                  void handleDeleteReceiptGroupAllocationsForCurrentReport(target);
                }}
                disabled={costSubmitting}
              >
                Delete Allocations For This Report Only
              </Button>
              <Button
                variant="contained"
                color="error"
                onClick={() => {
                  const target = receiptGroupDeleteTarget;
                  if (!target?.receiptGroupKey) {
                    return;
                  }
                  void handleDeleteReceiptGroup(target.receiptGroupKey);
                }}
                disabled={costSubmitting}
              >
                Delete Whole Shared Receipt
              </Button>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReceiptGroupDeleteTarget(null)} disabled={costSubmitting}>
            Cancel
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={assistedCostSetupOpen && Boolean(costDraft.invoiceFileId)}
        onClose={() => {
          if (!costSubmitting) {
            setAssistedCostSetupOpen(false);
          }
        }}
        fullScreen
        fullWidth
        maxWidth={false}
        scroll="body"
        PaperProps={{
          sx: {
            bgcolor: "common.black",
            overflow: "hidden",
          },
        }}
      >
        <Box sx={{ display: "flex", flexDirection: "column", height: "100%", bgcolor: "common.black" }}>
          <Box sx={{ flex: "0 0 42%", minHeight: 240, bgcolor: "common.black" }}>
            <NightReportPhotoPreviewPanel
              preview={
                costDraft.invoiceFileId
                  ? {
                      src: costDraft.invoicePreviewSrc || costDraft.invoicePreviewHref || "",
                      name: costDraft.invoiceFileName || `File #${costDraft.invoiceFileId}`,
                      capturedAt: null,
                      downloadHref: costDraft.invoicePreviewSrc || costDraft.invoicePreviewHref || undefined,
                      mimeType: costDraft.invoiceMimeType ?? null,
                    }
                  : null
              }
              showCloseButton={false}
              showDownloadButton={false}
              showFileInfo={false}
              compactHeader
              bodyMinHeight={240}
            />
          </Box>
          <Box
            sx={{
              flex: "1 1 58%",
              minHeight: 0,
              overflow: "auto",
              bgcolor: "background.paper",
              px: { xs: 2, sm: 3 },
              pt: { xs: 2, sm: 3 },
              pb: 2,
            }}
          >
            <Stack spacing={2}>
              {!splitReceiptMode || editingCostId ? (
                <TextField
                  label="Amount"
                  type="number"
                  inputProps={{ min: 0, step: "0.01" }}
                  value={costDraft.amount}
                  onChange={(event) => setCostDraft((prev) => ({ ...prev, amount: event.target.value }))}
                  fullWidth
                  required
                />
              ) : (
                <TextField
                  label="Receipt Total"
                  type="number"
                  inputProps={{ min: 0, step: "0.01" }}
                  value={receiptTotalAmount}
                  onChange={(event) => setReceiptTotalAmount(event.target.value)}
                  fullWidth
                  required
                />
              )}
              {showReceiptAllocationEditor ? renderReceiptAllocationEditor() : null}
            </Stack>
          </Box>
          <Box
            sx={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 1.5,
              px: { xs: 2, sm: 3 },
              py: 2,
              bgcolor: "background.paper",
              borderTop: 1,
              borderColor: "divider",
            }}
          >
            <Button
              onClick={() => {
                if (!costSubmitting) {
                  setAssistedCostSetupOpen(false);
                }
              }}
              disabled={costSubmitting}
            >
              Cancel
            </Button>
            <Button variant="contained" onClick={handleSubmitCost} disabled={costSubmitting || costUploadBusy}>
              {editingReceiptGroupKey ? "Save Shared Receipt" : editingCostId ? "Save Changes" : "Create Cost"}
            </Button>
          </Box>
        </Box>
      </Dialog>
      <Dialog open={linkCostModalOpen} onClose={() => (!costSubmitting ? setLinkCostModalOpen(false) : undefined)} fullWidth maxWidth="md">
        <DialogContent>
          <Stack spacing={2} pt={1}>
            <Typography variant="h6">Link Existing Cost</Typography>
            {availableCostsError ? <Alert severity="warning">{availableCostsError}</Alert> : null}
            {availableCostsLoading ? (
              <Stack alignItems="center" py={2}>
                <CircularProgress size={28} />
              </Stack>
            ) : availableCosts.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No available costs found.
              </Typography>
            ) : (
              <Autocomplete<NightReportLinkableCost>
                options={availableCosts}
                value={selectedAvailableCost}
                onChange={(_, value) => setSelectedAvailableCost(value)}
                getOptionLabel={formatLinkableCostLabel}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                renderOption={(props, option) => (
                  <li {...props} key={option.id}>
                    {formatLinkableCostLabel(option)}
                  </li>
                )}
                renderInput={(params) => <TextField {...params} label="Available Costs" fullWidth />}
                fullWidth
              />
            )}
            <Stack direction="row" spacing={1} justifyContent="flex-end">
              <Button onClick={() => setLinkCostModalOpen(false)} disabled={costSubmitting}>
                Cancel
              </Button>
              <Button
                variant="contained"
                onClick={handleLinkExistingCost}
                disabled={costSubmitting || availableCostsLoading || !selectedAvailableCost}
              >
                Link Cost
              </Button>
            </Stack>
          </Stack>
        </DialogContent>
      </Dialog>
      <Dialog
        open={moveCostModalOpen}
        onClose={() => (!costSubmitting ? setMoveCostModalOpen(false) : undefined)}
        fullWidth
        maxWidth="md"
      >
        <DialogContent>
          <Stack spacing={2} pt={1}>
            <Typography variant="h6">Move Cost</Typography>
            {costDialogError ? <Alert severity="warning">{costDialogError}</Alert> : null}
            {moveCostTargetReports.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No other night reports are available as move targets.
              </Typography>
            ) : (
              <Autocomplete<NightReportSummary>
                options={moveCostTargetReports}
                value={selectedMoveTargetReport}
                onChange={(_, value) => setSelectedMoveTargetReport(value)}
                getOptionLabel={formatNightReportOptionLabel}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                renderOption={(props, option) => (
                  <li {...props} key={option.id}>
                    {formatNightReportOptionLabel(option)}
                  </li>
                )}
                renderInput={(params) => <TextField {...params} label="Target Night Report" fullWidth />}
                fullWidth
              />
            )}
            <Stack direction="row" spacing={1} justifyContent="flex-end">
              <Button
                onClick={() => {
                  setMoveCostModalOpen(false);
                  setSelectedMoveCostId(null);
                  setSelectedMoveTargetReport(null);
                  setCostDialogError(null);
                }}
                disabled={costSubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="contained"
                onClick={handleMoveCost}
                disabled={costSubmitting || !selectedMoveTargetReport || !selectedMoveCostId}
              >
                Move Cost
              </Button>
            </Stack>
          </Stack>
        </DialogContent>
      </Dialog>
      <NightReportPhotoPreviewDialog preview={activePhotoPreview} onClose={handleClosePhotoPreview} />
    </>
  );
};

export default VenueNumbersList;






