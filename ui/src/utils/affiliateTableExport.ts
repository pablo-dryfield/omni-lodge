/** Serialize only the displayed table columns, never the underlying API record. */
export function affiliateTableCsv<T>(rows: T[], columns: Array<{
  label: string;
  value: (row: T) => string | number | null | undefined;
  exportValue?: (row: T) => string | number | null | undefined;
}>): string {
  const escape = (value: unknown) => `"${String(value ?? '').replace(/^(\s*[=+@-])/, "'$&").replace(/"/g, '""')}"`;
  const values = rows.map(row => columns.map(column => (column.exportValue ?? column.value)(row)));
  return '\ufeff' + [columns.map(column => column.label), ...values].map(row => row.map(escape).join(',')).join('\r\n');
}
