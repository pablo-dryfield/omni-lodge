import { affiliateTableCsv } from './affiliateTableExport';

it('exports the visible column projection without exposing underlying private fields', () => {
  const rows = [{ label: 'Instagram bio', hostname: 'example.com', privateEmail: 'hidden@example.com', ownerId: 55, url: 'https://example.com/?secret=hidden' }];
  const csv = affiliateTableCsv(rows, [{ label: 'Link', value: row => row.label, exportValue: row => `${row.label}\n${row.hostname}` }]);
  expect(csv).toBe('\ufeff"Link"\r\n"Instagram bio\nexample.com"');
  expect(csv).not.toContain('privateEmail');
  expect(csv).not.toContain('hidden@example.com');
  expect(csv).not.toContain('55');
  expect(csv).not.toContain('secret');
});

it('preserves CSV punctuation and neutralizes spreadsheet formulas in customer-controlled labels', () => {
  const rows = [{ value: '=HYPERLINK("https://example.com","Click")' }, { value: 'Social, "Summer"' }, { value: ' \t+123' }];
  const csv = affiliateTableCsv(rows, [{ label: 'Campaign', value: row => row.value }]);
  expect(csv).toContain('"\'=HYPERLINK(""https://example.com"",""Click"")"');
  expect(csv).toContain('"Social, ""Summer"""');
  expect(csv).toContain('"\' \t+123"');
});
