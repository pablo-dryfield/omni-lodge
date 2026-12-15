import portalStyles from '../partners/PartnerPortal.module.css';
import { useMemo, useState, type ReactNode } from "react";
import {
  ActionIcon,
  Badge,
  Box,
  Card,
  SimpleGrid,
  Button,
  Collapse,
  Group,
  Pagination,
  Popover,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { affiliateTableCsv } from "../../utils/affiliateTableExport";
import {
  IconArrowDown,
  IconArrowsSort,
  IconArrowUp,
  IconDownload,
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
  exportValue?: (row: T) => string | number | null | undefined;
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
  columnFilters = false,
  exportable = false,
  footerExport = false,
  toolbarActions,
  toolbarTitle,
  empty = "No results match these filters.",
}: {
  name: string;
  rows: T[];
  columns: AffiliateColumn<T>[];
  rowKey: (row: T) => string | number;
  initialSort?: string;
  initialDescending?: boolean;
  actions?: (row: T) => ReactNode;
  columnFilters?: boolean;
  exportable?: boolean;
  footerExport?: boolean;
  toolbarActions?: ReactNode;
  toolbarTitle?: ReactNode;
  empty?: string;
}) {
  const mobile = useMediaQuery("(max-width: 48em)");
  const compactCards = useMediaQuery("(max-width: 64em)") && columnFilters;
  const wideToolbar = useMediaQuery("(min-width: 64em)");
  const [search, setSearch] = useState(""),
    [sort, setSort] = useState(initialSort ?? columns[0]?.key ?? ""),
    [descending, setDescending] = useState(initialDescending);
  const [mobileColumnControls, setMobileColumnControls] = useState(false);
  const [filters, setFilters] = useState<Filter[]>([]),
    [filtersOpen, setFiltersOpen] = useState(false),
    [openColumn, setOpenColumn] = useState<string | null>(null),
    [page, setPage] = useState(1),
    [size, setSize] = useState("10");
  const selected = useMemo(
    () => selectAffiliateRows(rows, columns, search, filters, sort, descending),
    [rows, columns, search, filters, sort, descending],
  );
  const total = Math.max(1, Math.ceil(selected.length / Number(size))),
    current = Math.min(page, total);
  const visibleRows = selected.slice((current - 1) * Number(size), current * Number(size));
  const resultCount = `${selected.length ? `${(current - 1) * Number(size) + 1}–${Math.min(current * Number(size), selected.length)}` : "0"} of ${selected.length}${selected.length !== rows.length ? ` · ${rows.length} total` : ""}`;
  const exportVisible = () => {
    if (!visibleRows.length) return;
    const url = URL.createObjectURL(new Blob([affiliateTableCsv(visibleRows, columns)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name.replace(/[^a-z0-9-]+/gi, "-").toLowerCase()}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const changeColumnFilter = (field: string, value: string) => {
    setFilters(current => [...current.filter(filter => filter.field !== field), ...(value ? [{ field, operator: "contains", value }] : [])]);
    setPage(1);
  };
  const changeFilter = (index: number, patch: Partial<Filter>) => {
    setFilters((old) =>
      old.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    );
    setPage(1);
  };
  const columnControl = (c: AffiliateColumn<T>) => (<Group gap={4} justify="center" wrap="nowrap"><UnstyledButton
                    onClick={() => {
                      setSort(c.key);
                      setDescending(sort === c.key ? !descending : false);
                      setPage(1);
                    }}
                    aria-label={`Sort ${name} by ${c.label}`}
                    style={{
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                      width: columnFilters ? undefined : "100%",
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
                  {columnFilters && <Popover opened={openColumn === c.key} onChange={opened => setOpenColumn(opened ? c.key : null)} width={240} position="bottom" shadow="md" withArrow trapFocus returnFocus>
                    <Popover.Target><ActionIcon size={26} variant={filters.some(filter => filter.field === c.key && filter.value.trim()) ? "light" : "subtle"}
                      color={filters.some(filter => filter.field === c.key && filter.value.trim()) ? "blue" : "gray"}
                      aria-label={`Filter ${c.label} for ${name}`} aria-expanded={openColumn === c.key}
                      title={`Filter ${c.label}`} onClick={() => setOpenColumn(current => current === c.key ? null : c.key)}><IconFilter size={15}/></ActionIcon></Popover.Target>
                    <Popover.Dropdown aria-label={`${c.label} filter`}>
                      <Stack gap="xs">
                        <Text size="sm" fw={600} ta="center">{c.label}</Text>
                        <TextInput size="sm" data-autofocus aria-label={`Filter ${c.label} for ${name}`} placeholder={`Filter ${c.label.toLowerCase()}…`}
                          value={filters.find(filter => filter.field === c.key)?.value ?? ""} onChange={event => changeColumnFilter(c.key, event.currentTarget.value)}
                          styles={{ input: { textAlign: "center" } }} rightSectionPointerEvents="all"
                          rightSection={filters.some(filter => filter.field === c.key && filter.value) ? <ActionIcon size={22} variant="subtle" aria-label={`Clear ${c.label} filter for ${name}`} onClick={() => changeColumnFilter(c.key, "")}><IconX size={14}/></ActionIcon> : undefined}/>
                        <Group justify="space-between"><Button size="compact-xs" variant="subtle" disabled={!filters.some(filter => filter.field === c.key && filter.value)} onClick={() => changeColumnFilter(c.key, "")}>Clear</Button><Button size="compact-xs" variant="light" onClick={() => setOpenColumn(null)}>Done</Button></Group>
                      </Stack>
                    </Popover.Dropdown>
                  </Popover>}</Group>);
  const exportControl = exportable && <Tooltip label="Export Visible Data">{mobile || compactCards
    ? <ActionIcon size={36} variant="light" aria-label="Export Visible Data" disabled={!visibleRows.length} onClick={exportVisible}><IconDownload size={19}/></ActionIcon>
    : <Button variant="light" radius="md" h={36} miw={112} px={12} aria-label="Export Visible Data"
      styles={{ inner: { gap: 8 }, section: { marginInlineEnd: 0, flexShrink: 0 }, label: { flexShrink: 0 } }}
      leftSection={<IconDownload size={17}/>} disabled={!visibleRows.length} onClick={exportVisible}>Export</Button>}</Tooltip>;
  const countControl = columnFilters ? <Text size="xs" c="dimmed" ta="center" style={{ minWidth: 0, flex: mobile ? '1 1 0' : undefined }}>{resultCount}</Text> : <Badge variant="light" color="gray">{resultCount}</Badge>;
  const paginationControl = <Pagination size="sm" siblings={mobile ? 0 : 1} total={total} value={current} onChange={setPage} getControlProps={control => ({ "aria-label": `${control} page of ${name}` })}/>;
  const pageSizeControl = <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} aria-label={`Rows per page for ${name}`} value={size} onChange={value => { setSize(value ?? "10"); setPage(1); }} data={["10", "25", "50"].map(value => ({ value, label: value }))} w={110} allowDeselect={false} style={{ flexShrink: 0 }} styles={{ input: { textAlign: "center" } }}/>;
  return (
    <Stack gap="sm" aria-label={`${name} table`}>
      {toolbarTitle ? <Box style={{ display: "grid", gridTemplateColumns: compactCards ? "36px minmax(0, 1fr) 36px" : wideToolbar ? "minmax(0, 1fr) auto minmax(0, 1fr)" : "minmax(0, 1fr)", alignItems: "center", columnGap: compactCards ? 8 : 12, rowGap: 12 }}>
        {compactCards ? <Tooltip label="Sort"><ActionIcon size={36} variant={mobileColumnControls ? "filled" : "light"} aria-label="Sort" aria-expanded={mobileColumnControls} aria-controls={`${name}-column-controls`} onClick={() => setMobileColumnControls(value => !value)}><IconArrowsSort size={19}/></ActionIcon></Tooltip> : wideToolbar && <Box aria-hidden/>}
        <Box style={{ minWidth: 0 }}>{toolbarTitle}</Box>
        <Group gap="xs" justify="flex-end" wrap="nowrap" style={{ justifySelf: "end" }}>{!footerExport && exportControl}{(!compactCards || footerExport) && toolbarActions}</Group>
        {compactCards && !footerExport && toolbarActions && <Group justify="flex-end" style={{ gridColumn: '1 / -1' }}>{toolbarActions}</Group>}
      </Box> : (!columnFilters || toolbarActions || exportable) && <Group justify={columnFilters ? "space-between" : "center"} gap="xs">
        {toolbarActions}
        {!columnFilters && <>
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
        </>}
        {!footerExport && exportControl}
      </Group>}
      {!columnFilters && <Collapse in={filtersOpen}>
        <Stack
          gap="xs"
          p="sm"
          bg="var(--mantine-color-gray-0)"
          style={{ borderRadius: 10 }}
        >
          {filters.map((f, i) => (
            <Group key={i} gap="xs" justify="center">
              <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }}
                aria-label={`Filter ${i + 1} column for ${name}`}
                data={columns.map((c) => ({ value: c.key, label: c.label }))}
                value={f.field}
                onChange={(v) =>
                  changeFilter(i, { field: v ?? columns[0].key })
                }
                style={{ flex: "1 1 150px" }}
                allowDeselect={false}
              />
              <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }}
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
      </Collapse>}
      {compactCards ? <>
        {!toolbarTitle && <Group justify="flex-start"><Tooltip label="Sort"><ActionIcon size={36} variant={mobileColumnControls ? "filled" : "light"} aria-label="Sort" aria-expanded={mobileColumnControls} aria-controls={`${name}-column-controls`} onClick={() => setMobileColumnControls(value => !value)}><IconArrowsSort size={19}/></ActionIcon></Tooltip></Group>}
        <Collapse in={mobileColumnControls}><Group id={`${name}-column-controls`} gap="xs" justify="center" aria-label="Sort and Filter Links">{columns.map(c => <Box key={c.key} p={4} style={{ border: '1px solid var(--mantine-color-gray-3)', borderRadius: 8 }}>{columnControl(c)}</Box>)}</Group></Collapse>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>{visibleRows.map(row => <Card withBorder radius="md" key={rowKey(row)} className={portalStyles.recordCard}><Stack gap="md">
          <Box>{columns[0]?.render ? columns[0].render(row) : columns[0]?.value(row)}</Box>
          <dl className={portalStyles.recordDetails}>{columns.slice(1).map(c => <div key={c.key}><dt>{c.label}</dt><dd>{c.render ? c.render(row) : c.value(row) ?? 'Any'}</dd></div>)}</dl>
          {actions && <Group justify="center" pt="xs" style={{ borderTop: '1px solid var(--mantine-color-gray-2)' }}>{actions(row)}</Group>}
        </Stack></Card>)}</SimpleGrid>
      </> : <>
      <ScrollArea>
        <Table
          highlightOnHover
          verticalSpacing="sm"
          horizontalSpacing="sm"
          miw={columnFilters ? columns.length * 140 + (actions ? 150 : 0) : undefined}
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
                  scope="col"
                  aria-sort={
                    sort === c.key
                      ? descending
                        ? "descending"
                        : "ascending"
                      : "none"
                  }
                >
                  {columnControl(c)}
                </Table.Th>
              ))}
              {actions && <Table.Th>Actions</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {visibleRows.map((row) => (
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
      </>}
      {!selected.length && (
        <Text ta="center" c="dimmed" py="lg">
          {empty}
        </Text>
      )}
      {mobile ? <Stack gap="sm"><Group justify="center">{paginationControl}</Group>{footerExport ? <Box style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 110px minmax(0, 1fr)', gap: 12, alignItems: 'center' }}><Group justify="center">{countControl}</Group><Group justify="center">{pageSizeControl}</Group><Group justify="center">{exportControl}</Group></Box> : <SimpleGrid cols={2} spacing="sm" style={{ alignItems: 'center' }}><Group justify="center">{countControl}</Group><Group justify="center">{pageSizeControl}</Group></SimpleGrid>}</Stack>
        : <Group justify="center" gap="sm">{countControl}{paginationControl}{pageSizeControl}{footerExport && exportControl}</Group>}
    </Stack>
  );
}
