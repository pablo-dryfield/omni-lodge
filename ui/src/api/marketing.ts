import axiosInstance from "../utils/axiosInstance";

export type MarketingSource = "Google Ads" | "Meta Ads";

export type MarketingBooking = {
  id: number;
  platformBookingId: string;
  platform: string;
  productName: string | null;
  guestName: string;
  experienceDate: string | null;
  experienceStartAt: string | null;
  sourceReceivedAt: string | null;
  baseAmount: number;
  currency: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  googleAdsAdId?: string | null;
  status?: string | null;
  productId?: number | null;
  productTypeId?: number | null;
  marketingSource: MarketingSource | null;
};

export type MarketingBreakdownRow = {
  label: string;
  bookingCount: number;
  revenue: number;
  cost: number | null;
  clicks: number | null;
};

export type MarketingDailySeriesPoint = {
  date: string;
  bookingCount: number;
  revenue: number;
  cost: number | null;
  clicks: number | null;
  roas: number | null;
};

export type MarketingTabData = {
  bookingCount: number;
  clickTotal: number | null;
  revenueTotal: number;
  revenueCurrency: string | null;
  sourceBreakdown: MarketingBreakdownRow[];
  mediumBreakdown: MarketingBreakdownRow[];
  campaignBreakdown: MarketingBreakdownRow[];
  dailySeries: MarketingDailySeriesPoint[];
  bookings: MarketingBooking[];
};

export type GoogleCostRow = {
  campaign: string;
  medium: string;
  cost: number;
  clicks: number;
};

type SuccessSalesTotals = {
  originalOrders: number;
  directRevenue: number;
  views: number;
  clicks: number;
  crossSellOrders: number;
  crossSellRevenue: number;
  combinedRevenue: number;
  conversionRate: number | null;
};

export type SuccessSalesRow = SuccessSalesTotals & {
  source: string;
  currency: string;
  adCost: number | null;
  directRoas: number | null;
  combinedRoas: number | null;
  details?: Array<SuccessSalesTotals & { campaign: string | null; keyword: string | null; adId: string | null }>;
};

export type MarketingOverviewResponse = {
  startDate: string;
  endDate: string;
  successSales?: SuccessSalesRow[] | null;
  overall: MarketingTabData & {
    googleAdsCost: number | null;
    googleCostCurrency: string | null;
    costError?: string | null;
  };
  googleAds: MarketingTabData & {
    googleAdsCost: number | null;
    costCurrency: string | null;
    costError: string | null;
    googleCostRows: GoogleCostRow[];
  };
  metaAds: MarketingTabData;
};

export const fetchMarketingOverview = async (startDate: string, endDate: string, filters: { productIds?: string[]; productTypeIds?: string[] } = {}): Promise<MarketingOverviewResponse> => {
  const response = await axiosInstance.get<MarketingOverviewResponse>("/marketing/overview", {
    params: { startDate, endDate, productIds: filters.productIds?.join(",") || undefined, productTypeIds: filters.productTypeIds?.join(",") || undefined },
  });
  return response.data;
};

export type MarketingCatalog = { products: Array<{ id: number; name: string; productTypeId: number }>; productTypes: Array<{ id: number; name: string }> };
export const fetchMarketingCatalog = async (): Promise<MarketingCatalog> => (await axiosInstance.get<MarketingCatalog>("/marketing/catalog")).data;
