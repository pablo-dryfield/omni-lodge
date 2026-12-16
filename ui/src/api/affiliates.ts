import axiosInstance from "../utils/axiosInstance";

export type AffiliateUserSummary = {
  id: number;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  status: boolean;
  userTypeId: number | null;
  userTypeSlug: string | null;
  userTypeName: string | null;
  affiliateCommissionPerPerson: number;
  financeVendorId: number | null;
  hasStaffProfile: boolean;
  partnerAffiliation?: { partnerId: number; name: string; effectiveAt: string; status: string } | null;
};

export type AffiliateAssignmentRule = {
  id: string;
  userId: number;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  notes: string | null;
  label?: string | null;
  destinationUrl?: string | null;
  validFrom?: string | null;
};

export type AffiliateBooking = {
  id: number;
  platformBookingId: string;
  platform: string;
  productName: string | null;
  guestName: string;
  experienceDate: string | null;
  sourceReceivedAt: string | null;
  partySizeTotal: number;
  baseAmount: number;
  currency: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  affiliateUserId: number | null;
  affiliateUserName: string | null;
  affiliateRuleId: string | null;
  affiliateCommissionPerPerson: number | null;
  affiliateCommissionAmount: number;
  affiliateCommissionEligible: boolean;
  affiliateCommissionIneligibleReason: string | null;
  affiliatePayoutLogId: number | null;
  isCommissionPaid: boolean;
  commissionSource?: 'affiliate' | 'partner_agreement' | 'partner_settlement';
  commissionPartnerName?: string | null;
};

export type AffiliateDailySeriesPoint = {
  date: string;
  bookingCount: number;
  peopleCount: number;
  revenue: number;
  commission: number;
};

export type AffiliateBreakdownRow = {
  label: string;
  bookingCount: number;
  revenue: number;
  commission: number;
};

export type AffiliateTagRow = {
  value: string;
  bookingCount: number;
  revenue: number;
  commission: number;
};

export type AffiliateOverviewResponse = {
  commissionRules: string[];
  startDate: string;
  endDate: string;
  selectedAffiliateUserId: number | null;
  currentUser: {
    id: number;
    roleSlug: string | null;
    canManageAssignments: boolean;
  };
  affiliateUsers: AffiliateUserSummary[];
  assignmentUsers?: AffiliateUserSummary[];
  assignments: {
    rules: AffiliateAssignmentRule[];
    revision?: string;
  };
  summary: {
    bookingCount: number;
    revenueTotal: number;
    commissionTotal: number;
    commissionPaidTotal: number;
    commissionOutstandingTotal: number;
    paidBookingCount: number;
    unpaidBookingCount: number;
    payoutCount: number;
    matchedAffiliateCount: number;
    unassignedBookingCount: number;
    affiliateCount: number;
  };
  dailySeries: AffiliateDailySeriesPoint[];
  affiliateBreakdown: Array<{
    userId: number;
    userName: string;
    affiliateCommissionPerPerson: number;
    bookingCount: number;
    revenue: number;
    commission: number;
    paidCommission: number;
    outstandingCommission: number;
  }>;
  payoutLogs: Array<{
    id: number;
    affiliateUserId: number;
    affiliateUserName: string;
    currencyCode: string;
    amount: number;
    paidDate: string;
    rangeStart: string;
    rangeEnd: string;
    bookingCount: number;
    financeTransactionId: number | null;
    note: string | null;
  }>;
  sourceBreakdown: AffiliateBreakdownRow[];
  mediumBreakdown: AffiliateBreakdownRow[];
  campaignBreakdown: AffiliateBreakdownRow[];
  discoveredTags: {
    utmSource: AffiliateTagRow[];
    utmMedium: AffiliateTagRow[];
    utmCampaign: AffiliateTagRow[];
  };
  unassignedTags: {
    utmSource: AffiliateTagRow[];
    utmMedium: AffiliateTagRow[];
    utmCampaign: AffiliateTagRow[];
  };
  utmCatalog: {
    utmSource: string[];
    utmMedium: string[];
    utmCampaign: string[];
  };
  bookings: AffiliateBooking[];
};

export const fetchAffiliateOverview = async (
  startDate: string,
  endDate: string,
  affiliateUserId?: number | null,
  viewAsAffiliate?: number | null,
): Promise<AffiliateOverviewResponse> => {
  const response = await axiosInstance.get<AffiliateOverviewResponse>("/affiliates/overview", {
    params: {
      startDate,
      endDate,
      ...(affiliateUserId ? { affiliateUserId } : {}),
      ...(viewAsAffiliate ? { viewAsAffiliate } : {}),
    },
  });
  return response.data;
};

export const saveAffiliateAssignments = async (rules: AffiliateAssignmentRule[], expectedRevision?: string): Promise<AffiliateOverviewResponse["assignments"]> => {
  const response = await axiosInstance.put<{ rules: AffiliateAssignmentRule[] }>("/affiliates/assignments", {
    rules,
    expectedRevision,
  });
  return response.data;
};

export type AffiliateLinkField = "utmSource" | "utmMedium" | "utmCampaign";
export type AffiliateTagHint = { value: string; seenInBookings: boolean; assignedToSelf: boolean; assignedToOther: boolean };
export type AffiliateLink = AffiliateAssignmentRule & { version: string; ownerName: string; url: string | null; managedLink: boolean };
export type AffiliateLinksResponse = {
  currentUserId: number; canManageAll: boolean;
  destinations: Array<{ label: string; url: string }>;
  users: Array<{ id: number; fullName: string; active: boolean }>;
  links: AffiliateLink[];
  hints: Record<AffiliateLinkField, AffiliateTagHint[]>;
};
export type AffiliateLinkChoices = {
  sites?: AffiliateLinksResponse["destinations"];
  products: Array<{ id: number; label: string; url: string }>;
  pages: Array<{ label: string; url: string }>;
};
export const fetchAffiliateLinkChoices = async () =>
  (await axiosInstance.get<AffiliateLinkChoices>("/affiliates/links/destinations")).data;
export type AffiliateLinkForm = {
  id?: string; version?: string; userId: number; label: string; destinationUrl: string;
  utmSource: string; utmMedium: string; utmCampaign: string;
};
export type AffiliateLinkAvailability = {
  available: boolean; conflictCount: number; conflicts: Array<{ id: string; userId: number }>;
  tags: Record<AffiliateLinkField, AffiliateTagHint>;
};
export const fetchAffiliateLinks = async (viewAsAffiliate?: number | null, scopeUserId?: number) => (await axiosInstance.get<AffiliateLinksResponse>("/affiliates/links", { params: { ...(viewAsAffiliate ? { viewAsAffiliate } : {}), ...(scopeUserId ? { userId: scopeUserId } : {}) } })).data;
export const checkAffiliateLink = async (input: AffiliateLinkForm, signal?: AbortSignal) =>
  (await axiosInstance.post<AffiliateLinkAvailability>("/affiliates/links/check", input, { signal })).data;
export const saveAffiliateLink = async (input: AffiliateLinkForm) =>
  (await axiosInstance.post<AffiliateLinksResponse>("/affiliates/links", input)).data;

export type CreateAffiliatePayoutInput = {
  affiliateUserId: number;
  startDate: string;
  endDate: string;
  accountId: number;
  categoryId: number;
  paidDate: string;
  invoiceFileId?: number | null;
  note?: string | null;
};

export type CreateAffiliatePayoutResponse = AffiliateOverviewResponse["payoutLogs"][number] & {
  receipt: {
    id: number;
    actionId: number | null;
    status: "pending" | "completed" | "cancelled";
    accessPath: string;
  } | null;
};

export const createAffiliatePayout = async (
  payload: CreateAffiliatePayoutInput,
): Promise<CreateAffiliatePayoutResponse> => {
  const response = await axiosInstance.post<CreateAffiliatePayoutResponse>("/affiliates/payouts", payload);
  return response.data;
};

export const undoAffiliatePayout = async (payoutLogId: number): Promise<void> => {
  await axiosInstance.delete(`/affiliates/payouts/${payoutLogId}`);
};
