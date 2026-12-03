import { useMemo, useState } from "react";
import { Button, Group, Pagination, Select, Stack, Text, TextInput } from "@mantine/core";
import classes from "./MarketingTableControls.module.css";

export type MarketingColumn<T> = { key: string; label: string; value: (row: T) => string | number | null | undefined };
export type RowCondition = "contains" | "equals" | "gte" | "lte" | "empty";

export function filterAndSortMarketingRows<T>(rows: T[], columns: MarketingColumn<T>[], query: string,
  filterKey: string, condition: RowCondition, sortKey: string, descending: boolean): T[] {
  const search = query.trim().toLocaleLowerCase();
  const fields = filterKey === "all" ? columns : columns.filter(column => column.key === filterKey);
  const filtered = !search && condition !== "empty" ? [...rows] : rows.filter(row => fields.some(column => {
    const raw = column.value(row);
    if (condition === "empty") return raw == null || raw === "";
    if (raw == null) return false;
    const text = String(raw).toLocaleLowerCase();
    if (condition === "gte" || condition === "lte") {
      const expected = Number(search), value = Number(raw);
      return search !== "" && Number.isFinite(expected) && Number.isFinite(value)
        && (condition === "gte" ? value >= expected : value <= expected);
    }
    return condition === "equals" ? text === search : text.includes(search);
  }));
  const sort = columns.find(column => column.key === sortKey);
  if (!sort) return filtered;
  return filtered.sort((a, b) => {
    const left = sort.value(a), right = sort.value(b);
    if (left == null || left === "") return right == null || right === "" ? 0 : 1;
    if (right == null || right === "") return -1;
    const result = typeof left === "number" && typeof right === "number" ? left - right
      : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
    return descending ? -result : result;
  });
}

export function useMarketingRows<T>(rows: T[], columns: MarketingColumn<T>[], label: string, paginate = false) {
  const [query, setQuery] = useState("");
  const [filterKey, setFilterKey] = useState("all");
  const [condition, setCondition] = useState<RowCondition>("contains");
  const [sortKey, setSortKey] = useState(columns[0]?.key ?? "");
  const [descending, setDescending] = useState(false);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState("25");
  const sorted = useMemo(() => filterAndSortMarketingRows(rows, columns, query, filterKey, condition, sortKey, descending),
    [rows, columns, query, filterKey, condition, sortKey, descending]);
  const pages = Math.max(1, Math.ceil(sorted.length / Number(size)));
  const currentPage = Math.min(page, pages);
  const visible = paginate ? sorted.slice((currentPage - 1) * Number(size), currentPage * Number(size)) : sorted;
  const options = columns.map(column => ({ value: column.key, label: column.label }));
  const reset = () => setPage(1);
  return { rows: visible, controls: (
    <Stack gap="xs" mb="md" className={classes.controls}>
      <Group gap="xs" grow align="flex-end">
        <TextInput label="Filter" aria-label={`${label} filter`} placeholder="Search rows" value={query} disabled={condition === "empty"}
          onChange={event => { setQuery(event.currentTarget.value); reset(); }} style={{ minWidth: 140 }} />
        <Select label="Column" aria-label={`${label} filter column`} value={filterKey} data={[{ value: "all", label: "All columns" }, ...options]}
          onChange={value => { setFilterKey(value ?? "all"); reset(); }} allowDeselect={false} style={{ minWidth: 130 }} />
        <Select label="Condition" aria-label={`${label} filter condition`} value={condition}
          data={[{ value: "contains", label: "Contains" }, { value: "equals", label: "Equals" }, { value: "gte", label: "At least (number)" },
            { value: "lte", label: "At most (number)" }, { value: "empty", label: "Not recorded" }]}
          onChange={value => { setCondition(value as RowCondition); reset(); }} allowDeselect={false} style={{ minWidth: 150 }} />
      </Group>
      <Group gap="xs" justify="center" align="flex-end">
        <Select label="Sort by" aria-label={`${label} sort column`} value={sortKey} data={options}
          onChange={value => { setSortKey(value ?? ""); reset(); }} allowDeselect={false} style={{ minWidth: 150, flex: 1 }} />
        <Button variant="light" aria-label={`${label} sort direction`} onClick={() => { setDescending(value => !value); reset(); }}>
          {descending ? "Descending ↓" : "Ascending ↑"}
        </Button>
        <Button variant="subtle" onClick={() => { setQuery(""); setFilterKey("all"); setCondition("contains"); reset(); }}>Clear filters</Button>
      </Group>
      <Text size="xs" c="dimmed" ta="center">{sorted.length} of {rows.length} rows</Text>
    </Stack>
  ), pagination: paginate && sorted.length > 0 ? (
    <Group justify="center" mt="md" gap="sm">
      <Text size="sm">{(currentPage - 1) * Number(size) + 1}–{Math.min(currentPage * Number(size), sorted.length)} of {sorted.length}</Text>
      <Select aria-label={`${label} rows per page`} value={size} data={["10", "25", "50", "100"]} w={85}
        onChange={value => { setSize(value ?? "25"); reset(); }} allowDeselect={false} />
      <Pagination value={currentPage} onChange={setPage} total={pages} size="sm" siblings={1} boundaries={1} />
    </Group>
  ) : null };
}
