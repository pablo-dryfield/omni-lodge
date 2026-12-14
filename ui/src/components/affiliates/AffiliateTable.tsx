import { useMemo, useState, type ReactNode } from "react";
import {
  ActionIcon,
  Badge,
  Button,
  Collapse,
  Group,
  Pagination,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import {
  IconArrowDown,
  IconArrowsSort,
  IconArrowUp,
  IconFilter,
  IconPlus,
  IconSearch,
  IconX,
} from "@tabler/icons-react";

export type AffiliateColumn<T> = {
  key: string;
  label: string;
  value: (row: T) => string | number | null | undefined;
  render?: (row: T) => ReactNode;
};
type Filter = { field: string; operator: string; value: string };
const operators = [
  { value: "contains", label: "Contains" },
  { value: "equals", label: "Equals" },
  { value: "gte", label: "At least / after" },
  { value: "lte", label: "At most / before" },
];

export function selectAffiliateRows<T>(
  rows: T[],
  columns: AffiliateColumn<T>[],
  search: string,
  filters: Filter[],
  sort: string,
  descending: boolean,
) {
  const term = search.trim().toLocaleLowerCase();
  const selected = rows.filter(
    (row) =>
      (!term ||
        columns.some((c) =>
          String(c.value(row) ?? "")
            .toLocaleLowerCase()
            .includes(term),
        )) &&
      filters.every((f) => {
        if (!f.value.trim()) return true;
        const column = columns.find((c) => c.key === f.field);
        if (!column) return true;
        const raw = column.value(row);
        if (raw == null) return false;
        const left = String(raw).toLocaleLowerCase(),
          right = f.value.trim().toLocaleLowerCase();
        if (f.operator === "contains") return left.includes(right);
        if (f.operator === "equals") return left === right;
        if (typeof raw === "number") {
          const n = Number(right);
          return (
            Number.isFinite(n) && (f.operator === "gte" ? raw >= n : raw <= n)
          );
        }
        return f.operator === "gte" ? left >= right : left <= right;
      }),
  );
  const column = columns.find((c) => c.key === sort);
  if (!column) return selected;
  return selected.sort((a, b) => {
    const left = column.value(a),
      right = column.value(b);
    // Missing values always follow known values, in either direction.
    if (left == null || right == null)
      return left == null ? (right == null ? 0 : 1) : -1;
    const order =
      typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left).localeCompare(String(right), undefined, {
            numeric: true,
            sensitivity: "base",
          });
    return descending ? -order : order;
  });
}

export default function AffiliateTable<T>({
  name,
  rows,
  columns,
  rowKey,
  initialSort,
  initialDescending = false,
  actions,
  empty = "No results match these filters.",
}: {
  name: string;
  rows: T[];
  columns: AffiliateColumn<T>[];
  rowKey: (row: T) => string | number;
  initialSort?: string;
  initialDescending?: boolean;
  actions?: (row: T) => ReactNode;
  empty?: string;
}) {
  const [search, setSearch] = useState(""),
    [sort, setSort] = useState(initialSort ?? columns[0]?.key ?? ""),
    [descending, setDescending] = useState(initialDescending);
  const [filters, setFilters] = useState<Filter[]>([]),
    [filtersOpen, setFiltersOpen] = useState(false),
    [page, setPage] = useState(1),
    [size, setSize] = useState("10");
  const selected = useMemo(
    () => selectAffiliateRows(rows, columns, search, filters, sort, descending),
    [rows, columns, search, filters, sort, descending],
  );
  const total = Math.max(1, Math.ceil(selected.length / Number(size))),
    current = Math.min(page, total);
  const changeFilter = (index: number, patch: Partial<Filter>) => {
    setFilters((old) =>
      old.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    );
    setPage(1);
  };
  return (
    <Stack gap="sm" aria-label={`${name} table`}>
      <Group justify="center" gap="xs">
        <TextInput
          aria-label={`Search ${name}`}
          placeholder="Search…"
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(1);
          }}
          style={{ flex: "1 1 190px", maxWidth: 420 }}
        />
        <Button
          variant={filters.length ? "light" : "default"}
          leftSection={<IconFilter size={16} />}
          onClick={() => setFiltersOpen((v) => !v)}
          aria-expanded={filtersOpen}
        >
          Filters
          {filters.some((f) => f.value)
            ? ` (${filters.filter((f) => f.value).length})`
            : ""}
        </Button>
        <Select
          aria-label={`Rows per page for ${name}`}
          value={size}
          onChange={(v) => {
            setSize(v ?? "10");
            setPage(1);
          }}
          data={["10", "25", "50"].map((value) => ({
            value,
            label: `${value} / page`,
          }))}
          w={115}
          allowDeselect={false}
          styles={{ input: { textAlign: "center" } }}
        />
      </Group>
      <Collapse in={filtersOpen}>
        <Stack
          gap="xs"
          p="sm"
          bg="var(--mantine-color-gray-0)"
          style={{ borderRadius: 10 }}
        >
          {filters.map((f, i) => (
            <Group key={i} gap="xs" justify="center">
              <Select
                aria-label={`Filter ${i + 1} column for ${name}`}
                data={columns.map((c) => ({ value: c.key, label: c.label }))}
                value={f.field}
                onChange={(v) =>
                  changeFilter(i, { field: v ?? columns[0].key })
                }
                style={{ flex: "1 1 150px" }}
                allowDeselect={false}
              />
              <Select
                aria-label={`Filter ${i + 1} comparison for ${name}`}
                data={operators}
                value={f.operator}
                onChange={(v) => changeFilter(i, { operator: v ?? "contains" })}
                style={{ flex: "1 1 150px" }}
                allowDeselect={false}
              />
              <TextInput
                aria-label={`Filter ${i + 1} value for ${name}`}
                placeholder="Value"
                value={f.value}
                onChange={(e) =>
                  changeFilter(i, { value: e.currentTarget.value })
                }
                style={{ flex: "1 1 150px" }}
              />
              <ActionIcon
                aria-label={`Remove filter ${i + 1} for ${name}`}
                variant="subtle"
                onClick={() => {
                  setFilters((old) => old.filter((_, n) => n !== i));
                  setPage(1);
                }}
              >
                <IconX size={16} />
              </ActionIcon>
            </Group>
          ))}
          <Group justify="center">
            <Button
              size="xs"
              variant="subtle"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                setFilters((old) => [
                  ...old,
                  { field: columns[0].key, operator: "contains", value: "" },
                ])
              }
            >
              Add filter
            </Button>
            {!!filters.length && (
              <Button
                size="xs"
                variant="subtle"
                color="gray"
                onClick={() => {
                  setFilters([]);
                  setPage(1);
                }}
              >
                Reset filters
              </Button>
            )}
          </Group>
        </Stack>
      </Collapse>
      <ScrollArea>
        <Table
          highlightOnHover
          verticalSpacing="sm"
          horizontalSpacing="sm"
          styles={{
            th: {
              textAlign: "center",
              background: "var(--mantine-color-gray-0)",
            },
            td: { textAlign: "center", verticalAlign: "middle" },
          }}
        >
          <Table.Thead>
            <Table.Tr>
              {columns.map((c) => (
                <Table.Th
                  key={c.key}
                  aria-sort={
                    sort === c.key
                      ? descending
                        ? "descending"
                        : "ascending"
                      : "none"
                  }
                >
                  <UnstyledButton
                    onClick={() => {
                      setSort(c.key);
                      setDescending(sort === c.key ? !descending : false);
                      setPage(1);
                    }}
                    aria-label={`Sort ${name} by ${c.label}`}
                    style={{
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                      width: "100%",
                    }}
                  >
                    <Group gap={5} justify="center" wrap="nowrap">
                      {c.label}
                      {sort !== c.key ? (
                        <IconArrowsSort size={13} />
                      ) : descending ? (
                        <IconArrowDown size={13} />
                      ) : (
                        <IconArrowUp size={13} />
                      )}
                    </Group>
                  </UnstyledButton>
                </Table.Th>
              ))}
              {actions && <Table.Th>Actions</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {selected
              .slice((current - 1) * Number(size), current * Number(size))
              .map((row) => (
                <Table.Tr key={rowKey(row)}>
                  {columns.map((c) => (
                    <Table.Td key={c.key}>
                      {c.render ? c.render(row) : (c.value(row) ?? "—")}
                    </Table.Td>
                  ))}
                  {actions && <Table.Td>{actions(row)}</Table.Td>}
                </Table.Tr>
              ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      {!selected.length && (
        <Text ta="center" c="dimmed" py="lg">
          {empty}
        </Text>
      )}
      <Group justify="center" gap="sm">
        <Badge variant="light" color="gray">
          {selected.length
            ? `${(current - 1) * Number(size) + 1}–${Math.min(current * Number(size), selected.length)}`
            : "0"}{" "}
          of {selected.length}
          {selected.length !== rows.length ? ` · ${rows.length} total` : ""}
        </Badge>
        <Pagination
          size="sm"
          total={total}
          value={current}
          onChange={setPage}
          getControlProps={(control) => ({
            "aria-label": `${control} page of ${name}`,
          })}
        />
      </Group>
    </Stack>
  );
}
