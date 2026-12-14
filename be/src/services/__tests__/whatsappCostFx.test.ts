jest.mock("axios", () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock("../messageCenter/store.js", () => ({ rows: jest.fn() }));
jest.mock("../configService.js", () => ({ getConfigValue: jest.fn() }));
import axios from "axios";
import { rows } from "../messageCenter/store.js";
import { whatsappCostFx } from "../messageCenter/whatsappCostFx.js";
const get = axios.get as jest.Mock,
  query = rows as jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  query.mockResolvedValue([]);
});
it("uses Friday’s published quote on a Sunday and persists its provenance outside the finance ledger", async () => {
  get.mockResolvedValue({
    data: {
      code: "EUR",
      rates: [
        { mid: 4.4788, effectiveDate: "2026-12-11", no: "241/A/NBP/2026" },
      ],
    },
  });
  const quotes = await whatsappCostFx(["2026-12-13"]);
  expect(quotes.get("2026-12-13")).toEqual({
    rate: 4.4788,
    effectiveAt: "2026-12-11",
    source: "NBP Table A",
    table: "241/A/NBP/2026",
  });
  expect(
    query.mock.calls.every(([sql]) => !sql.includes("currency_exchange_rates")),
  ).toBe(true);
  expect(query.mock.calls[1][1].payload).toContain("241/A/NBP/2026");
});
it("keeps unavailable FX missing and never takes a future or stale quote", async () => {
  get.mockRejectedValue(new Error("offline"));
  expect((await whatsappCostFx(["2026-12-13"])).size).toBe(0);
  get.mockResolvedValue({
    data: {
      code: "EUR",
      rates: [{ mid: 4.5, effectiveDate: "2026-12-14", no: "future" }],
    },
  });
  expect((await whatsappCostFx(["2026-12-13"])).size).toBe(0);
  get.mockResolvedValue({
    data: {
      code: "EUR",
      rates: [{ mid: 4.5, effectiveDate: "2026-12-01", no: "old" }],
    },
  });
  expect((await whatsappCostFx(["2026-12-13"])).size).toBe(0);
});
it("reuses a verified snapshot and splits long periods within NBP’s 93-day limit", async () => {
  query.mockResolvedValue([
    {
      payload: {
        rates: [{ mid: 4.4, effectiveDate: "2026-12-11", no: "saved" }],
      },
      fetched_at: new Date().toISOString(),
    },
  ]);
  expect((await whatsappCostFx(["2026-12-13"])).get("2026-12-13")?.table).toBe(
    "saved",
  );
  expect(get).not.toHaveBeenCalled();
  query.mockResolvedValue([]);
  get.mockResolvedValue({ data: { code: "EUR", rates: [] } });
  await whatsappCostFx(["2026-01-01", "2026-12-13"]);
  expect(get.mock.calls.length).toBe(5);
  for (const [url] of get.mock.calls) {
    const match = /EUR\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})/.exec(url)!;
    expect(
      (Date.parse(match[2]) - Date.parse(match[1])) / 86400000 + 1,
    ).toBeLessThanOrEqual(93);
  }
});
