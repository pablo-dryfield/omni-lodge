import { uploadFinanceFile } from '../actions/financeActions';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Alert,
  FileInput,
  Modal,
  Button,
  Card,
  Divider,
  Group,
  Loader,
  Paper,
  TagsInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  PasswordInput,
  NumberInput,
  Title,
  ThemeIcon,
  Accordion,
  ActionIcon,
  Badge,
  Tabs,
} from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import { useMediaQuery } from "@mantine/hooks";
import {
  IconCalendarEvent,
  IconChartBar,
  IconDeviceFloppy,
  IconPlus,
  IconTrash,
  IconPencil,
  IconUsers,
  IconLink,
  IconPhoto,
  IconEye,
} from "@tabler/icons-react";
import { isAxiosError } from "axios";
import dayjs from "dayjs";
import { navigateToPage } from "../actions/navigationActions";
import { PageAccessGuard } from "../components/access/PageAccessGuard";
import AffiliateTable from "../components/affiliates/AffiliateTable";
import AffiliateDirectory from "../components/affiliates/AffiliateDirectory";
import AffiliateLinksPanel from "../components/affiliates/AffiliateLinksPanel";
import AffiliatePhotos from "../components/affiliates/AffiliatePhotos";
import AffiliatePartnerUpgradeModal from "../components/affiliates/AffiliatePartnerUpgradeModal";
import AffiliateChartSection from "../components/affiliates/AffiliateChartSection";
import { AffiliateCommissionRules } from "../components/affiliates/AffiliateCommissionRules";
import { PAGE_SLUGS } from "../constants/pageSlugs";
import { createUser, updateUser } from "../actions/userActions";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { GenericPageProps } from "../types/general/GenericPageProps";
import type { User } from "../types/users/User";
import type { UserType } from "../types/userTypes/UserType";
import axiosInstance from "../utils/axiosInstance";
import { affiliatePartnerDestination } from "../utils/affiliatePartnerDestination";
import { useActiveUsers } from "../api/users";
import {
  fetchAffiliateOverview,
  createAffiliatePayout,
  saveAffiliateAssignments,
  undoAffiliatePayout,
  type AffiliateAssignmentRule,
  type AffiliateOverviewResponse,
  type AffiliateUserSummary,
} from "../api/affiliates";
import type { FinanceAccount, FinanceCategory } from "../types/finance";

const PAGE_SLUG = PAGE_SLUGS.affiliates;
const AFFILIATE_BOOKING_TIMEZONE = "Europe/Warsaw";
const affiliateBookingDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: AFFILIATE_BOOKING_TIMEZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type DatePreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_week"
  | "last_7_days"
  | "last_14_days"
  | "this_month"
  | "last_month"
  | "all_time"
  | "custom";

type DateRangeValue = [Date | null, Date | null];

const DATE_PRESET_OPTIONS: Array<{ value: DatePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "this_week", label: "This week" },
  { value: "last_week", label: "Last week" },
  { value: "last_7_days", label: "Last 7 days" },
  { value: "last_14_days", label: "Last 14 days" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "all_time", label: "All time" },
  { value: "custom", label: "Custom" },
];

const formatMoney = (value: number, currency?: string | null): string => {
  if (currency === "PLN") {
    return `${new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)} z\u0142`;
  }

  if (currency) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  }

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
};

const formatCount = (value: number): string =>
  new Intl.NumberFormat("en-US", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
  }).format(value);

const formatDisplayRange = (range: DateRangeValue): string => {
  const [start, end] = range;
  if (!start || !end) {
    return "Select a range";
  }
  const startLabel = dayjs(start).format("MMM D, YYYY");
  const endLabel = dayjs(end).format("MMM D, YYYY");
  return startLabel === endLabel ? startLabel : `${startLabel} - ${endLabel}`;
};

const createRange = (start: Date, end: Date): DateRangeValue => [start, end];

const getPresetRange = (
  preset: Exclude<DatePreset, "custom">,
  reference: dayjs.Dayjs = dayjs(),
): DateRangeValue => {
  const today = reference.startOf("day");
  switch (preset) {
    case "today":
      return createRange(today.toDate(), today.toDate());
    case "yesterday": {
      const yesterday = today.subtract(1, "day");
      return createRange(yesterday.toDate(), yesterday.toDate());
    }
    case "this_week":
      return createRange(today.startOf("week").toDate(), today.toDate());
    case "last_week": {
      const lastWeekEnd = today.startOf("week").subtract(1, "day");
      return createRange(
        lastWeekEnd.startOf("week").toDate(),
        lastWeekEnd.toDate(),
      );
    }
    case "last_7_days": {
      const yesterday = today.subtract(1, "day");
      return createRange(
        yesterday.subtract(6, "day").toDate(),
        yesterday.toDate(),
      );
    }
    case "last_14_days": {
      const yesterday = today.subtract(1, "day");
      return createRange(
        yesterday.subtract(13, "day").toDate(),
        yesterday.toDate(),
      );
    }
    case "this_month":
      return createRange(today.startOf("month").toDate(), today.toDate());
    case "last_month": {
      const lastMonthEnd = today.startOf("month").subtract(1, "day");
      return createRange(
        lastMonthEnd.startOf("month").toDate(),
        lastMonthEnd.toDate(),
      );
    }
    case "all_time":
      return createRange(new Date("2000-01-01T00:00:00.000Z"), today.toDate());
  }
};

const MetricCard = ({
  label,
  value,
  description,
  icon,
}: {
  label: string;
  value: string;
  description?: string;
  icon: ReactNode;
}) => (
  <Card withBorder radius="lg" p="md" shadow="xs">
    <Stack gap={8} align="center">
      <Group gap={6} justify="center">
        <ThemeIcon radius="md" variant="light" size="sm">
          {icon}
        </ThemeIcon>
        <Text
          size="xs"
          tt="uppercase"
          fw={700}
          c="dimmed"
          ta="center"
          style={{ letterSpacing: "0.08em" }}
        >
          {label}
        </Text>
      </Group>
      <Text fw={800} fz={{ base: 20, sm: 28 }} ta="center">
        {value}
      </Text>
      {description ? (
        <Text size="sm" c="dimmed" ta="center">
          {description}
        </Text>
      ) : null}
    </Stack>
  </Card>
);

const BookingsPeopleCard = ({
  bookingCount,
  peopleCount,
}: {
  bookingCount: string;
  peopleCount: string;
}) => (
  <Card
    withBorder
    radius="lg"
    p="md"
    shadow="xs"
    style={{ gridColumn: "span 2" }}
  >
    <SimpleGrid cols={2} spacing="md" w="100%">
      <Stack gap={6} align="center">
        <Stack gap={2} align="center">
          <Text
            size="xs"
            tt="uppercase"
            fw={700}
            c="dimmed"
            ta="center"
            style={{ letterSpacing: "0.08em" }}
          >
            Bookings
          </Text>
          <Text fw={800} fz={{ base: 24, sm: 28 }} ta="center">
            {bookingCount}
          </Text>
        </Stack>
      </Stack>
      <Stack gap={6} align="center">
        <Stack gap={2} align="center">
          <Text
            size="xs"
            tt="uppercase"
            fw={700}
            c="dimmed"
            ta="center"
            style={{ letterSpacing: "0.08em" }}
          >
            People
          </Text>
          <Text fw={800} fz={{ base: 24, sm: 28 }} ta="center">
            {peopleCount}
          </Text>
        </Stack>
      </Stack>
    </SimpleGrid>
  </Card>
);

const SectionCard = ({
  title,
  icon,
  right,
  children,
}: {
  title: string;
  icon: ReactNode;
  right?: ReactNode;
  children: ReactNode;
}) => (
  <Card withBorder radius="lg" p="md" shadow="xs">
    <Stack gap="md">
      <Group justify="center" gap="sm" wrap="wrap">
        <Group gap="sm" wrap="nowrap" justify="center">
          <ThemeIcon radius="xl" variant="light" size="lg">
            {icon}
          </ThemeIcon>
          <Text fw={800} size="lg" ta="center">
            {title}
          </Text>
        </Group>
        {right ? (
          <Group justify="center" wrap="wrap">
            {right}
          </Group>
        ) : null}
      </Group>
      {children}
    </Stack>
  </Card>
);

const formatBookingDate = (value: string | null): string => {
  if (!value) {
    return "-";
  }
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format("MMM D, YYYY") : "-";
};

const formatBookingDateTime = (value: string | null): string => {
  if (!value) {
    return "-";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "-";
  }

  const parts = new Map(
    affiliateBookingDateTimeFormatter
      .formatToParts(parsed)
      .map((part) => [part.type, part.value]),
  );
  const year = parts.get("year");
  const month = parts.get("month");
  const day = parts.get("day");
  const hour = parts.get("hour");
  const minute = parts.get("minute");
  const second = parts.get("second");

  return year && month && day && hour && minute && second
    ? `${month} ${day}, ${year} ${hour}:${minute}:${second}`
    : "-";
};

const normalizeRule = (
  rule: AffiliateAssignmentRule,
): AffiliateAssignmentRule => ({
  ...rule,
  utmSource: rule.utmSource?.trim() ? rule.utmSource.trim() : null,
  utmMedium: rule.utmMedium?.trim() ? rule.utmMedium.trim() : null,
  utmCampaign: rule.utmCampaign?.trim() ? rule.utmCampaign.trim() : null,
  notes: rule.notes?.trim() ? rule.notes.trim() : null,
});

const parseCsvValues = (value: string | null): string[] =>
  value
    ? value
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
    : [];

const makeRuleId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `rule-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const buildEmptyRule = (
  source:
    | Pick<AffiliateOverviewResponse, "affiliateUsers" | "currentUser">
    | null
    | undefined,
): AffiliateAssignmentRule => ({
  id: makeRuleId(),
  userId: source?.affiliateUsers?.[0]?.id ?? source?.currentUser.id ?? 0,
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
  notes: null,
});

type AffiliateUserFormState = {
  firstName: string;
  lastName: string;
  email: string;
  username: string;
  password: string;
  affiliateCommissionPerPerson: string;
};

const INITIAL_AFFILIATE_USER_FORM: AffiliateUserFormState = {
  firstName: "",
  lastName: "",
  email: "",
  username: "",
  password: "",
  affiliateCommissionPerPerson: "20",
};

type AffiliatePayoutFormState = {
  accountId: string;
  categoryId: string;
  paidDate: Date | null;
  note: string;
};

const INITIAL_AFFILIATE_PAYOUT_FORM: AffiliatePayoutFormState = {
  accountId: "",
  categoryId: "",
  paidDate: new Date(),
  note: "",
};

const normalizeText = (value?: string | null): string => (value ?? "").trim();

const extractErrorMessage = (error: unknown): string => {
  if (isAxiosError(error)) {
    const payload = error.response?.data as unknown;

    if (
      Array.isArray(payload) &&
      payload[0] &&
      typeof payload[0] === "object"
    ) {
      const firstEntry = payload[0] as { message?: unknown };
      if (typeof firstEntry.message === "string" && firstEntry.message.trim()) {
        return firstEntry.message;
      }
    }

    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const normalizedPayload = payload as {
        message?: unknown;
        errors?: Array<{ msg?: unknown; message?: unknown }>;
      };
      if (
        typeof normalizedPayload.message === "string" &&
        normalizedPayload.message.trim()
      ) {
        return normalizedPayload.message;
      }
      if (
        Array.isArray(normalizedPayload.errors) &&
        normalizedPayload.errors[0]
      ) {
        const firstError = normalizedPayload.errors[0];
        if (typeof firstError.msg === "string" && firstError.msg.trim()) {
          return firstError.msg;
        }
        if (
          typeof firstError.message === "string" &&
          firstError.message.trim()
        ) {
          return firstError.message;
        }
      }
    }

    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Unexpected error occurred";
};

const extractCreatedUserId = (payload: unknown): number | null => {
  if (Array.isArray(payload) && payload.length > 0) {
    const first = payload[0] as { id?: unknown };
    return typeof first?.id === "number" ? first.id : null;
  }
  if (payload && typeof payload === "object") {
    const maybe = payload as { id?: unknown };
    return typeof maybe.id === "number" ? maybe.id : null;
  }
  return null;
};

const AffiliatesPage = ({ title, embedded = false, previewAffiliateId, sectionOnly, focusedAffiliateId, initialDates }: GenericPageProps & {
  embedded?: boolean; previewAffiliateId?: number | null; sectionOnly?: "payouts"; focusedAffiliateId?: number; initialDates?: [string, string];
}) => {
  const dispatch = useAppDispatch();
  const affiliatePartner = useAppSelector(state => state.session.affiliatePartner);
  const [upgradeUser, setUpgradeUser] = useState<AffiliateUserSummary | null>(null);
  const sectionParam = embedded ? "affiliateSection" : "section";
  const isMobile = useMediaQuery("(max-width: 48em)");
  const [preset, setPreset] = useState<DatePreset>(initialDates ? "custom" : "this_month");
  const [range, setRange] = useState<DateRangeValue>(() =>
    initialDates ? [dayjs(initialDates[0]).toDate(), dayjs(initialDates[1]).toDate()] : getPresetRange("this_month"),
  );
  const viewAsAffiliate = useMemo(() => {
    if (previewAffiliateId) return previewAffiliateId;
    const id = Number(new URLSearchParams(window.location.search).get("viewAsAffiliate"));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }, [previewAffiliateId]);
  const [section, setSectionState] = useState<string | null>(() => {
    const value = new URLSearchParams(window.location.search).get(sectionParam);
    return ["overview", "bookings", "payouts", "assignments", "links", "photos"].includes(value ?? "")
      ? value
      : "overview";
  });
  const setSection = useCallback((value: string | null) => {
    setSectionState(value);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(sectionParam, value);
    else url.searchParams.delete(sectionParam);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [sectionParam]);
  const [editingRule, setEditingRule] = useState<string | null>(null);
  const [accountStatus, setAccountStatus] = useState("active");
  const [affiliateFilter, setAffiliateFilter] = useState<string>(focusedAffiliateId ? String(focusedAffiliateId) : "all");
  const [data, setData] = useState<AffiliateOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [draftRules, setDraftRules] = useState<AffiliateAssignmentRule[]>([]);
  const [createAffiliateUserOpen, setCreateAffiliateUserOpen] = useState(false);
  const [createAffiliateUserForm, setCreateAffiliateUserForm] =
    useState<AffiliateUserFormState>(INITIAL_AFFILIATE_USER_FORM);
  const [createAffiliateUserError, setCreateAffiliateUserError] = useState<
    string | null
  >(null);
  const [createAffiliateUserLoading, setCreateAffiliateUserLoading] =
    useState(false);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [payoutInvoice, setPayoutInvoice] = useState<File | null>(null);
  const [payoutInvoiceId, setPayoutInvoiceId] = useState<number | null>(null);
  const [payoutForm, setPayoutForm] = useState<AffiliatePayoutFormState>(
    INITIAL_AFFILIATE_PAYOUT_FORM,
  );
  const [payoutError, setPayoutError] = useState<string | null>(null);
  const [payoutSuccess, setPayoutSuccess] = useState<string | null>(null);
  const [payoutReceiptAccessPath, setPayoutReceiptAccessPath] = useState<
    string | null
  >(null);
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [undoPayoutId, setUndoPayoutId] = useState<number | null>(null);
  const [financeAccounts, setFinanceAccounts] = useState<FinanceAccount[]>([]);
  const [financeCategories, setFinanceCategories] = useState<FinanceCategory[]>(
    [],
  );
  const [userTypes, setUserTypes] = useState<Partial<UserType>[]>([]);
  const initializedDraftRulesRef = useRef(false);
  const lastLoadedOverviewKeyRef = useRef<string | null>(null);
  const canManageAssignments = Boolean(data?.currentUser.canManageAssignments);
  const assignmentsChanged =
    Boolean(data) &&
    JSON.stringify(draftRules.map(normalizeRule)) !==
      JSON.stringify((data?.assignments.rules ?? []).map(normalizeRule));
  const activeUsersQuery = useActiveUsers({ enabled: canManageAssignments });

  useEffect(() => {
    if (!embedded) dispatch(navigateToPage("Affiliates"));
    if (!embedded && affiliatePartner) {
      window.location.replace(affiliatePartnerDestination(affiliatePartner.partnerId, window.location.search));
    }
  }, [dispatch, title, embedded, affiliatePartner, viewAsAffiliate, section]);

  useEffect(() => {
    let active = true;

    const loadUserTypes = async () => {
      try {
        const response = await axiosInstance.get<
          Array<{ data?: Partial<UserType>[] }>
        >("/userTypes", {
          withCredentials: true,
        });
        if (!active) {
          return;
        }
        const nextUserTypes = Array.isArray(response.data?.[0]?.data)
          ? response.data[0].data
          : [];
        setUserTypes(nextUserTypes);
      } catch {
        if (!active) {
          return;
        }
        setUserTypes([]);
      }
    };

    void loadUserTypes();

    return () => {
      active = false;
    };
  }, []);

  const selectedAffiliateUserId =
    affiliateFilter === "all" ? null : Number(affiliateFilter);
  const startDate = useMemo(
    () => dayjs(range[0] ?? new Date()).format("YYYY-MM-DD"),
    [range],
  );
  const endDate = useMemo(
    () => dayjs(range[1] ?? range[0] ?? new Date()).format("YYYY-MM-DD"),
    [range],
  );
  const overviewKey = useMemo(
    () =>
      `${startDate}|${endDate}|${selectedAffiliateUserId == null ? "all" : selectedAffiliateUserId}`,
    [endDate, selectedAffiliateUserId, startDate],
  );
  const directoryUsers = useMemo(
    () => (data?.currentUser.canManageAssignments ? data.assignmentUsers : data?.affiliateUsers) ?? [],
    [data],
  );
  const affiliateOptions = useMemo(
    () => [
      { value: "all", label: "All affiliates" },
      ...directoryUsers
        .filter(
          (u) =>
            accountStatus === "all" ||
            u.status === (accountStatus === "active") ||
            u.id === selectedAffiliateUserId,
        )
        .map((affiliate) => ({
          value: String(affiliate.id),
          label: `${affiliate.fullName || `User ${affiliate.id}`}${affiliate.status ? "" : " (inactive)"}`,
        })),
    ],
    [directoryUsers, accountStatus, selectedAffiliateUserId],
  );
  const assignmentUserOptions = useMemo(() => {
    const optionMap = new Map<string, string>();

    directoryUsers.forEach((affiliate) => {
      optionMap.set(
        String(affiliate.id),
        `${affiliate.fullName || `User ${affiliate.id}`}${affiliate.status ? "" : " (inactive)"}`,
      );
    });

    (activeUsersQuery.data ?? []).forEach((user) => {
      const fullName = [user.firstName, user.lastName]
        .filter(Boolean)
        .join(" ")
        .trim();
      const label = fullName || user.email || `User ${user.id}`;
      if (!optionMap.has(String(user.id))) {
        optionMap.set(String(user.id), label);
      }
    });

    draftRules.forEach((rule) => {
      if (!optionMap.has(String(rule.userId)))
        optionMap.set(String(rule.userId), `Unavailable user #${rule.userId}`);
    });
    return Array.from(optionMap.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [activeUsersQuery.data, directoryUsers, draftRules]);
  const affiliateUserTypeId = useMemo(() => {
    const affiliateType = userTypes.find((userType) => {
      const slug = normalizeText(userType.slug).toLowerCase();
      const name = normalizeText(userType.name).toLowerCase();
      return slug === "affiliate" || name === "affiliate";
    });
    return typeof affiliateType?.id === "number" ? affiliateType.id : null;
  }, [userTypes]);

  const loadOverview = useCallback(
    async (
      start: string,
      end: string,
      affiliateUserId: number | null,
      options?: { force?: boolean; keepCurrentData?: boolean },
    ) => {
      const nextKey = `${start}|${end}|${affiliateUserId == null ? "all" : affiliateUserId}`;
      if (!options?.force && lastLoadedOverviewKeyRef.current === nextKey) {
        return null;
      }

      lastLoadedOverviewKeyRef.current = nextKey;
      setLoading(true);
      setError(null);

      try {
        const next = await fetchAffiliateOverview(start, end, affiliateUserId, viewAsAffiliate);
        setData(next);
        if (!initializedDraftRulesRef.current) {
          setDraftRules(next.assignments.rules);
          initializedDraftRulesRef.current = true;
        }
        if (!next.currentUser.canManageAssignments) {
          setAffiliateFilter("all");
        }
        return next;
      } catch (err: unknown) {
        lastLoadedOverviewKeyRef.current = null;
        const message = isAxiosError(err)
          ? (err.response?.data?.message ?? err.message)
          : "Unable to load affiliate overview";
        setError(message);
        if (!options?.keepCurrentData) {
          setData(null);
        }
        return null;
      } finally {
        setLoading(false);
      }
    },
    [viewAsAffiliate],
  );

  useEffect(() => {
    if (!canManageAssignments) {
      setFinanceAccounts([]);
      setFinanceCategories([]);
      return;
    }

    let active = true;

    const loadFinanceOptions = async () => {
      try {
        const [accountsResponse, categoriesResponse] = await Promise.all([
          axiosInstance.get<FinanceAccount[]>("/finance/accounts", {
            withCredentials: true,
          }),
          axiosInstance.get<FinanceCategory[]>("/finance/categories", {
            withCredentials: true,
          }),
        ]);
        if (!active) {
          return;
        }
        setFinanceAccounts(
          Array.isArray(accountsResponse.data)
            ? accountsResponse.data.filter((account) => account.isActive)
            : [],
        );
        setFinanceCategories(
          Array.isArray(categoriesResponse.data)
            ? categoriesResponse.data.filter(
                (category) => category.isActive && category.kind === "expense",
              )
            : [],
        );
      } catch {
        if (!active) {
          return;
        }
        setFinanceAccounts([]);
        setFinanceCategories([]);
      }
    };

    void loadFinanceOptions();

    return () => {
      active = false;
    };
  }, [canManageAssignments]);

  useEffect(() => {
    let active = true;

    const load = async () => {
      const next = await loadOverview(
        startDate,
        endDate,
        selectedAffiliateUserId,
      );
      if (!active || !next) {
        return;
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [loadOverview, overviewKey, selectedAffiliateUserId, startDate, endDate]);

  const applyPreset = (value: Exclude<DatePreset, "custom">) => {
    setPreset(value);
    setRange(getPresetRange(value));
  };

  const addRule = () => {
    const rule = buildEmptyRule({
      affiliateUsers: directoryUsers.filter((u) => u.status),
      currentUser: data!.currentUser,
    });
    setDraftRules((current) => [...current, rule]);
    setEditingRule(rule.id);
  };

  const updateRule = (
    ruleId: string,
    patch: Partial<AffiliateAssignmentRule>,
  ) => {
    setDraftRules((current) =>
      current.map((rule) =>
        rule.id === ruleId ? normalizeRule({ ...rule, ...patch }) : rule,
      ),
    );
  };

  const removeRule = (ruleId: string) => {
    setDraftRules((current) => current.filter((rule) => rule.id !== ruleId));
  };

  const handleSaveAssignments = async () => {
    try {
      setSaving(true);
      setSaveError(null);
      const cleanedRules = draftRules
        .map((rule) => normalizeRule(rule))
        .filter((rule) => rule.userId > 0);
      await saveAffiliateAssignments(cleanedRules, data?.assignments.revision);
      const refreshed = await loadOverview(
        startDate,
        endDate,
        selectedAffiliateUserId,
        { force: true, keepCurrentData: true },
      );
      if (!refreshed) {
        throw new Error(
          "Unable to refresh affiliate overview after saving assignments",
        );
      }
      setData(refreshed);
      setDraftRules(refreshed.assignments.rules);
    } catch (err: unknown) {
      const message = isAxiosError(err)
        ? (err.response?.data?.message ?? err.message)
        : "Unable to save affiliate assignments";
      setSaveError(message);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAffiliateUser = async () => {
    const firstName = createAffiliateUserForm.firstName.trim();
    const lastName = createAffiliateUserForm.lastName.trim();
    const email = createAffiliateUserForm.email.trim();
    const username = createAffiliateUserForm.username.trim();
    const password = createAffiliateUserForm.password.trim();
    const affiliateCommissionPerPerson = Number(
      createAffiliateUserForm.affiliateCommissionPerPerson,
    );

    if (!firstName) {
      setCreateAffiliateUserError("First name is required.");
      return;
    }
    if (!lastName) {
      setCreateAffiliateUserError("Last name is required.");
      return;
    }
    if (!email) {
      setCreateAffiliateUserError("Email is required.");
      return;
    }
    if (!username) {
      setCreateAffiliateUserError("Username is required.");
      return;
    }
    if (password.length < 8) {
      setCreateAffiliateUserError("Password must be at least 8 characters.");
      return;
    }
    if (
      !Number.isFinite(affiliateCommissionPerPerson) ||
      affiliateCommissionPerPerson < 0
    ) {
      setCreateAffiliateUserError(
        "Commission per person must be a valid positive amount.",
      );
      return;
    }
    if (!affiliateUserTypeId) {
      setCreateAffiliateUserError(
        "Affiliate role was not found. Check the user type catalog.",
      );
      return;
    }

    setCreateAffiliateUserLoading(true);
    setCreateAffiliateUserError(null);
    setSaveError(null);

    try {
      const createPayload: Partial<User> = {
        firstName,
        lastName,
        email,
        username,
        password,
      };

      const createResult = await dispatch(createUser(createPayload)).unwrap();
      const createdUserId = extractCreatedUserId(createResult);

      if (!createdUserId) {
        throw new Error(
          "The new affiliate user was created without a valid ID.",
        );
      }

      await dispatch(
        updateUser({
          userId: createdUserId,
          userData: {
            userTypeId: affiliateUserTypeId,
            status: true,
            affiliateCommissionRate: affiliateCommissionPerPerson,
          },
        }),
      ).unwrap();

      const refreshed = await loadOverview(
        startDate,
        endDate,
        selectedAffiliateUserId,
        { force: true, keepCurrentData: true },
      );
      if (!refreshed) {
        throw new Error(
          "Unable to refresh affiliate overview after creating the affiliate user",
        );
      }
      setData(refreshed);
      setDraftRules(refreshed.assignments.rules);
      setCreateAffiliateUserForm(INITIAL_AFFILIATE_USER_FORM);
      setCreateAffiliateUserOpen(false);
    } catch (err: unknown) {
      setCreateAffiliateUserError(extractErrorMessage(err));
    } finally {
      setCreateAffiliateUserLoading(false);
    }
  };

  const handleOpenPayoutModal = () => {
    setPayoutError(null);
    setPayoutSuccess(null);
    setPayoutReceiptAccessPath(null);
    setPayoutForm(INITIAL_AFFILIATE_PAYOUT_FORM);
    setPayoutInvoice(null); setPayoutInvoiceId(null);
    setPayoutModalOpen(true);
  };

  const handleCreatePayout = async () => {
    if (!selectedAffiliateUserId) {
      setPayoutError("Select a specific affiliate before creating a payout.");
      return;
    }
    if (!payoutForm.accountId) {
      setPayoutError("Finance account is required.");
      return;
    }
    if (!payoutForm.categoryId) {
      setPayoutError("Expense category is required.");
      return;
    }
    if (!payoutForm.paidDate) {
      setPayoutError("Paid date is required.");
      return;
    }

    try {
      setPayoutLoading(true);
      setPayoutError(null);
      setPayoutSuccess(null);
      setPayoutReceiptAccessPath(null);
      let invoiceFileId = payoutInvoiceId;
      if (payoutInvoice && !invoiceFileId) {
        const formData = new FormData(); formData.append('file', payoutInvoice);
        const uploaded = await dispatch(uploadFinanceFile({ formData })).unwrap();
        invoiceFileId = uploaded.id; setPayoutInvoiceId(uploaded.id);
      }
      const payout = await createAffiliatePayout({
        affiliateUserId: selectedAffiliateUserId,
        startDate,
        endDate,
        accountId: Number(payoutForm.accountId),
        categoryId: Number(payoutForm.categoryId),
        paidDate: dayjs(payoutForm.paidDate).format("YYYY-MM-DD"),
        note: payoutForm.note.trim() || null,
        invoiceFileId,
      });
      await loadOverview(startDate, endDate, selectedAffiliateUserId, {
        force: true,
        keepCurrentData: true,
      });
      setPayoutModalOpen(false);
      setPayoutForm(INITIAL_AFFILIATE_PAYOUT_FORM);
      setPayoutSuccess(
        payout.receipt
          ? `${payout.affiliateUserName} will receive a required payment confirmation popup for photo evidence and e-signature.`
          : "Affiliate payout created. No staff receipt request was needed because this affiliate does not have a staff profile.",
      );
      setPayoutReceiptAccessPath(payout.receipt?.accessPath ?? null);
    } catch (err: unknown) {
      setPayoutSuccess(null);
      setPayoutReceiptAccessPath(null);
      setPayoutError(extractErrorMessage(err));
    } finally {
      setPayoutLoading(false);
    }
  };

  const handleUndoPayout = async (payoutLogId: number) => {
    try {
      setUndoPayoutId(payoutLogId);
      setPayoutError(null);
      setPayoutSuccess(null);
      setPayoutReceiptAccessPath(null);
      await undoAffiliatePayout(payoutLogId);
      await loadOverview(startDate, endDate, selectedAffiliateUserId, {
        force: true,
        keepCurrentData: true,
      });
      setPayoutSuccess(
        "Payout undone. Any linked confirmation request was cancelled; existing evidence remains in its audit record.",
      );
    } catch (err: unknown) {
      setPayoutSuccess(null);
      setPayoutReceiptAccessPath(null);
      setPayoutError(extractErrorMessage(err));
    } finally {
      setUndoPayoutId(null);
    }
  };

  const revenueCurrency =
    data?.bookings.find((booking) => booking.currency)?.currency ?? "PLN";
  const isAffiliateViewer =
    (data?.currentUser.roleSlug ?? "").trim().toLowerCase() === "affiliate";
  const showRevenueDetails = !isAffiliateViewer;
  const utmCatalog = data?.utmCatalog ?? {
    utmSource: [],
    utmMedium: [],
    utmCampaign: [],
  };
  const payoutAccountOptions = financeAccounts.map((account) => ({
    value: String(account.id),
    label: `${account.name} (${account.currency})`,
  }));
  const payoutCategoryOptions = financeCategories.map((category) => ({
    value: String(category.id),
    label: category.name,
  }));
  const selectedAffiliate =
    directoryUsers.find(
      (affiliate) => affiliate.id === selectedAffiliateUserId,
    ) ?? null;
  const selectedStaffAffiliateRequiresPays = Boolean(
    canManageAssignments &&
      selectedAffiliate?.hasStaffProfile &&
      data &&
      data.summary.commissionOutstandingTotal > 0,
  );
  const canPaySelectedAffiliate = Boolean(
    canManageAssignments &&
      selectedAffiliateUserId != null &&
      !selectedAffiliate?.hasStaffProfile &&
      data &&
      data.summary.commissionOutstandingTotal > 0,
  );

  const sourceRows = data?.sourceBreakdown ?? [];
  const mediumRows = data?.mediumBreakdown ?? [];
  const campaignRows = data?.campaignBreakdown ?? [];
  const bookings = useMemo(() => data?.bookings ?? [], [data?.bookings]);
  const peopleCount = useMemo(
    () =>
      bookings.reduce(
        (sum, booking) =>
          sum +
          (Number.isFinite(booking.partySizeTotal)
            ? booking.partySizeTotal
            : 0),
        0,
      ),
    [bookings],
  );

  return (
    <PageAccessGuard pageSlug={PAGE_SLUG}>
      <Stack gap="md" maw={1600} mx="auto" w="100%">
        {viewAsAffiliate && !embedded && (
          <Alert color="violet" icon={<IconEye size={20} />}>
            <Group justify="space-between" align="center">
              <Text fw={600} ta="center" style={{ flex: 1 }}>
                Affiliate page preview · {data?.affiliateUsers.find(user => user.id === viewAsAffiliate)?.fullName ?? `Affiliate ${viewAsAffiliate}`} · Read only
              </Text>
              <Button
                variant="light"
                color="violet"
                size="xs"
                fullWidth={Boolean(isMobile)}
                onClick={() => {
                  const url = new URL(window.location.href);
                  url.searchParams.delete("viewAsAffiliate");
                  window.location.assign(url.href);
                }}
              >
                Exit preview
              </Button>
            </Group>
          </Alert>
        )}
        <Paper withBorder radius="lg" p="md" shadow="xs">
          <Stack gap="md">
            {!embedded && <Group justify="center" align="center">
              <Group gap="sm" wrap="nowrap" justify="center">
                <ThemeIcon
                  size={isMobile ? 42 : 48}
                  radius="xl"
                  variant="filled"
                  color="dark"
                >
                  <IconChartBar size={isMobile ? 22 : 26} />
                </ThemeIcon>
                <Stack gap={0} align="center">
                  <Title order={isMobile ? 2 : 1}>{title}</Title>
                </Stack>
              </Group>
            </Group>}

            {canManageAssignments && !focusedAffiliateId ? (
              <Group justify="center">
                <Select
                  aria-label="Account status"
                  value={accountStatus}
                  onChange={(v) => setAccountStatus(v ?? "active")}
                  data={[
                    { value: "active", label: "Active accounts" },
                    { value: "inactive", label: "Inactive accounts" },
                    { value: "all", label: "All accounts" },
                  ]}
                  allowDeselect={false}
                  styles={{ input: { textAlign: "center" } }}
                />
                <Select
                  aria-label="Affiliate account"
                  searchable
                  data={affiliateOptions}
                  value={affiliateFilter}
                  onChange={(value) => setAffiliateFilter(value ?? "all")}
                  w={isMobile ? "100%" : 260}
                  checkIconPosition="right"
                  allowDeselect={false}
                  styles={{
                    input: { textAlign: "center", fontWeight: 700 },
                    dropdown: { textAlign: "center" },
                    options: { textAlign: "center" },
                    option: {
                      justifyContent: "center",
                      textAlign: "center",
                      fontWeight: 600,
                    },
                  }}
                />
              </Group>
            ) : null}

            <Stack gap="sm" mx="auto" style={{ width: "100%", maxWidth: 860 }}>
              <Group gap="sm" wrap="wrap" align="center" justify="center">
                <Select
                  value={preset}
                  onChange={(value) => {
                    if (!value) {
                      return;
                    }
                    if (value === "custom") {
                      setPreset("custom");
                      return;
                    }
                    applyPreset(value as Exclude<DatePreset, "custom">);
                  }}
                  data={DATE_PRESET_OPTIONS}
                  placeholder="This Month"
                  size={isMobile ? "xs" : "sm"}
                  w={isMobile ? "100%" : 220}
                  checkIconPosition="right"
                  allowDeselect={false}
                  styles={{
                    input: { textAlign: "center", fontWeight: 700 },
                    dropdown: { textAlign: "center" },
                    options: { textAlign: "center" },
                    option: {
                      justifyContent: "center",
                      textAlign: "center",
                      fontWeight: 600,
                    },
                  }}
                />
                {preset === "custom" && (
                  <DatePickerInput
                    type="range"
                    value={range}
                    onChange={(nextRange) => {
                      const normalized: DateRangeValue = [
                        nextRange[0] ?? null,
                        nextRange[1] ?? null,
                      ];
                      setPreset("custom");
                      setRange(normalized);
                    }}
                    placeholder="Select custom range"
                    size={isMobile ? "xs" : "sm"}
                    valueFormat="YYYY-MM-DD"
                    clearable
                    w={isMobile ? "100%" : 280}
                    styles={{
                      input: { textAlign: "center" },
                    }}
                  />
                )}
              </Group>

              <Text size="sm" c="dimmed" ta="center">
                {formatDisplayRange(range)}
              </Text>
            </Stack>
          </Stack>
        </Paper>

        {error ? (
          <Alert color="red" radius="lg" title="Affiliate overview unavailable">
            {error}
          </Alert>
        ) : null}

        {saveError ? (
          <Alert color="red" radius="lg" title="Assignment save failed">
            {saveError}
          </Alert>
        ) : null}

        {loading && !data ? (
          <Group justify="center" py="xl">
            <Loader />
          </Group>
        ) : null}

        {data ? (
          <>
            {!sectionOnly && (
            <SimpleGrid
              cols={{ base: 2, sm: 3, lg: showRevenueDetails ? 6 : 5 }}
              spacing="md"
            >
              <BookingsPeopleCard
                bookingCount={formatCount(data.summary.bookingCount)}
                peopleCount={formatCount(peopleCount)}
              />
              {showRevenueDetails ? (
                <MetricCard
                  label="Revenue"
                  value={formatMoney(
                    data.summary.revenueTotal,
                    revenueCurrency,
                  )}
                  icon={<IconChartBar size={18} />}
                />
              ) : null}
              <MetricCard
                label="Commission"
                value={formatMoney(
                  data.summary.commissionTotal,
                  revenueCurrency,
                )}
                icon={<IconDeviceFloppy size={18} />}
              />
              <MetricCard
                label="Outstanding"
                value={formatMoney(
                  data.summary.commissionOutstandingTotal,
                  revenueCurrency,
                )}
                icon={<IconChartBar size={18} />}
              />
              <MetricCard
                label="Paid"
                value={formatMoney(
                  data.summary.commissionPaidTotal,
                  revenueCurrency,
                )}
                icon={<IconUsers size={18} />}
              />
            </SimpleGrid>
            )}

            <Tabs
              value={sectionOnly ?? section}
              onChange={setSection}
              keepMounted={false}
              radius="md"
            >
              {!sectionOnly && (
              <Tabs.List
                grow
                mb="md"
                style={{
                  display: "grid",
                  gridTemplateColumns: `repeat(${isMobile ? 2 : canManageAssignments ? 6 : 5},minmax(0,1fr))`,
                }}
              >
                <Tabs.Tab value="overview">Overview</Tabs.Tab>
                <Tabs.Tab value="bookings">
                  Bookings{" "}
                  <Badge size="sm" variant="light">
                    {bookings.length}
                  </Badge>
                </Tabs.Tab>
                <Tabs.Tab value="payouts">Payouts</Tabs.Tab>
                <Tabs.Tab value="links" leftSection={<IconLink size={16}/>}>Affiliate Links</Tabs.Tab>
                <Tabs.Tab value="photos" leftSection={<IconPhoto size={16}/>}>Photos</Tabs.Tab>
                {canManageAssignments && (
                  <Tabs.Tab value="assignments">
                    Assignments{" "}
                    <Badge size="sm" variant="light">
                      {draftRules.length}
                      {assignmentsChanged ? " · unsaved" : ""}
                    </Badge>
                  </Tabs.Tab>
                )}
              </Tabs.List>
              )}
              <Tabs.Panel value="overview">
                <Stack gap="md">
                  {canManageAssignments && (
                    <SectionCard
                      title="Affiliate directory"
                      icon={<IconUsers size={18} />}
                      right={
                        <Button
                          size="sm"
                          leftSection={<IconPlus size={16} />}
                          onClick={() => {
                            setCreateAffiliateUserError(null);
                            setCreateAffiliateUserForm(
                              INITIAL_AFFILIATE_USER_FORM,
                            );
                            setCreateAffiliateUserOpen(true);
                          }}
                        >
                          Create affiliate
                        </Button>
                      }
                    >
                      <AffiliateDirectory
                        users={directoryUsers}
                        rules={draftRules}
                        bookings={bookings}
                        currency={revenueCurrency}
                        status={accountStatus}
                        onUpgrade={user => {
                          if (user.partnerAffiliation) {
                            window.location.assign(`/partners?partnerId=${user.partnerAffiliation.partnerId}&tab=bookings&affiliateUserId=${user.id}`);
                          } else setUpgradeUser(user);
                        }}
                        onPreview={(id) => {
                          const url = new URL(window.location.href);
                          url.searchParams.set("viewAsAffiliate", String(id));
                          url.searchParams.set("section", "overview");
                          window.location.assign(url.href);
                        }}
                        onSelect={(id) => {
                          setAffiliateFilter(String(id));
                          setSection("bookings");
                        }}
                      />
                    </SectionCard>
                  )}
                  <AffiliateChartSection
                    data={data.dailySeries}
                    formatCount={formatCount}
                    formatMoney={formatMoney}
                    revenueCurrency={revenueCurrency}
                    isMobile={Boolean(isMobile)}
                    showRevenue={showRevenueDetails}
                    sectionCard={(children) => (
                      <SectionCard
                        title={
                          showRevenueDetails
                            ? "Sales trend"
                            : "Commission trend"
                        }
                        icon={<IconChartBar size={18} />}
                      >
                        {children}
                      </SectionCard>
                    )}
                  />
                </Stack>
              </Tabs.Panel>
              <Tabs.Panel value="photos"><AffiliatePhotos key={viewAsAffiliate} viewAsAffiliate={viewAsAffiliate} /></Tabs.Panel>
              <Tabs.Panel value="links">
                <AffiliateLinksPanel
                  viewAsAffiliate={viewAsAffiliate}
                  onSaved={() => {
                    void loadOverview(startDate, endDate, selectedAffiliateUserId, {
                      force: true,
                      keepCurrentData: true,
                    }).then(next => {
                      if (next && !assignmentsChanged) setDraftRules(next.assignments.rules);
                    });
                  }}
                />
              </Tabs.Panel>
              <Tabs.Panel value="bookings">
                <Stack gap="md">
                  <SectionCard
                    title="Bookings"
                    icon={<IconUsers size={18} />}
                    right={
                      <AffiliateCommissionRules
                        rules={data.commissionRules ?? []}
                      />
                    }
                  >
                    <AffiliateTable
                      name="bookings"
                      rows={bookings}
                      rowKey={(b) => b.id}
                      initialSort="date"
                      initialDescending
                      columns={[
                        {
                          key: "date",
                          label: "Booked \u00b7 Warsaw",
                          value: (b) => b.sourceReceivedAt,
                          render: (b) =>
                            formatBookingDateTime(b.sourceReceivedAt),
                        },
                        {
                          key: "reference",
                          label: "Booking",
                          value: (b) => b.platformBookingId,
                        },
                        {
                          key: "guest",
                          label: "Guest",
                          value: (b) => b.guestName,
                        },
                        {
                          key: "product",
                          label: "Experience",
                          value: (b) => b.productName,
                        },
                        {
                          key: "guests",
                          label: "Guests",
                          value: (b) => b.partySizeTotal,
                        },
                        {
                          key: "rate",
                          label: "Rate / guest",
                          value: (b) => b.affiliateCommissionPerPerson,
                          render: (b) =>
                            b.commissionSource === 'partner_agreement' || b.commissionSource === 'partner_settlement'
                              ? <Badge color="violet" variant="light">{b.commissionSource === 'partner_settlement' ? 'Partner statement' : 'Partner agreement'}</Badge>
                              : b.affiliateCommissionPerPerson == null
                              ? "\u2014"
                              : formatMoney(
                                  b.affiliateCommissionPerPerson,
                                  b.currency,
                                ),
                        },
                        ...(showRevenueDetails
                          ? [
                              {
                                key: "revenue",
                                label: "Revenue",
                                value: (
                                  b: AffiliateOverviewResponse["bookings"][number],
                                ) => b.baseAmount,
                                render: (
                                  b: AffiliateOverviewResponse["bookings"][number],
                                ) => formatMoney(b.baseAmount, b.currency),
                              },
                            ]
                          : []),
                        {
                          key: "commission",
                          label: "Commission",
                          value: (b) => b.affiliateCommissionAmount,
                          render: (b) =>
                            formatMoney(
                              b.affiliateCommissionAmount,
                              b.currency,
                            ),
                        },
                        {
                          key: "status",
                          label: "Status",
                          value: (b) =>
                            !b.affiliateCommissionEligible
                              ? (b.affiliateCommissionIneligibleReason ??
                                "No commission")
                              : b.isCommissionPaid
                                ? "Paid"
                                : "Outstanding",
                          render: (b) => (
                            <Stack gap={2} align="center">
                              <Badge
                                color={
                                  !b.affiliateCommissionEligible
                                    ? "gray"
                                    : b.isCommissionPaid
                                      ? "teal"
                                      : "orange"
                                }
                                variant="light"
                              >
                                {!b.affiliateCommissionEligible
                                  ? "No commission"
                                  : b.isCommissionPaid
                                    ? "Paid"
                                    : "Outstanding"}
                              </Badge>
                              {!b.affiliateCommissionEligible && (
                                <Text size="xs" c="dimmed">
                                  {b.affiliateCommissionIneligibleReason}
                                </Text>
                              )}
                            </Stack>
                          ),
                        },
                        {
                          key: "affiliate",
                          label: "Affiliate",
                          value: (b) => b.affiliateUserName,
                        },
                        {
                          key: "utm",
                          label: "Tracking",
                          value: (b) =>
                            [b.utmSource, b.utmMedium, b.utmCampaign]
                              .filter(Boolean)
                              .join(" \u00b7 "),
                          render: (b) => (
                            <Stack gap={0}>
                              <Text size="xs">{b.utmSource ?? "\u2014"}</Text>
                              <Text size="xs" c="dimmed">
                                {[b.utmMedium, b.utmCampaign]
                                  .filter(Boolean)
                                  .join(" \u00b7 ")}
                              </Text>
                            </Stack>
                          ),
                        },
                      ]}
                    />
                  </SectionCard>

                  {showRevenueDetails ? (
                    <>
                      <SimpleGrid cols={{ base: 1, xl: 2 }} spacing="md">
                        <SectionCard
                          title="Breakdown by source"
                          icon={<IconCalendarEvent size={18} />}
                        >
                          <AffiliateTable
                            name="source breakdown"
                            rows={sourceRows}
                            rowKey={(r) => r.label}
                            initialSort="bookings"
                            initialDescending
                            columns={[
                              {
                                key: "label",
                                label: "Source",
                                value: (r) => r.label,
                              },
                              {
                                key: "bookings",
                                label: "Bookings",
                                value: (r) => r.bookingCount,
                              },
                              {
                                key: "revenue",
                                label: "Revenue",
                                value: (r) => r.revenue,
                                render: (r) =>
                                  formatMoney(r.revenue, revenueCurrency),
                              },
                            ]}
                          />
                        </SectionCard>

                        <SectionCard
                          title="Breakdown by campaign"
                          icon={<IconCalendarEvent size={18} />}
                        >
                          <AffiliateTable
                            name="campaign breakdown"
                            rows={campaignRows}
                            rowKey={(r) => r.label}
                            initialSort="bookings"
                            initialDescending
                            columns={[
                              {
                                key: "label",
                                label: "Campaign",
                                value: (r) => r.label,
                              },
                              {
                                key: "bookings",
                                label: "Bookings",
                                value: (r) => r.bookingCount,
                              },
                              {
                                key: "revenue",
                                label: "Revenue",
                                value: (r) => r.revenue,
                                render: (r) =>
                                  formatMoney(r.revenue, revenueCurrency),
                              },
                            ]}
                          />
                        </SectionCard>
                      </SimpleGrid>

                      <SectionCard
                        title="Breakdown by medium"
                        icon={<IconCalendarEvent size={18} />}
                      >
                        <AffiliateTable
                          name="medium breakdown"
                          rows={mediumRows}
                          rowKey={(r) => r.label}
                          initialSort="bookings"
                          initialDescending
                          columns={[
                            {
                              key: "label",
                              label: "Medium",
                              value: (r) => r.label,
                            },
                            {
                              key: "bookings",
                              label: "Bookings",
                              value: (r) => r.bookingCount,
                            },
                            {
                              key: "revenue",
                              label: "Revenue",
                              value: (r) => r.revenue,
                              render: (r) =>
                                formatMoney(r.revenue, revenueCurrency),
                            },
                          ]}
                        />
                      </SectionCard>
                    </>
                  ) : null}
                </Stack>
              </Tabs.Panel>
              <Tabs.Panel value="payouts">
                <Stack gap="md">
                  <SectionCard
                    title="Affiliate payouts"
                    icon={<IconDeviceFloppy size={18} />}
                    right={
                      selectedStaffAffiliateRequiresPays ? (
                        <Button
                          component="a"
                          href={`/pays?preset=custom&startDate=${startDate}&endDate=${endDate}`}
                          variant="light"
                        >
                          Open Staff payments
                        </Button>
                      ) : canPaySelectedAffiliate ? (
                        <Button onClick={handleOpenPayoutModal}>
                          Pay outstanding
                        </Button>
                      ) : undefined
                    }
                  >
                    {selectedStaffAffiliateRequiresPays ? (
                      <Alert
                        color="blue"
                        radius="md"
                        title="Settle staff Promotion Sales from Staff payments"
                      >
                        {selectedAffiliate?.fullName ?? "This affiliate"} has a
                        staff profile. Use Staff payments so deductions,
                        earning-date Volunteer Fund routing, the payroll ledger,
                        and receipt evidence are processed together.
                      </Alert>
                    ) : null}
                    {payoutError ? (
                      <Alert
                        color="red"
                        radius="md"
                        title="Affiliate payout error"
                      >
                        {payoutError}
                      </Alert>
                    ) : null}
                    {payoutSuccess ? (
                      <Alert
                        color="green"
                        radius="md"
                        title="Affiliate payout updated"
                      >
                        <Stack gap="xs">
                          <Text size="sm">{payoutSuccess}</Text>
                          {payoutReceiptAccessPath ? (
                            <Button
                              component="a"
                              href={payoutReceiptAccessPath}
                              target="_blank"
                              rel="noreferrer"
                              size="xs"
                              variant="light"
                              w="fit-content"
                            >
                              Open/share confirmation link
                            </Button>
                          ) : null}
                        </Stack>
                      </Alert>
                    ) : null}

                    <AffiliateTable
                      name="payouts"
                      rows={data.payoutLogs}
                      rowKey={(p) => p.id}
                      initialSort="date"
                      initialDescending
                      columns={[
                        {
                          key: "affiliate",
                          label: "Affiliate",
                          value: (p) => p.affiliateUserName,
                        },
                        {
                          key: "date",
                          label: "Paid",
                          value: (p) => p.paidDate,
                          render: (p) => formatBookingDate(p.paidDate),
                        },
                        {
                          key: "range",
                          label: "Period",
                          value: (p) => `${p.rangeStart} \u2013 ${p.rangeEnd}`,
                          render: (p) =>
                            `${formatBookingDate(p.rangeStart)} \u2013 ${formatBookingDate(p.rangeEnd)}`,
                        },
                        {
                          key: "bookings",
                          label: "Bookings",
                          value: (p) => p.bookingCount,
                        },
                        {
                          key: "amount",
                          label: "Amount",
                          value: (p) => p.amount,
                          render: (p) => formatMoney(p.amount, p.currencyCode),
                        },
                        { key: "note", label: "Note", value: (p) => p.note },
                      ]}
                      actions={
                        canManageAssignments
                          ? (p) => (
                              <Button
                                size="xs"
                                variant="light"
                                color="red"
                                loading={undoPayoutId === p.id}
                                onClick={() => handleUndoPayout(p.id)}
                              >
                                Undo payout
                              </Button>
                            )
                          : undefined
                      }
                    />
                  </SectionCard>
                </Stack>
              </Tabs.Panel>
              {canManageAssignments && (
                <Tabs.Panel value="assignments">
                  <Stack gap="md">
                    {showRevenueDetails ? (
                      <Accordion variant="separated" radius="lg">
                        <Accordion.Item value="tags">
                          <Accordion.Control>
                            <Text fw={800} ta="center">
                              Discovered UTM tags
                            </Text>
                          </Accordion.Control>
                          <Accordion.Panel>
                            <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
                              <TagListCard
                                title="utm_source"
                                rows={data.discoveredTags.utmSource}
                                currency={revenueCurrency}
                                showRevenue={showRevenueDetails}
                              />
                              <TagListCard
                                title="utm_medium"
                                rows={data.discoveredTags.utmMedium}
                                currency={revenueCurrency}
                                showRevenue={showRevenueDetails}
                              />
                              <TagListCard
                                title="utm_campaign"
                                rows={data.discoveredTags.utmCampaign}
                                currency={revenueCurrency}
                                showRevenue={showRevenueDetails}
                              />
                            </SimpleGrid>
                          </Accordion.Panel>
                        </Accordion.Item>
                      </Accordion>
                    ) : null}

                    {canManageAssignments ? (
                      <SectionCard
                        title="Affiliate assignments"
                        icon={<IconUsers size={18} />}
                        right={
                          <Group gap="xs">
                            <Button
                              variant="default"
                              onClick={() => {
                                setCreateAffiliateUserError(null);
                                setCreateAffiliateUserForm(
                                  INITIAL_AFFILIATE_USER_FORM,
                                );
                                setCreateAffiliateUserOpen(true);
                              }}
                            >
                              Create affiliate user
                            </Button>
                            <Button
                              variant="light"
                              leftSection={<IconPlus size={16} />}
                              onClick={() => {
                                addRule();
                                setSection("assignments");
                              }}
                            >
                              Add rule
                            </Button>
                          </Group>
                        }
                      >
                        <Stack gap="md">
                          <AffiliateTable
                            name="assignments"
                            rows={draftRules.filter((r) => {
                              const user = directoryUsers.find(
                                (u) => u.id === r.userId,
                              );
                              return (
                                accountStatus === "all" ||
                                (user
                                  ? user.status === (accountStatus === "active")
                                  : accountStatus === "inactive")
                              );
                            })}
                            rowKey={(r) => r.id}
                            columns={[
                              {
                                key: "user",
                                label: "Affiliate / staff",
                                value: (r) =>
                                  assignmentUserOptions.find(
                                    (u) => u.value === String(r.userId),
                                  )?.label ?? `Unavailable user #${r.userId}`,
                              },
                              {
                                key: "source",
                                label: "Source",
                                value: (r) => r.utmSource,
                              },
                              {
                                key: "medium",
                                label: "Medium",
                                value: (r) => r.utmMedium,
                              },
                              {
                                key: "campaign",
                                label: "Campaign",
                                value: (r) => r.utmCampaign,
                              },
                              {
                                key: "notes",
                                label: "Notes",
                                value: (r) => r.notes,
                              },
                            ]}
                            actions={(r) => (
                              <Group gap={5} justify="center" wrap="nowrap">
                                <ActionIcon
                                  aria-label={`Edit assignment ${r.id}`}
                                  variant="light"
                                  onClick={() => setEditingRule(r.id)}
                                >
                                  <IconPencil size={16} />
                                </ActionIcon>
                                <ActionIcon
                                  aria-label={`Delete assignment ${r.id}`}
                                  variant="subtle"
                                  color="red"
                                  onClick={() => removeRule(r.id)}
                                >
                                  <IconTrash size={16} />
                                </ActionIcon>
                              </Group>
                            )}
                          />
                          <Modal
                            opened={editingRule !== null}
                            onClose={() => setEditingRule(null)}
                            title="Edit assignment"
                            centered
                            size="lg"
                            fullScreen={Boolean(isMobile)}
                          >
                            {draftRules
                              .filter((rule) => rule.id === editingRule)
                              .map((rule) => (
                                <Card
                                  key={rule.id}
                                  withBorder
                                  radius="md"
                                  p="md"
                                >
                                  <Stack gap="sm">
                                    <Group
                                      justify="space-between"
                                      align="center"
                                    >
                                      <Text fw={700}>Assignment details</Text>
                                      <ActionIcon
                                        variant="light"
                                        color="red"
                                        aria-label="Delete rule"
                                        onClick={() => {
                                          removeRule(rule.id);
                                          setEditingRule(null);
                                        }}
                                      >
                                        <IconTrash size={16} />
                                      </ActionIcon>
                                    </Group>

                                    <SimpleGrid
                                      cols={{ base: 1, md: 2 }}
                                      spacing="sm"
                                    >
                                      <Select
                                        label="Affiliate or staff user"
                                        data={assignmentUserOptions}
                                        searchable
                                        nothingFoundMessage="No users found"
                                        value={String(rule.userId)}
                                        onChange={(value) => {
                                          if (!value) {
                                            return;
                                          }
                                          updateRule(rule.id, {
                                            userId: Number(value),
                                          });
                                        }}
                                      />
                                      <TextInput
                                        label="Notes"
                                        value={rule.notes ?? ""}
                                        onChange={(event) =>
                                          updateRule(rule.id, {
                                            notes: event.currentTarget.value,
                                          })
                                        }
                                      />
                                      <TagsInput
                                        label="UTM Source"
                                        data={utmCatalog.utmSource}
                                        clearable
                                        comboboxProps={{ withinPortal: true }}
                                        placeholder="Type or choose source tags"
                                        value={parseCsvValues(rule.utmSource)}
                                        onChange={(value) =>
                                          updateRule(rule.id, {
                                            utmSource:
                                              value.length > 0
                                                ? value.join(", ")
                                                : null,
                                          })
                                        }
                                      />
                                      <TagsInput
                                        label="UTM Medium"
                                        data={utmCatalog.utmMedium}
                                        clearable
                                        comboboxProps={{ withinPortal: true }}
                                        placeholder="Type or choose medium tags"
                                        value={parseCsvValues(rule.utmMedium)}
                                        onChange={(value) =>
                                          updateRule(rule.id, {
                                            utmMedium:
                                              value.length > 0
                                                ? value.join(", ")
                                                : null,
                                          })
                                        }
                                      />
                                      <TagsInput
                                        label="UTM Campaign"
                                        data={utmCatalog.utmCampaign}
                                        clearable
                                        comboboxProps={{ withinPortal: true }}
                                        placeholder="Type or choose campaign tags"
                                        value={parseCsvValues(rule.utmCampaign)}
                                        onChange={(value) =>
                                          updateRule(rule.id, {
                                            utmCampaign:
                                              value.length > 0
                                                ? value.join(", ")
                                                : null,
                                          })
                                        }
                                      />
                                    </SimpleGrid>
                                  </Stack>
                                </Card>
                              ))}

                            <Group justify="center" mt="md">
                              <Button onClick={() => setEditingRule(null)}>
                                Apply to draft
                              </Button>
                            </Group>
                          </Modal>
                          <Group justify="center">
                            <Button
                              leftSection={<IconDeviceFloppy size={16} />}
                              onClick={handleSaveAssignments}
                              loading={saving}
                            >
                              Save assignments
                            </Button>
                          </Group>
                        </Stack>
                      </SectionCard>
                    ) : null}
                  </Stack>
                </Tabs.Panel>
              )}
            </Tabs>
          </>
        ) : null}
      </Stack>

      <Modal
        opened={payoutModalOpen}
        onClose={() => {
          if (payoutLoading) {
            return;
          }
          setPayoutModalOpen(false);
          setPayoutError(null);
        }}
        title="Create Affiliate Payout"
        centered
        fullScreen={Boolean(isMobile)}
      >
        <Stack gap="md">
          {payoutError ? (
            <Alert color="red" radius="md" title="Affiliate payout failed">
              {payoutError}
            </Alert>
          ) : null}

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Paper withBorder radius="md" p="sm">
              <Stack gap={2}>
                <Text size="xs" tt="uppercase" fw={700} c="dimmed">
                  Affiliate
                </Text>
                <Text fw={700}>{selectedAffiliate?.fullName ?? "-"}</Text>
              </Stack>
            </Paper>
            <Paper withBorder radius="md" p="sm">
              <Stack gap={2}>
                <Text size="xs" tt="uppercase" fw={700} c="dimmed">
                  Outstanding commission
                </Text>
                <Text fw={700}>
                  {formatMoney(
                    data?.summary.commissionOutstandingTotal ?? 0,
                    revenueCurrency,
                  )}
                </Text>
              </Stack>
            </Paper>
            <Paper withBorder radius="md" p="sm">
              <Stack gap={2}>
                <Text size="xs" tt="uppercase" fw={700} c="dimmed">
                  Unpaid bookings
                </Text>
                <Text fw={700}>
                  {formatCount(data?.summary.unpaidBookingCount ?? 0)}
                </Text>
              </Stack>
            </Paper>
            <Paper withBorder radius="md" p="sm">
              <Stack gap={2}>
                <Text size="xs" tt="uppercase" fw={700} c="dimmed">
                  Range
                </Text>
                <Text fw={700}>{formatDisplayRange(range)}</Text>
              </Stack>
            </Paper>
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Select
              label="Finance account"
              data={payoutAccountOptions}
              value={payoutForm.accountId}
              onChange={(value) =>
                setPayoutForm((current) => ({
                  ...current,
                  accountId: value ?? "",
                }))
              }
              searchable
              nothingFoundMessage="No active accounts"
            />
            <Select
              label="Expense category"
              data={payoutCategoryOptions}
              value={payoutForm.categoryId}
              onChange={(value) =>
                setPayoutForm((current) => ({
                  ...current,
                  categoryId: value ?? "",
                }))
              }
              searchable
              nothingFoundMessage="No active expense categories"
            />
            <DatePickerInput
              label="Paid date"
              value={payoutForm.paidDate}
              onChange={(value) =>
                setPayoutForm((current) => ({ ...current, paidDate: value }))
              }
            />
            <TextInput
              label="Note"
              value={payoutForm.note}
              onChange={(event) =>
                setPayoutForm((current) => ({
                  ...current,
                  note: event.currentTarget.value,
                }))
              }
            />
          </SimpleGrid>

          <FileInput label="Invoice (optional)" placeholder="Choose an invoice" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" value={payoutInvoice} onChange={file => { setPayoutInvoice(file); setPayoutInvoiceId(null); }} clearable disabled={payoutLoading}/>

          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => setPayoutModalOpen(false)}
              disabled={payoutLoading}
            >
              Cancel
            </Button>
            <Button onClick={handleCreatePayout} loading={payoutLoading}>
              Create payout
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={createAffiliateUserOpen}
        onClose={() => {
          if (createAffiliateUserLoading) {
            return;
          }
          setCreateAffiliateUserOpen(false);
          setCreateAffiliateUserError(null);
        }}
        title="Create Affiliate User"
        centered
        fullScreen={Boolean(isMobile)}
      >
        <Stack gap="md">
          {createAffiliateUserError ? (
            <Alert color="red" radius="md" title="User creation failed">
              {createAffiliateUserError}
            </Alert>
          ) : null}

          {!affiliateUserTypeId ? (
            <Alert color="orange" radius="md" title="Affiliate role missing">
              The `affiliate` user type could not be found. Create or seed that
              role first.
            </Alert>
          ) : null}

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="First name"
              value={createAffiliateUserForm.firstName}
              onChange={(event) =>
                setCreateAffiliateUserForm((current) => ({
                  ...current,
                  firstName: event.currentTarget.value,
                }))
              }
            />
            <TextInput
              label="Last name"
              value={createAffiliateUserForm.lastName}
              onChange={(event) =>
                setCreateAffiliateUserForm((current) => ({
                  ...current,
                  lastName: event.currentTarget.value,
                }))
              }
            />
            <TextInput
              label="Email"
              type="email"
              value={createAffiliateUserForm.email}
              onChange={(event) =>
                setCreateAffiliateUserForm((current) => ({
                  ...current,
                  email: event.currentTarget.value,
                }))
              }
            />
            <TextInput
              label="Username"
              value={createAffiliateUserForm.username}
              onChange={(event) =>
                setCreateAffiliateUserForm((current) => ({
                  ...current,
                  username: event.currentTarget.value,
                }))
              }
            />
            <PasswordInput
              label="Password"
              value={createAffiliateUserForm.password}
              onChange={(event) =>
                setCreateAffiliateUserForm((current) => ({
                  ...current,
                  password: event.currentTarget.value,
                }))
              }
            />
            <NumberInput
              label="Commission per person (PLN)"
              min={0}
              decimalScale={2}
              fixedDecimalScale={false}
              value={createAffiliateUserForm.affiliateCommissionPerPerson}
              onChange={(value) =>
                setCreateAffiliateUserForm((current) => ({
                  ...current,
                  affiliateCommissionPerPerson:
                    value === "" ? "" : String(value),
                }))
              }
            />
            <TextInput label="Role" value="Affiliate" disabled />
          </SimpleGrid>

          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => setCreateAffiliateUserOpen(false)}
              disabled={createAffiliateUserLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreateAffiliateUser}
              loading={createAffiliateUserLoading}
              disabled={!affiliateUserTypeId}
            >
              Create affiliate user
            </Button>
          </Group>
        </Stack>
      </Modal>
      <AffiliatePartnerUpgradeModal user={upgradeUser} onClose={() => setUpgradeUser(null)} onCreated={partnerId => {
        window.location.assign(`/partners?partnerId=${partnerId}&tab=bookings&affiliateUserId=${upgradeUser?.id ?? ''}`);
      }}/>
    </PageAccessGuard>
  );
};

const TagListCard = ({
  title,
  rows,
  currency,
  showRevenue,
}: {
  title: string;
  rows: Array<{
    value: string;
    bookingCount: number;
    revenue: number;
    commission: number;
  }>;
  currency?: string | null;
  showRevenue: boolean;
}) => (
  <Card withBorder radius="md" p="md">
    <Stack gap="sm">
      <Text fw={800} ta="center">
        {title}
      </Text>
      <Divider />
      <AffiliateTable
        name={title}
        rows={rows}
        rowKey={(r) => r.value}
        initialSort="bookings"
        initialDescending
        columns={[
          { key: "tag", label: "Tag", value: (r) => r.value },
          { key: "bookings", label: "Bookings", value: (r) => r.bookingCount },
          {
            key: "amount",
            label: showRevenue ? "Revenue" : "Commission",
            value: (r) => (showRevenue ? r.revenue : r.commission),
            render: (r) =>
              formatMoney(showRevenue ? r.revenue : r.commission, currency),
          },
        ]}
      />
    </Stack>
  </Card>
);

export default AffiliatesPage;
