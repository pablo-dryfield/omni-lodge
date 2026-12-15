import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import AffiliateTable, { selectAffiliateRows } from "./AffiliateTable";
const columns = [
  {
    key: "name",
    label: "Name",
    value: (r: { name: string; amount: number | null }) => r.name,
  },
  {
    key: "amount",
    label: "Amount",
    value: (r: { name: string; amount: number | null }) => r.amount,
  },
];
beforeAll(() => {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  });
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
it("combines text and multiple numeric filters, sorts numerically, and leaves source rows intact", () => {
  const rows = [
    { name: "Ada", amount: 100 },
    { name: "Bea", amount: 20 },
    { name: "Cam", amount: 3 },
    { name: "Dan", amount: null },
  ];
  expect(
    selectAffiliateRows(
      rows,
      columns,
      "a",
      [
        { field: "amount", operator: "gte", value: "10" },
        { field: "amount", operator: "lte", value: "100" },
      ],
      "amount",
      true,
    ).map((r) => r.name),
  ).toEqual(["Ada", "Bea"]);
  expect(
    selectAffiliateRows(rows, columns, "", [], "amount", true).map(
      (r) => r.amount,
    ),
  ).toEqual([100, 20, 3, null]);
  expect(rows[0].name).toBe("Ada");
});
it("paginates, clamps the page after data changes and resets it when searching", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    name: `Person ${i + 1}`,
    amount: i,
  }));
  const view = (items: typeof rows) => (
    <MantineProvider>
      <AffiliateTable
        name="people"
        rows={items}
        columns={columns}
        rowKey={(r) => r.name}
      />
    </MantineProvider>
  );
  const { rerender } = render(view(rows));
  expect(screen.queryByText("Person 12")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "2", exact: true }));
  expect(screen.getByText("Person 12")).toBeInTheDocument();
  rerender(view(rows.slice(0, 2)));
  expect(screen.getByText("Person 1")).toBeInTheDocument();
  rerender(view(rows));
  fireEvent.change(screen.getByRole("textbox", { name: "Search people" }), {
    target: { value: "Person 12" },
  });
  expect(screen.getByText("Person 12")).toBeInTheDocument();
  expect(screen.queryByText("Person 1")).not.toBeInTheDocument();
});

it("filters from column headers, resets pagination and keeps its page-size control below the table", async () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ name: `Person ${i + 1}`, amount: i }));
  render(<MantineProvider><AffiliateTable name="column-people" rows={rows} columns={columns} rowKey={row => row.name} columnFilters/></MantineProvider>);
  expect(screen.queryByRole('button', { name: /^Filters/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Search column-people' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Filter Name for column-people' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '2', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Filter Name for column-people' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Filter Name for column-people' }), { target: { value: 'Person 1' } });
  expect(screen.getByText('Person 1')).toBeInTheDocument();
  expect(screen.getByText('Person 12')).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter Name for column-people' }), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Filter Name for column-people' })).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Filter Amount for column-people' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Filter Amount for column-people' }), { target: { value: '11' } });
  expect(screen.getByText('Person 12')).toBeInTheDocument();
  expect(screen.queryByText('Person 1')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear Amount filter for column-people' }));
  expect(screen.getByText('Person 1')).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter Amount for column-people' }), { key: 'Escape' });
  const table = await screen.findByRole('table');
  expect(table.compareDocumentPosition(screen.getByRole('textbox', { name: 'Rows per page for column-people' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
