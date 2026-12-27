import AttributionReconciliationPanel from '../components/marketing/AttributionReconciliationPanel';
import SuccessSalesPanel from "../components/marketing/SuccessSalesPanel";
import { Suspense, lazy, type ReactNode, useEffect, useMemo, useState } from "react";
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  MultiSelect,
  Paper,
  Popover,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  ThemeIcon,
  Title,
  useMantineTheme,
} from "@mantine/core";
import { DatePicker, DatePickerInput } from "@mantine/dates";
import { useMediaQuery } from "@mantine/hooks";
import {
  IconBrandGoogle,
  IconBrandMeta,
  IconCalendarEvent,
  IconChartBar,
  IconChevronDown,
  IconReceipt2,
  IconTargetArrow,
} from "@tabler/icons-react";
import { isAxiosError } from "axios";
import dayjs from "dayjs";
import { useLocation, useNavigate } from "react-router-dom";
import { PageAccessGuard } from "../components/access/PageAccessGuard";
import { navigateToPage } from "../actions/navigationActions";
import { useAppDispatch } from "../store/hooks";
import { PAGE_SLUGS } from "../constants/pageSlugs";
import type { GenericPageProps } from "../types/general/GenericPageProps";
import {
  fetchMarketingOverview,
  fetchMarketingCatalog,
  type MarketingCatalog,
  type GoogleCostRow,
  type MarketingBooking,
  type MarketingBreakdownRow,
  type MarketingOverviewResponse,
  type MarketingTabData,
} from "../api/marketing";

import { useMarketingRows, type MarketingColumn } from "../components/marketing/MarketingTableControls";
import classes from "./MarketingPage.module.css";

const PAGE_SLUG = PAGE_SLUGS.marketing;
const MarketingChartSection = lazy(() => import("../components/marketing/MarketingChartSection"));

type MarketingDatePreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_7_days"
  | "last_14_days"
  | "this_month"
  | "last_30_days"
  | "last_month"
  | "custom";

type DateRangeValue = [Date | null, Date | null];

const DATE_PRESET_OPTIONS: Array<{ value: MarketingDatePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "this_week", label: "This week" },
  { value: "last_7_days", label: "Last 7 days" },
  { value: "last_14_days", label: "Last 14 days" },
  { value: "this_month", label: "This month" },
  { value: "last_30_days", label: "Last 30 days" },
  { value: "last_month", label: "Last month" },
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

const formatDateTime = (value: string | null): string => {
  if (!value) {
    return "-";
  }
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format("HH:mm") : "-";
};

const formatDisplayRange = (range: DateRangeValue): string => {
  const [start, end] = range;
  if (!start || !end) {
    return "Select a range";
  }
  const startLabel = dayjs(start).format("MMM D, YYYY");
  const endLabel = dayjs(end).format("MMM D, YYYY");
  return startLabel === endLabel ? startLabel : `${startLabel} - ${endLabel}`;
};

const formatCompactNumber = (value: number): string => {
  if (Math.abs(value) >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return `${Math.round(value)}`;
};

const getPresetRange = (preset: Exclude<MarketingDatePreset, "custom">, reference: dayjs.Dayjs = dayjs()): [Date, Date] => {
  const today = reference.startOf("day");
  switch (preset) {
    case "today":
      return [today.toDate(), today.toDate()];
    case "yesterday": {
      const yesterday = today.subtract(1, "day");
      return [yesterday.toDate(), yesterday.toDate()];
    }
    case "this_week":
      return [today.startOf("week").toDate(), today.toDate()];
    case "last_7_days": {
      const yesterday = today.subtract(1, "day");
      return [yesterday.subtract(6, "day").toDate(), yesterday.toDate()];
    }
    case "last_14_days": {
      const yesterday = today.subtract(1, "day");
      return [yesterday.subtract(13, "day").toDate(), yesterday.toDate()];
    }
    case "this_month":
      return [today.startOf("month").toDate(), today.toDate()];
    case "last_30_days": {
      const yesterday = today.subtract(1, "day");
      return [yesterday.subtract(29, "day").toDate(), yesterday.toDate()];
    }
    case "last_month": {
      const lastMonthEnd = today.startOf("month").subtract(1, "day");
      return [lastMonthEnd.startOf("month").toDate(), lastMonthEnd.toDate()];
    }
  }
};

type MarketingFilters = {
  preset: MarketingDatePreset;
  startDate: string;
  endDate: string;
  productTypeIds: string[];
  productIds: string[];
};

const parseFilterIds = (value: string | null): string[] => Array.from(new Set(
  (value ?? "").split(",").map(id => id.trim()).filter(id => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))),
));

const validFilterDate = (value: string | null): value is string => Boolean(
  value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).isValid() && dayjs(value).format("YYYY-MM-DD") === value,
);

const readMarketingFilters = (params: URLSearchParams, catalog: MarketingCatalog): MarketingFilters => {
  const requestedPreset = DATE_PRESET_OPTIONS.find(option => option.value === params.get("preset"))?.value ?? "today";
  const fallbackPreset = requestedPreset === "custom" ? "today" : requestedPreset;
  const fallbackRange = getPresetRange(fallbackPreset).map(date => dayjs(date).format("YYYY-MM-DD"));
  const requestedStart = params.get("startDate");
  const requestedEnd = params.get("endDate");
  const hasValidRange = validFilterDate(requestedStart) && validFilterDate(requestedEnd) && requestedStart <= requestedEnd;
  const startDate = hasValidRange ? requestedStart : fallbackRange[0];
  const endDate = hasValidRange ? requestedEnd : fallbackRange[1];
  const preset = hasValidRange
    ? requestedPreset !== "custom" && startDate === fallbackRange[0] && endDate === fallbackRange[1] ? requestedPreset : "custom"
    : fallbackPreset;
  const mainProduct = catalog.productTypes.find(type => type.name.trim().toLowerCase() === "main product");
  // An explicit empty filter means all products/types, including after a refresh.
  const hasProductFilters = params.has("productTypeIds") || params.has("productIds");
  return {
    preset, startDate, endDate,
    productTypeIds: hasProductFilters ? parseFilterIds(params.get("productTypeIds")) : mainProduct ? [String(mainProduct.id)] : [],
    productIds: parseFilterIds(params.get("productIds")),
  };
};

const marketingFilterParams = (params: URLSearchParams, filters: MarketingFilters): URLSearchParams => {
  const next = new URLSearchParams(params);
  next.set("preset", filters.preset);
  next.set("startDate", filters.startDate);
  next.set("endDate", filters.endDate);
  next.set("productTypeIds", filters.productTypeIds.join(","));
  next.set("productIds", filters.productIds.join(","));
  return next;
};

const InfoPair = ({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) => (
  <Stack gap={2} align="center" style={{ minWidth: 0 }}>
    <Text size="10px" c="dimmed" tt="uppercase" fw={700} style={{ letterSpacing: "0.06em", whiteSpace: "nowrap" }}>
      {label}
    </Text>
    <Text size="xs" fw={700} c={accent} ta="center" style={{ whiteSpace: "nowrap" }}>
      {value}
    </Text>
  </Stack>
);

const MetricCard = ({
  label,
  value,
  description,
  accent,
}: {
  label: string;
  value: string;
  description: string;
  accent: string;
}) => (
  <Paper
    withBorder
    radius="lg"
    p="md"
    style={{
      background: "linear-gradient(180deg, var(--mantine-color-body) 0%, var(--mantine-color-gray-0) 100%)",
      borderColor: "var(--mantine-color-gray-3)",
    }}
  >
    <Stack gap={6} align="center" justify="center">
      <Group gap={8} justify="center" wrap="nowrap">
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "999px",
            backgroundColor: `var(--mantine-color-${accent}-6)`,
            display: "inline-block",
          }}
        />
        <Text
          size="10px"
          fw={700}
          tt="uppercase"
          c="dimmed"
          style={{ letterSpacing: "0.12em", textAlign: "center", lineHeight: 1.2 }}
        >
          {label}
        </Text>
      </Group>
      <Text
        fw={800}
        ta="center"
        c="dark"
        style={{
          fontSize: "clamp(1.1rem, 2vw, 1.8rem)",
          lineHeight: 1.1,
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </Text>
      <Text size="xs" c="dimmed" ta="center" style={{ lineHeight: 1.35, maxWidth: 120 }}>
        {description}
      </Text>
    </Stack>
  </Paper>
);

const SectionCard = ({
  title,
  badge,
  icon,
  children,
}: {
  title?: string;
  badge?: string | number;
  icon?: ReactNode;
  children: ReactNode;
}) => (
  <Paper withBorder radius="xl" p="md" shadow="xs">
    <Stack gap="md">
      {title || icon || badge != null ? (
        <Group justify="space-between" align="center" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            {icon ? (
              <ThemeIcon variant="light" radius="xl" size="lg">
                {icon}
              </ThemeIcon>
            ) : null}
            {title ? <Title order={5}>{title}</Title> : null}
          </Group>
          {badge != null ? <Badge variant="light">{badge}</Badge> : null}
        </Group>
      ) : null}
      {children}
    </Stack>
  </Paper>
);

const BreakdownSection = ({
  title,
  rows,
  revenueCurrency,
  costCurrency,
  isMobile,
}: {
  title: string;
  rows: MarketingBreakdownRow[];
  revenueCurrency: string | null;
  costCurrency?: string | null;
  isMobile: boolean;
}) => {
  const columns: MarketingColumn<MarketingBreakdownRow>[] = [
    { key: "label", label: "Value", value: row => row.label },
    { key: "bookingCount", label: "Bookings", value: row => row.bookingCount },
    { key: "clicks", label: "Clicks", value: row => row.clicks },
    { key: "revenue", label: "Revenue", value: row => row.revenue },
    { key: "cost", label: "Cost", value: row => row.cost },
  ];
  const view = useMarketingRows(rows, columns, title);
  return (
  <SectionCard title={title} badge={rows.length} icon={<IconChartBar size={18} />}>
    {view.controls}
    {view.rows.length === 0 ? (
      <Text size="sm" c="dimmed">
        No data for this dimension.
      </Text>
    ) : isMobile ? (
      <Stack gap="sm">
        {view.rows.map((row) => (
          <Card key={`${title}-${row.label}`} withBorder radius="lg" p="md" style={{ background: "var(--mantine-color-gray-0)" }}>
            <Stack gap="sm">
              <Text
                fw={700}
                size="sm"
                ta="center"
                style={{ minWidth: 0, whiteSpace: "normal", overflowWrap: "anywhere", lineHeight: 1.3 }}
              >
                {row.label}
              </Text>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  alignItems: "start",
                  gap: 12,
                }}
              >
                <InfoPair label="Bookings" value={String(row.bookingCount)} />
                <InfoPair label="Clicks" value={row.clicks == null ? "-" : formatCount(row.clicks)} accent="indigo" />
                <InfoPair label="Revenue" value={formatMoney(row.revenue, revenueCurrency)} accent="blue" />
                <InfoPair label="Cost" value={row.cost == null ? "-" : formatMoney(row.cost, costCurrency)} accent="red" />
              </div>
            </Stack>
          </Card>
        ))}
      </Stack>
    ) : (
      <Table
        highlightOnHover
        stickyHeader
        horizontalSpacing="md"
        verticalSpacing="sm"
        style={{ tableLayout: "fixed", width: "100%" }}
      >
          <Table.Thead>
            <Table.Tr>
              <Table.Th style={{ width: "32%", textAlign: "center", paddingInline: 14 }}>Value</Table.Th>
              <Table.Th style={{ width: "17%", whiteSpace: "nowrap", textAlign: "center", paddingInline: 16 }}>Bookings</Table.Th>
              <Table.Th style={{ width: "17%", whiteSpace: "nowrap", textAlign: "center", paddingInline: 14 }}>Clicks</Table.Th>
              <Table.Th style={{ width: "17%", whiteSpace: "nowrap", textAlign: "center", paddingInline: 14 }}>Revenue</Table.Th>
              <Table.Th style={{ width: "17%", whiteSpace: "nowrap", textAlign: "center", paddingInline: 14 }}>Cost</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {view.rows.map((row) => (
              <Table.Tr key={`${title}-${row.label}`}>
                <Table.Td
                  style={{
                    whiteSpace: "normal",
                    overflowWrap: "anywhere",
                    lineHeight: 1.35,
                    textAlign: "center",
                    paddingInline: 14,
                  }}
                >
                  {row.label}
                </Table.Td>
                <Table.Td style={{ whiteSpace: "nowrap", textAlign: "center", paddingInline: 16 }}>{row.bookingCount}</Table.Td>
                <Table.Td style={{ whiteSpace: "nowrap", textAlign: "center", paddingInline: 14 }}>
                  {row.clicks == null ? "-" : formatCount(row.clicks)}
                </Table.Td>
                <Table.Td style={{ whiteSpace: "nowrap", textAlign: "center", paddingInline: 14 }}>
                  {formatMoney(row.revenue, revenueCurrency)}
                </Table.Td>
                <Table.Td style={{ whiteSpace: "nowrap", textAlign: "center", paddingInline: 14 }}>
                  {row.cost == null ? "-" : formatMoney(row.cost, costCurrency)}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
      </Table>
    )}
  </SectionCard>
);
};

export const BookingSection = ({ bookings, isMobile }: { bookings: MarketingBooking[]; isMobile: boolean }) => {
  const hasMeta = bookings.some(row => row.marketingSource === "Meta Ads");
  const hasGoogle = bookings.some(row => row.marketingSource === "Google Ads");
  const termLabel = hasMeta ? (hasGoogle ? "Keyword / Meta ad set" : "Ad set / term") : "Matched keyword";
  const contentLabel = hasMeta ? "Content / Meta ad ID" : "Ad content";
  const columns: MarketingColumn<MarketingBooking>[] = [
    { key: "date", label: "Received date", value: row => row.sourceReceivedAt },
    { key: "reference", label: "Booking", value: row => row.platformBookingId },
    { key: "product", label: "Product", value: row => row.productName },
    { key: "guest", label: "Guest", value: row => row.guestName },
    { key: "status", label: "Status", value: row => row.status },
    { key: "revenue", label: "Revenue", value: row => row.baseAmount },
    { key: "source", label: "Source", value: row => row.utmSource },
    { key: "medium", label: "Medium", value: row => row.utmMedium },
    { key: "campaign", label: "Campaign", value: row => row.utmCampaign },
    { key: "keyword", label: termLabel, value: row => row.utmTerm },
    { key: "content", label: contentLabel, value: row => row.utmContent },
  ];
  if (hasGoogle) columns.push({ key: "creative", label: "Google Ads ad ID", value: row => row.googleAdsAdId });
  const view = useMarketingRows(bookings, columns, "Bookings", true);
  return (
  <SectionCard title="Bookings" badge={bookings.length} icon={<IconReceipt2 size={18} />}>
    {view.controls}
    {view.rows.length === 0 ? (
      <Text size="sm" c="dimmed">
        No bookings match these filters.
      </Text>
    ) : isMobile ? (
      <Stack gap="sm">
        {view.rows.map((booking) => (
          <Card
            key={booking.id}
            withBorder
            radius="lg"
            p="md"
            style={{ background: "linear-gradient(180deg, var(--mantine-color-gray-0) 0%, var(--mantine-color-body) 100%)" }}
          >
            <Stack gap="md">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Stack gap={2} style={{ minWidth: 0 }}>
                  <Text fw={700}>{booking.platformBookingId}</Text>
                  <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                    {booking.productName ?? "-"}
                  </Text>
                </Stack>
                <Badge radius="xl" variant="light" color="gray">
                  {formatDateTime(booking.sourceReceivedAt)}
                </Badge>
              </Group>
              <SimpleGrid cols={2} spacing="sm" verticalSpacing="md">
                <InfoPair label="Status" value={booking.status?.replaceAll("_", " ") || "Not recorded"} />
                <InfoPair label="Guest" value={booking.guestName || "-"} />
                <InfoPair label="Revenue" value={formatMoney(booking.baseAmount, booking.currency)} accent="blue" />
                <InfoPair label="Source" value={booking.utmSource ?? "-"} />
                <InfoPair label="Medium" value={booking.utmMedium ?? "-"} />
                <InfoPair label={booking.marketingSource === "Meta Ads" ? "Ad set / term" : "Matched keyword"} value={booking.utmTerm || "Not recorded"} />
                <InfoPair label={booking.marketingSource === "Meta Ads" ? contentLabel : "Ad content"} value={booking.utmContent || "Not recorded"} />
                {booking.marketingSource === "Google Ads" && <InfoPair label="Google Ads ad ID" value={booking.googleAdsAdId || "Not recorded"} />}
              </SimpleGrid>
              <Stack gap={2}>
                <Text size="10px" c="dimmed" tt="uppercase" fw={700} style={{ letterSpacing: "0.06em" }}>
                  Campaign
                </Text>
                <Text size="sm">{booking.utmCampaign ?? "-"}</Text>
              </Stack>
            </Stack>
          </Card>
        ))}
      </Stack>
    ) : (
      <ScrollArea offsetScrollbars>
        <Table highlightOnHover stickyHeader horizontalSpacing="md" verticalSpacing="sm" styles={{ th: { textAlign: "center", verticalAlign: "middle" }, td: { textAlign: "center", verticalAlign: "middle", overflowWrap: "anywhere" } }} miw={980}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Source Received At</Table.Th>
              <Table.Th>Booking</Table.Th>
              <Table.Th>Product</Table.Th>
              <Table.Th>Guest</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Revenue</Table.Th>
              <Table.Th>Source</Table.Th>
              <Table.Th>Medium</Table.Th>
              <Table.Th>Campaign</Table.Th>
              <Table.Th>{termLabel}</Table.Th>
              <Table.Th>{contentLabel}</Table.Th>
              {hasGoogle && <Table.Th>Google Ads ad ID</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {view.rows.map((booking) => (
              <Table.Tr key={booking.id}>
                <Table.Td>{formatDateTime(booking.sourceReceivedAt)}</Table.Td>
                <Table.Td>{booking.platformBookingId}</Table.Td>
                <Table.Td>{booking.productName ?? "-"}</Table.Td>
                <Table.Td>{booking.guestName || "-"}</Table.Td>
                <Table.Td>{booking.status?.replaceAll("_", " ") || "Not recorded"}</Table.Td>
                <Table.Td>{formatMoney(booking.baseAmount, booking.currency)}</Table.Td>
                <Table.Td>{booking.utmSource ?? "-"}</Table.Td>
                <Table.Td>{booking.utmMedium ?? "-"}</Table.Td>
                <Table.Td>{booking.utmCampaign ?? "-"}</Table.Td>
                <Table.Td>{booking.utmTerm || "Not recorded"}</Table.Td>
                <Table.Td>{booking.utmContent || "Not recorded"}</Table.Td>
                {hasGoogle && <Table.Td>{booking.googleAdsAdId || "Not recorded"}</Table.Td>}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    )}
    {view.pagination}
  </SectionCard>
);
};

const GoogleSpendSection = ({
  rows,
  currency,
  isMobile,
}: {
  rows: GoogleCostRow[];
  currency: string | null;
  isMobile: boolean;
}) => {
  const columns: MarketingColumn<GoogleCostRow>[] = [
    { key: "campaign", label: "Campaign", value: row => row.campaign },
    { key: "medium", label: "Ad group", value: row => row.medium },
    { key: "cost", label: "Cost", value: row => row.cost },
    { key: "clicks", label: "Clicks", value: row => row.clicks },
  ];
  const view = useMarketingRows(rows, columns, "Google Ads Spend");
  return (
  <SectionCard title="Google Ads Spend" badge={rows.length} icon={<IconBrandGoogle size={18} />}>
    {view.controls}
    {view.rows.length === 0 ? (
      <Text size="sm" c="dimmed">
        No spend rows match these filters.
      </Text>
    ) : isMobile ? (
      <Stack gap="sm">
        {view.rows.map((row) => (
          <Card key={`${row.campaign}-${row.medium}`} withBorder radius="lg" p="md" style={{ background: "var(--mantine-color-gray-0)" }}>
            <Stack gap="md">
              <Stack gap={2}>
                <Text size="10px" c="dimmed" tt="uppercase" fw={700} style={{ letterSpacing: "0.06em" }}>
                  Campaign
                </Text>
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>{row.campaign}</Text>
              </Stack>
              <SimpleGrid cols={2} spacing="sm" verticalSpacing="sm">
                <InfoPair label="Ad Group" value={row.medium} />
                <InfoPair label="Cost" value={formatMoney(row.cost, currency)} accent="red" />
                <InfoPair label="Clicks" value={formatCount(row.clicks)} accent="indigo" />
              </SimpleGrid>
            </Stack>
          </Card>
        ))}
      </Stack>
    ) : (
      <ScrollArea offsetScrollbars>
        <Table highlightOnHover stickyHeader horizontalSpacing="md" verticalSpacing="sm" styles={{ th: { textAlign: "center", verticalAlign: "middle" }, td: { textAlign: "center", verticalAlign: "middle", overflowWrap: "anywhere" } }} miw={620}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Campaign</Table.Th>
              <Table.Th>Ad Group</Table.Th>
              <Table.Th>Cost</Table.Th>
              <Table.Th>Clicks</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {view.rows.map((row) => (
              <Table.Tr key={`${row.campaign}-${row.medium}`}>
                <Table.Td>{row.campaign}</Table.Td>
                <Table.Td>{row.medium}</Table.Td>
                <Table.Td>{formatMoney(row.cost, currency)}</Table.Td>
                <Table.Td>{formatCount(row.clicks)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    )}
  </SectionCard>
);
};

const TabContent = ({
  data,
  costValue,
  costCurrency,
  costLabel,
  costError,
  googleCostRows,
  isMobile,
  accent,
}: {
  data: MarketingTabData;
  costValue?: number | null;
  costCurrency?: string | null;
  costLabel?: string;
  costError?: string | null;
  googleCostRows?: GoogleCostRow[];
  isMobile: boolean;
  accent: string;
}) => {
  const hasCost = !costError && typeof costValue === "number";
  const partialCost = hasCost && data.sourceBreakdown.some(row => row.label === "Meta Ads" && row.bookingCount > 0);
  const roas = hasCost && !partialCost && costValue > 0 ? (data.revenueTotal > 0 ? data.revenueTotal / costValue : 0) : null;

  const breakdowns = (
    <SimpleGrid cols={{ base: 1, xl: 3 }} spacing="lg" verticalSpacing="lg">
      <BreakdownSection
        title="Source Totals"
        rows={data.sourceBreakdown}
        revenueCurrency={data.revenueCurrency}
        costCurrency={costCurrency}
        isMobile={isMobile}
      />
      <BreakdownSection
        title="Campaign Totals"
        rows={data.campaignBreakdown}
        revenueCurrency={data.revenueCurrency}
        costCurrency={costCurrency}
        isMobile={isMobile}
      />
      <BreakdownSection
        title="Medium Totals"
        rows={data.mediumBreakdown}
        revenueCurrency={data.revenueCurrency}
        costCurrency={costCurrency}
        isMobile={isMobile}
      />
    </SimpleGrid>
  );

  return (
    <Stack gap="lg">
      {costError ? (
        <Alert color="yellow" radius="lg" title="Google Ads cost unavailable">
          {costError}
        </Alert>
      ) : partialCost ? (
        <Alert color="blue" radius="lg">
          Revenue includes Meta bookings. Clicks and costs cover Google Ads only. Overall ROAS requires Meta spend.
        </Alert>
      ) : null}

      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm" verticalSpacing="sm">
        <div style={{ flex: 1, minWidth: 0 }}>
          <MetricCard
            label="Revenue"
            value={formatMoney(data.revenueTotal, data.revenueCurrency)}
            description={`${data.bookingCount} booking${data.bookingCount === 1 ? "" : "s"}`}
            accent="blue"
          />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <MetricCard
            label="Clicks"
            value={costError ? "Unavailable" : data.clickTotal == null ? "-" : formatCount(data.clickTotal)}
            description={costError ? "Google Ads lookup failed" : data.clickTotal == null ? "Unavailable for this source" : "Tracked"}
            accent="dark"
          />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <MetricCard
            label={costLabel ?? "Cost"}
            value={costError ? "Unavailable" : hasCost ? formatMoney(costValue, costCurrency) : "-"}
            description={costError ? "Google Ads lookup failed" : hasCost ? "Spent" : "Cost is not available for this source"}
            accent={accent}
          />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <MetricCard
            label="ROAS"
            value={costError ? "Unavailable" : roas == null ? "-" : `${roas.toFixed(2)}x`}
            description={costError ? "Requires ad cost data" : roas == null ? "Revenue only" : "Revenue/Cost"}
            accent="orange"
          />
        </div>
      </SimpleGrid>

      <Suspense fallback={<Group justify="center" py="xl"><Loader /></Group>}>
        <MarketingChartSection
          data={data}
          costValue={costError || partialCost ? null : costValue}
          costCurrency={costCurrency}
          formatCompactNumber={formatCompactNumber}
          formatCount={formatCount}
          formatMoney={formatMoney}
          isMobile={isMobile}
          sectionCard={(children) => <SectionCard>{children}</SectionCard>}
        />
      </Suspense>

      {isMobile ? (
        <Accordion variant="separated" radius="lg">
          <Accordion.Item value="breakdowns">
            <Accordion.Control>
              <Group gap="sm" wrap="nowrap">
                <ThemeIcon variant="light" radius="xl" size="lg" color={accent}>
                  <IconChartBar size={18} />
                </ThemeIcon>
                <Text fw={600}>Breakdowns</Text>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>{breakdowns}</Accordion.Panel>
          </Accordion.Item>

          {googleCostRows ? (
            <Accordion.Item value="spend">
              <Accordion.Control>
                <Group gap="sm" wrap="nowrap">
                  <ThemeIcon variant="light" radius="xl" size="lg" color={accent}>
                    <IconBrandGoogle size={18} />
                  </ThemeIcon>
                  <Text fw={600}>Spend Details</Text>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <GoogleSpendSection rows={googleCostRows} currency={costCurrency ?? null} isMobile={isMobile} />
              </Accordion.Panel>
            </Accordion.Item>
          ) : null}

          <Accordion.Item value="bookings">
            <Accordion.Control>
              <Group gap="sm" wrap="nowrap">
                <ThemeIcon variant="light" radius="xl" size="lg" color="gray">
                  <IconReceipt2 size={18} />
                </ThemeIcon>
                <Text fw={600}>Bookings</Text>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <BookingSection bookings={data.bookings} isMobile={isMobile} />
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      ) : (
        <>
          {breakdowns}
          <SimpleGrid cols={{ base: 1, xl: googleCostRows ? 2 : 1 }} spacing="lg" verticalSpacing="lg">
            {googleCostRows ? <GoogleSpendSection rows={googleCostRows} currency={costCurrency ?? null} isMobile={isMobile} /> : null}
            <BookingSection bookings={data.bookings} isMobile={isMobile} />
          </SimpleGrid>
        </>
      )}
    </Stack>
  );
};

const MarketingPage = ({ title }: GenericPageProps) => {
  const dispatch = useAppDispatch();
  const theme = useMantineTheme();
  const isMobile = useMediaQuery(`(max-width: ${theme.breakpoints.sm})`);
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const [catalog, setCatalog] = useState<MarketingCatalog>({ products: [], productTypes: [] });
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  useEffect(() => {
    let active = true;
    void fetchMarketingCatalog().then(value => {
      if (!active) return;
      setCatalog(value);
    }).catch(() => { if (active) setCatalogError(true); }).finally(() => {
      if (active) setCatalogLoading(false);
    });
    return () => { active = false; };
  }, []);
  const filters = useMemo(() => readMarketingFilters(searchParams, catalog), [searchParams, catalog]);
  const { startDate, endDate, productTypeIds, productIds } = filters;
  const productTypeKey = productTypeIds.join(",");
  const productKey = productIds.join(",");
  const appliedRange = useMemo<DateRangeValue>(() => [dayjs(startDate).toDate(), dayjs(endDate).toDate()], [startDate, endDate]);
  const [preset, setPreset] = useState<MarketingDatePreset>(filters.preset);
  const [draftRange, setDraftRange] = useState<DateRangeValue>(appliedRange);
  const [pickerOpened, setPickerOpened] = useState(false);
  const [data, setData] = useState<MarketingOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dispatch(navigateToPage("Marketing"));
  }, [dispatch, title]);

  const activePresetLabel = DATE_PRESET_OPTIONS.find((option) => option.value === filters.preset)?.label ?? "Custom";

  useEffect(() => {
    setPreset(filters.preset);
    setDraftRange(appliedRange);
  }, [filters.preset, appliedRange]);

  useEffect(() => {
    if (catalogLoading) return;
    const search = `?${marketingFilterParams(searchParams, filters)}`;
    if (search !== location.search) {
      navigate({ search, hash: location.hash }, { replace: true });
    }
  }, [catalogLoading, filters, searchParams, location.search, location.hash, navigate]);

  const updateFilters = (patch: Partial<MarketingFilters>) => {
    navigate({ search: `?${marketingFilterParams(searchParams, { ...filters, ...patch })}`, hash: location.hash });
  };

  useEffect(() => {
    if (catalogLoading) return;
    let active = true;

    const load = async () => {
      try {
        setLoading(true);
        setData(null);
        setError(null);
        const next = await fetchMarketingOverview(startDate, endDate, {
          productIds: parseFilterIds(productKey), productTypeIds: parseFilterIds(productTypeKey),
        });
        if (!active) {
          return;
        }
        setData(next);
      } catch (err: unknown) {
        if (!active) {
          return;
        }
        const message = isAxiosError(err)
          ? err.response?.data?.message ?? err.message
          : "Unable to load marketing overview";
        setError(message);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [startDate, endDate, productKey, productTypeKey, catalogLoading]);

  const applyPreset = (value: Exclude<MarketingDatePreset, "custom">) => {
    const nextRange = getPresetRange(value);
    setPreset(value);
    updateFilters({ preset: value, startDate: dayjs(nextRange[0]).format("YYYY-MM-DD"), endDate: dayjs(nextRange[1]).format("YYYY-MM-DD") });
    setDraftRange(nextRange);
    setPickerOpened(false);
  };

  const openCustomRange = () => {
    setPreset("custom");
    setDraftRange(appliedRange);
  };

  const applyCustomRange = () => {
    if (!draftRange[0] || !draftRange[1]) {
      return;
    }
    setPreset("custom");
    updateFilters({ preset: "custom", startDate: dayjs(draftRange[0]).format("YYYY-MM-DD"), endDate: dayjs(draftRange[1]).format("YYYY-MM-DD") });
    setPickerOpened(false);
  };

  const updateDraftStart = (value: Date | null) => {
    setPreset("custom");
    setDraftRange(([_, end]) => [value, end]);
  };

  const updateDraftEnd = (value: Date | null) => {
    setPreset("custom");
    setDraftRange(([start]) => [start, value]);
  };

  return (
    <PageAccessGuard pageSlug={PAGE_SLUG}>
      <Stack gap="lg">
        <Paper
          withBorder
          radius="xl"
          p={isMobile ? "md" : "lg"}
          style={{
            background: "linear-gradient(135deg, var(--mantine-color-gray-0) 0%, var(--mantine-color-blue-0) 100%)",
          }}
        >
          <Stack gap="md">
            <Group justify="center" align="center">
              <Group gap="sm" wrap="nowrap" justify="center">
                <ThemeIcon size={isMobile ? 42 : 48} radius="xl" variant="filled" color="dark">
                  <IconTargetArrow size={isMobile ? 22 : 26} />
                </ThemeIcon>
                <Stack gap={0} align="center">
                  <Text size="xs" tt="uppercase" fw={700} c="dimmed" style={{ letterSpacing: "0.08em" }}>
                    Performance
                  </Text>
                  <Title order={isMobile ? 2 : 1}>{title}</Title>
                </Stack>
              </Group>
            </Group>

            <Popover
              opened={pickerOpened}
              onChange={setPickerOpened}
              width={isMobile ? "target" : 760}
              position="bottom"
              shadow="md"
              withArrow
              trapFocus
            >
              <Popover.Target>
                <Paper
                  component="button"
                  type="button"
                  withBorder
                  radius="xl"
                  p={isMobile ? "md" : "lg"}
                  onClick={() => setPickerOpened((current) => !current)}
                  style={{
                    width: "100%",
                    cursor: "pointer",
                    background: "var(--mantine-color-body)",
                    borderColor: "var(--mantine-color-gray-3)",
                  }}
                >
                  <Stack gap={4} align="center">
                    <Text size="10px" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: "0.12em" }}>
                      {activePresetLabel}
                    </Text>
                    <Group gap="xs" wrap="nowrap" justify="center">
                      <IconCalendarEvent size={16} />
                      <Text fw={600} ta="center">
                        {formatDisplayRange(appliedRange)}
                      </Text>
                      <IconChevronDown size={16} />
                    </Group>
                  </Stack>
                </Paper>
              </Popover.Target>

              <Popover.Dropdown p={isMobile ? "sm" : "md"}>
                <SimpleGrid cols={{ base: 1, md: preset === "custom" ? 2 : 1 }} spacing="md">
                  <Stack gap={6}>
                    {DATE_PRESET_OPTIONS.map((option) => (
                      <Button
                        key={option.value}
                        variant={preset === option.value ? "filled" : "subtle"}
                        color={preset === option.value ? "dark" : "gray"}
                        styles={{ inner: { justifyContent: "flex-start" } }}
                        onClick={() => {
                          if (option.value === "custom") {
                            openCustomRange();
                            return;
                          }
                          applyPreset(option.value);
                        }}
                      >
                        {option.label}
                      </Button>
                    ))}
                  </Stack>

                  {preset === "custom" && (
                    <Stack gap="sm">
                      <Group grow>
                        <div style={{ position: "relative", width: "100%" }}>
                          <Text
                            size="10px"
                            fw={700}
                            c="dimmed"
                            style={{
                              position: "absolute",
                              top: -5,
                              left: 10,
                              zIndex: 1,
                              letterSpacing: "0.06em",
                              textTransform: "uppercase",
                              background: "var(--mantine-color-body)",
                              paddingInline: 4,
                              lineHeight: 1,
                              pointerEvents: "none",
                            }}
                          >
                            Start
                          </Text>
                          <DatePickerInput
                            value={draftRange[0]}
                            onChange={updateDraftStart}
                            valueFormat="DD/MM/YYYY"
                            maxDate={draftRange[1] ?? undefined}
                            clearable={false}
                            styles={{ input: { paddingTop: 14, paddingBottom: 8, textAlign: "center" } }}
                          />
                        </div>
                        <div style={{ position: "relative", width: "100%" }}>
                          <Text
                            size="10px"
                            fw={700}
                            c="dimmed"
                            style={{
                              position: "absolute",
                              top: -5,
                              left: 10,
                              zIndex: 1,
                              letterSpacing: "0.06em",
                              textTransform: "uppercase",
                              background: "var(--mantine-color-body)",
                              paddingInline: 4,
                              lineHeight: 1,
                              pointerEvents: "none",
                            }}
                          >
                            End
                          </Text>
                          <DatePickerInput
                            value={draftRange[1]}
                            onChange={updateDraftEnd}
                            valueFormat="DD/MM/YYYY"
                            minDate={draftRange[0] ?? undefined}
                            maxDate={new Date()}
                            clearable={false}
                            styles={{ input: { paddingTop: 14, paddingBottom: 8, textAlign: "center" } }}
                          />
                        </div>
                      </Group>
                      <DatePicker
                        type="range"
                        value={draftRange}
                        onChange={(value) => {
                          setPreset("custom");
                          setDraftRange(value);
                        }}
                        numberOfColumns={isMobile ? 1 : 2}
                        maxDate={new Date()}
                        allowSingleDateInRange
                      />
                      <Group justify="flex-end">
                        <Button
                          variant="default"
                          onClick={() => {
                            setDraftRange(appliedRange);
                            setPickerOpened(false);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button color="dark" onClick={applyCustomRange} disabled={!draftRange[0] || !draftRange[1]}>
                          Apply
                        </Button>
                      </Group>
                    </Stack>
                  )}
                </SimpleGrid>
              </Popover.Dropdown>
            </Popover>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <MultiSelect aria-label="Product types" placeholder="All product types" searchable clearable value={productTypeIds} disabled={catalogLoading}
                classNames={classes} clearButtonProps={{ "aria-label": "Clear product types", "aria-hidden": false, tabIndex: 0 }} nothingFoundMessage="No product types found"
                data={catalog.productTypes.map(type => ({ value: String(type.id), label: type.name }))}
                onChange={values => updateFilters({ productTypeIds: values, productIds: productIds.filter(id => !values.length || catalog.products.some(product => String(product.id) === id && values.includes(String(product.productTypeId)))) })} />
              <MultiSelect aria-label="Products" placeholder="All products" searchable clearable value={productIds} disabled={catalogLoading}
                classNames={classes} clearButtonProps={{ "aria-label": "Clear products", "aria-hidden": false, tabIndex: 0 }} nothingFoundMessage="No products found"
                data={catalog.products.filter(product => !productTypeIds.length || productTypeIds.includes(String(product.productTypeId)))
                  .map(product => ({ value: String(product.id), label: product.name }))} onChange={values => updateFilters({ productIds: values })} />
            </SimpleGrid>
            {catalogError && <Text c="red" size="sm" ta="center">Unable to load product filters. Refresh the page to retry.</Text>}
          </Stack>
        </Paper>

        {error ? (
          <Alert color="red" radius="lg" title="Failed to load marketing data">
            {error}
          </Alert>
        ) : null}

        {loading && !data ? (
          <Paper withBorder radius="xl" p="xl">
            <Group justify="center">
              <Loader />
            </Group>
          </Paper>
        ) : null}

        {data ? (
          <Tabs defaultValue="google" keepMounted={false} variant="pills" radius="xl" color="dark">
            <Tabs.List grow style={isMobile
              ? { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }
              : { gap: 12 }}>
              <Tabs.Tab
                value="overall"
                leftSection={isMobile ? undefined : <IconChartBar size={16} />}
                style={{ minWidth: 0, paddingInline: isMobile ? 8 : 16, minHeight: isMobile ? 38 : 42, fontSize: isMobile ? "0.85rem" : undefined }}
              >
                Overall
              </Tabs.Tab>
              <Tabs.Tab
                value="google"
                leftSection={isMobile ? undefined : <IconBrandGoogle size={16} />}
                style={{ minWidth: 0, paddingInline: isMobile ? 8 : 16, minHeight: isMobile ? 38 : 42, fontSize: isMobile ? "0.85rem" : undefined }}
              >
                Google Ads
              </Tabs.Tab>
              <Tabs.Tab
                value="meta"
                leftSection={isMobile ? undefined : <IconBrandMeta size={16} />}
                style={{ minWidth: 0, paddingInline: isMobile ? 8 : 16, minHeight: isMobile ? 38 : 42, fontSize: isMobile ? "0.85rem" : undefined }}
              >
                Meta Ads
              </Tabs.Tab>
              <Tabs.Tab
                value="cross-sales"
                leftSection={isMobile ? undefined : <IconReceipt2 size={16} />}
                style={{ minWidth: 0, paddingInline: isMobile ? 8 : 16, minHeight: isMobile ? 38 : 42, fontSize: isMobile ? "0.85rem" : undefined }}
              >
                Cross-sales
              </Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="overall" pt="lg">
              <TabContent
                data={data.overall}
                costValue={data.overall.googleAdsCost}
                costCurrency={data.overall.googleCostCurrency}
                costError={data.overall.costError ?? data.googleAds.costError}
                costLabel="Cost"
                isMobile={Boolean(isMobile)}
                accent="red"
              />
            </Tabs.Panel>

            <Tabs.Panel value="google" pt="lg">
              <AttributionReconciliationPanel />
              <TabContent
                data={data.googleAds}
                costValue={data.googleAds.googleAdsCost}
                costCurrency={data.googleAds.costCurrency}
                costLabel="Cost"
                costError={data.googleAds.costError}
                googleCostRows={data.googleAds.googleCostRows}
                isMobile={Boolean(isMobile)}
                accent="red"
              />
            </Tabs.Panel>

            <Tabs.Panel value="meta" pt="lg">
              <TabContent data={data.metaAds} isMobile={Boolean(isMobile)} accent="pink" />
            </Tabs.Panel>
            <Tabs.Panel value="cross-sales" pt="lg">
              <SuccessSalesPanel rows={data.successSales ?? null} />
            </Tabs.Panel>
          </Tabs>
        ) : null}
      </Stack>
    </PageAccessGuard>
  );
};

export default MarketingPage;
