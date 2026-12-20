import { Group, Select, Text } from '@mantine/core';
import { MRT_TablePagination as TablePagination, type MRT_RowData, type MRT_TableInstance } from 'mantine-react-table';
import { centeredReportSelect } from './bookingReportStyles';
import classes from './BookingReportLayout.module.css';

type Props<TData extends MRT_RowData> = {
  table: MRT_TableInstance<TData>;
  pageSizes: readonly number[];
  rowLabel: string;
  showCount?: boolean;
};

export default function BookingReportPagination<TData extends MRT_RowData>({ table, pageSizes, rowLabel, showCount = true }: Props<TData>) {
  const total = table.getPrePaginationRowModel().rows.length;
  const { pageIndex, pageSize } = table.getState().pagination;
  const first = total ? pageIndex * pageSize + 1 : 0;
  return <Group className={classes.pagination} justify="center" align="center" gap="sm" wrap="wrap">
    {showCount && <Text size="xs" c="dimmed" ta="center">
      {`${first.toLocaleString()}–${Math.min((pageIndex + 1) * pageSize, total).toLocaleString()} of ${total.toLocaleString()} ${rowLabel}`}
    </Text>}
    <TablePagination table={table} position="bottom" />
    <Select aria-label={`${rowLabel} per page`} value={String(pageSize)} data={pageSizes.map(String)}
      allowDeselect={false} w={100} styles={centeredReportSelect}
      onChange={value => { if (value) { table.setPageSize(Number(value)); table.setPageIndex(0); } }} />
  </Group>;
}
