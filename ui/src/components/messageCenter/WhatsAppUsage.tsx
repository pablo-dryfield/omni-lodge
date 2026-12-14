import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Pagination,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { IconRefresh } from "@tabler/icons-react";
import { whatsappApi } from "../../api/whatsappMessages";
import { messageError } from "../../api/messageCenter";
dayjs.extend(utc);
dayjs.extend(timezone);
const today = () => dayjs().tz("Europe/Warsaw");

type Point = {
  date: string;
  start: number;
  country?: string;
  pricing_category?: string;
  pricing_type?: string;
  volume: number;
  cost: number | null;
  pln: number | null;
  estimate?: {
    eur: number | null;
    pln: number | null;
    unitRate: number | null;
    market: string | null;
    cardFrom: string | null;
    basis: string | null;
    reason: string | null;
    source: string | null;
    fx: {
      rate: number;
      source: string;
      effectiveAt: string;
      table: string;
    } | null;
  };
  fx?: { rate: number; source: string | null; effectiveAt: string } | null;
};
type Local = {
  label: string;
  category: string | null;
  delivered: number;
  billable: number;
  free: number;
  unknown: number;
};
type Report = {
  costAvailable?: boolean;
  available: boolean;
  source: string;
  error: string | null;
  currency: string | null;
  fetchedAt: string | null;
  estimation?: {
    rateCards: {
      from: string;
      through: string;
      source: string;
      verifiedOn: string;
    }[];
    excludes: string;
  };
  points: Point[];
  local: Local[];
};
const money = (n: number | null, currency = "PLN") =>
  n === null
    ? "Unavailable"
    : new Intl.NumberFormat("en-GB", {
        style: "currency",
        currency,
        maximumFractionDigits: 2,
      }).format(n);
export default function WhatsAppUsage() {
  const [params, setParams] = useSearchParams(),
    [page, setPage] = useState(1),
    [localPage, setLocalPage] = useState(1);
  const start =
      params.get("costStart") ?? today().startOf("month").format("YYYY-MM-DD"),
    end = params.get("costEnd") ?? today().format("YYYY-MM-DD"),
    country = params.get("costCountry") ?? "",
    category = params.get("costCategory") ?? "",
    billing = params.get("costBilling") ?? "",
    sort = params.get("costSort") ?? "date_desc";
  const update = (patch: Record<string, string>) => {
    setPage(1);
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch))
      v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: true });
  };
  const query = useQuery<Report>({
    queryKey: ["wa-usage", start, end],
    queryFn: () => whatsappApi.usage(start, end),
    retry: false,
  });
  const [refreshError, setRefreshError] = useState(""),
    [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    setRefreshError("");
    try {
      await whatsappApi.usage(start, end, true);
      await query.refetch();
    } catch (e) {
      setRefreshError(messageError(e));
    } finally {
      setRefreshing(false);
    }
  };
  const filtered = useMemo(() => {
    const list = (query.data?.points ?? []).filter(
      (p) =>
        (!country || p.country === country) &&
        (!category || p.pricing_category === category) &&
        (!billing ||
          (billing === "paid"
            ? p.pricing_type === "REGULAR"
            : p.pricing_type?.startsWith("FREE"))),
    );
    return list.sort((a, b) =>
      sort === "cost_desc"
        ? ((b.estimate ? b.estimate.pln : b.pln) ?? -1) -
          ((a.estimate ? a.estimate.pln : a.pln) ?? -1)
        : sort === "volume_desc"
          ? b.volume - a.volume
          : sort === "date_asc"
            ? a.start - b.start
            : b.start - a.start,
    );
  }, [query.data, country, category, billing, sort]);
  useEffect(() => {
    setPage(1);
    setLocalPage(1);
  }, [start, end, category]);
  const ready = query.data?.available ?? false,
    native =
      ready &&
      query.data?.costAvailable !== false &&
      filtered.every((p) => p.cost !== null)
        ? filtered.reduce((s, p) => s + (p.cost ?? 0), 0)
        : null,
    pln =
      ready &&
      filtered.every((p) => (p.estimate ? p.estimate.pln : p.pln) !== null)
        ? filtered.reduce(
            (s, p) => s + ((p.estimate ? p.estimate.pln : p.pln) ?? 0),
            0,
          )
        : null;
  const categories = [
      ...new Set(
        (query.data?.points ?? [])
          .map((p) => p.pricing_category)
          .filter(Boolean),
      ),
    ] as string[],
    countries = [
      ...new Set(
        (query.data?.points ?? []).map((p) => p.country).filter(Boolean),
      ),
    ] as string[];
  const local = (query.data?.local ?? [])
    .filter((p) => !category || p.category?.toUpperCase() === category)
    .sort((a, b) => b.delivered - a.delivered);
  return (
    <Stack>
      <Group justify="center" align="end">
        <TextInput
          type="date"
          label="From"
          value={start}
          onChange={(e) => update({ costStart: e.currentTarget.value })}
        />
        <TextInput
          type="date"
          label="To"
          value={end}
          max={today().format("YYYY-MM-DD")}
          onChange={(e) => update({ costEnd: e.currentTarget.value })}
        />
        <Button
          leftSection={<IconRefresh size={16} />}
          variant="light"
          loading={refreshing}
          onClick={() => void refresh()}
        >
          Refresh costs
        </Button>
      </Group>
      {(query.error || refreshError || query.data?.error) && (
        <Alert color="orange">
          {refreshError || query.data?.error || messageError(query.error)}
        </Alert>
      )}
      {query.isLoading && <Loader />}
      <Text size="xs" c="dimmed" ta="center">
        {query.data?.estimation
          ? "PLN estimate: Meta rate card x delivered messages x dated NBP rate. Excludes taxes and provider fees."
          : "Meta costs are approximate, before final invoice adjustments. PLN uses recorded exchange rates."}
      </Text>
      <Group justify="center">
        {query.data && (
          <Badge color={query.data.source === "stale" ? "orange" : "blue"}>
            Meta delivery data · {query.data.source}
          </Badge>
        )}
        {query.data?.fetchedAt && (
          <Text size="xs" c="dimmed">
            Updated {new Date(query.data.fetchedAt).toLocaleString("en-GB")}
          </Text>
        )}
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
        {[
          ["Estimated spend · PLN", money(pln)],
          [
            "Meta cost · " + (query.data?.currency ?? ""),
            money(native, query.data?.currency ?? "PLN"),
          ],
          [
            "Delivered",
            ready
              ? filtered.reduce((s, p) => s + p.volume, 0).toLocaleString()
              : "—",
          ],
          [
            "Billable / free",
            ready
              ? `${filtered.filter((p) => p.pricing_type === "REGULAR").reduce((s, p) => s + p.volume, 0)} / ${filtered.filter((p) => p.pricing_type?.startsWith("FREE")).reduce((s, p) => s + p.volume, 0)}`
              : "—",
          ],
        ].map(([label, value]) => (
          <Paper withBorder p="md" radius="md" ta="center" key={label}>
            <Text size="sm" c="dimmed">
              {label}
            </Text>
            <Text fw={800} size="xl">
              {value}
            </Text>
          </Paper>
        ))}
      </SimpleGrid>
      {ready && query.data?.estimation && (
        <Group justify="center">
          <Badge
            variant="light"
            color={
              filtered.some((p) => p.estimate?.pln == null) ? "orange" : "teal"
            }
          >
            {filtered
              .filter((p) => p.estimate?.pln != null)
              .reduce((s, p) => s + p.volume, 0)}{" "}
            / {filtered.reduce((s, p) => s + p.volume, 0)} messages priced
          </Badge>
          {filtered.some((p) => p.estimate?.pln == null) && (
            <Text size="xs" c="dimmed">
              Some messages are unpriced. See row details.
            </Text>
          )}
        </Group>
      )}
      <Group justify="center" grow>
        <Select
          aria-label="Cost country"
          placeholder="All countries"
          clearable
          searchable
          value={country || null}
          data={countries.map((value) => ({ value, label: value }))}
          onChange={(v) => update({ costCountry: v ?? "" })}
        />
        <Select
          aria-label="Cost category"
          placeholder="All categories"
          clearable
          value={category || null}
          data={categories.map((value) => ({ value, label: value }))}
          onChange={(v) => update({ costCategory: v ?? "" })}
        />
        <Select
          aria-label="Billing type"
          placeholder="Billable and free"
          clearable
          value={billing || null}
          data={[
            { value: "paid", label: "Billable" },
            { value: "free", label: "Free" },
          ]}
          onChange={(v) => update({ costBilling: v ?? "" })}
        />
        <Select
          aria-label="Cost sorting"
          value={sort}
          onChange={(v) => update({ costSort: v ?? "date_desc" })}
          data={[
            { value: "date_desc", label: "Newest first" },
            { value: "date_asc", label: "Oldest first" },
            { value: "cost_desc", label: "Highest cost" },
            { value: "volume_desc", label: "Most messages" },
          ]}
        />
      </Group>
      <Paper withBorder radius="md">
        <ScrollArea>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                {[
                  "Date",
                  "Country",
                  "Category",
                  "Billing",
                  "Delivered",
                  query.data?.currency ?? "Native cost",
                  "PLN estimate",
                ].map((x) => (
                  <Table.Th ta="center" key={x}>
                    {x}
                  </Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filtered.slice((page - 1) * 25, page * 25).map((p, i) => (
                <Table.Tr key={`${p.start}-${i}`}>
                  <Table.Td ta="center">{p.date}</Table.Td>
                  <Table.Td ta="center">{p.country ?? "—"}</Table.Td>
                  <Table.Td ta="center">{p.pricing_category ?? "—"}</Table.Td>
                  <Table.Td ta="center">
                    <Badge
                      variant="light"
                      color={p.pricing_type === "REGULAR" ? "orange" : "teal"}
                    >
                      {p.pricing_type ?? "Unknown"}
                    </Badge>
                  </Table.Td>
                  <Table.Td ta="center">{p.volume}</Table.Td>
                  <Table.Td ta="center">
                    {money(p.cost, query.data?.currency ?? "PLN")}
                  </Table.Td>
                  <Table.Td ta="center">
                    <Tooltip
                      multiline
                      w={300}
                      events={{ hover: true, focus: true, touch: true }}
                      label={
                        p.estimate
                          ? [
                              p.estimate.reason,
                              p.estimate.market,
                              p.estimate.unitRate != null
                                ? `EUR ${p.estimate.unitRate} / message`
                                : null,
                              p.estimate.basis,
                              p.estimate.cardFrom
                                ? `Rate card ${p.estimate.cardFrom}`
                                : null,
                              p.estimate.fx
                                ? `${p.estimate.fx.source} ${p.estimate.fx.table}: ${p.estimate.fx.rate} (${p.estimate.fx.effectiveAt})`
                                : p.estimate.eur === 0
                                  ? "Confirmed free by Meta"
                                  : "Dated NBP rate unavailable",
                            ]
                              .filter(Boolean)
                              .join(" \u00b7 ")
                          : p.fx
                            ? `Rate ${p.fx.rate} · ${p.fx.source ?? "Configured rate"} · ${p.fx.effectiveAt}`
                            : "No recorded PLN rate for this date"
                      }
                    >
                      <Text
                        size="sm"
                        fw={600}
                        tabIndex={0}
                        style={{ cursor: "help" }}
                      >
                        {money(p.estimate ? p.estimate.pln : p.pln)}
                      </Text>
                    </Tooltip>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
        {!filtered.length && !query.isLoading && (
          <Text ta="center" p="lg" c="dimmed">
            {ready
              ? "No delivered messages in these filters."
              : "Cost data is unavailable."}
          </Text>
        )}
        <Group justify="center" p="sm">
          <Pagination
            total={Math.max(1, Math.ceil(filtered.length / 25))}
            value={page}
            onChange={setPage}
          />
        </Group>
      </Paper>
      {!!local.length && (
        <Paper withBorder p="md" radius="md">
          <Text fw={700} ta="center" mb="sm">
            Observed template & broadcast deliveries
          </Text>
          <ScrollArea>
            <Table striped>
              <Table.Thead>
                <Table.Tr>
                  {[
                    "Template / broadcast",
                    "Category",
                    "Delivered",
                    "Billable",
                    "Free",
                    "Unclassified",
                  ].map((x) => (
                    <Table.Th ta="center" key={x}>
                      {x}
                    </Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {local
                  .slice((localPage - 1) * 10, localPage * 10)
                  .map((p, i) => (
                    <Table.Tr key={i}>
                      <Table.Td>{p.label}</Table.Td>
                      <Table.Td ta="center">{p.category ?? "—"}</Table.Td>
                      <Table.Td ta="center">{p.delivered}</Table.Td>
                      <Table.Td ta="center">{p.billable}</Table.Td>
                      <Table.Td ta="center">{p.free}</Table.Td>
                      <Table.Td ta="center">{p.unknown}</Table.Td>
                    </Table.Tr>
                  ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
          <Group justify="center" mt="sm">
            <Pagination
              total={Math.max(1, Math.ceil(local.length / 10))}
              value={localPage}
              onChange={setLocalPage}
            />
          </Group>
        </Paper>
      )}
    </Stack>
  );
}
