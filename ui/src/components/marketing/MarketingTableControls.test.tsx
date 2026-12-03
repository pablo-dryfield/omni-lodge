import { fireEvent, render, screen, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { filterAndSortMarketingRows, useMarketingRows, type MarketingColumn } from "./MarketingTableControls";
type Row = { name: string; revenue: number | null; status: string };
const columns: MarketingColumn<Row>[] = [
  { key: "name", label: "Name", value: row => row.name },
  { key: "revenue", label: "Revenue", value: row => row.revenue },
  { key: "status", label: "Status", value: row => row.status },
];
const rows: Row[] = [{ name: "Guest 10", revenue: 10, status: "cancelled" }, { name: "Guest 2", revenue: 100, status: "confirmed" }, { name: "Guest 1", revenue: null, status: "confirmed" }];
it("filters the full data set by a chosen column and sorts numbers numerically with unavailable values last", () => {
  expect(filterAndSortMarketingRows(rows, columns, "confirmed", "status", "equals", "revenue", true).map(row => row.name)).toEqual(["Guest 2", "Guest 1"]);
  expect(filterAndSortMarketingRows(rows, columns, "20", "revenue", "gte", "name", false).map(row => row.name)).toEqual(["Guest 2"]);
  expect(filterAndSortMarketingRows(rows, columns, "", "revenue", "empty", "name", false).map(row => row.name)).toEqual(["Guest 1"]);
  expect(filterAndSortMarketingRows(rows, columns, "", "all", "contains", "name", false).map(row => row.name)).toEqual(["Guest 1", "Guest 2", "Guest 10"]);
  expect(rows[0].name).toBe("Guest 10");
});

const Harness = () => {
  const view = useMarketingRows(Array.from({ length: 60 }, (_, index) => ({ name: `Guest ${index + 1}`, revenue: index, status: "confirmed" })), columns, "Bookings", true);
  return <>{view.controls}<ul aria-label="Visible bookings">{view.rows.map(row => <li key={row.name}>{row.name}</li>)}</ul>{view.pagination}</>;
};
it("paginates after filtering and resets to page one when the filter changes", () => {
  Object.defineProperty(global, "ResizeObserver", { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: jest.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) });
  render(<MantineProvider><Harness /></MantineProvider>);
  expect(within(screen.getByRole("list", { name: "Visible bookings" })).getAllByRole("listitem")).toHaveLength(25);
  fireEvent.click(screen.getByRole("button", { name: "2" }));
  expect(screen.getByText("26–50 of 60")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Bookings filter" }), { target: { value: "Guest 60" } });
  expect(within(screen.getByRole("list", { name: "Visible bookings" })).getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("1–1 of 1")).toBeInTheDocument();
});
