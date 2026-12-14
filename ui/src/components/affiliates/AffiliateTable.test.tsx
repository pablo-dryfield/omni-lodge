import { fireEvent, render, screen } from "@testing-library/react";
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
