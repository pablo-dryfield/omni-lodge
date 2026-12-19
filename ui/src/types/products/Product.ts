export type StorefrontParticipantMode = "quantity" | "gender_split";
export type StorefrontDateMode = "flexible" | "fixed" | "allowed_dates";
export type StorefrontTimeMode = "fixed" | "select" | "manual";
export type StorefrontBookingSection = "date_time" | "group_size" | "contact_details" | "addons";

export type StorefrontMeetingPoint = {
    name?: string;
    address?: string;
    instructions?: string;
    mapUrl?: string;
    photoUrl?: string;
    photoAlt?: string;
};

export type ProductVideoButton = {
    enabled: boolean;
    label: string;
};

export type ProductVideo = {
    assetId: string;
    visible: boolean;
    gallery: ProductVideoButton;
    booking: ProductVideoButton;
};

export type StorefrontProductContent = {
    /** Additional public content, such as card copy and icon statistics. */
    [key: string]: unknown;
    summary?: string;
    description?: string;
    highlights?: string[];
    importantInformation?: string[];
    meetingPoint?: StorefrontMeetingPoint;
    /** Omit to inherit a product default. Explicit null detaches it. */
    highlightVideo?: ProductVideo | null;
};

export type StorefrontAvailabilityBlockedDate = {
    date: string;
    reason?: string;
    redirectProductId?: number | null;
    redirectProductSlug?: string | null;
    redirectUrl?: string | null;
};

export type StorefrontAvailabilityDateOverride = {
    date: string;
    enabled?: boolean;
    mode?: "available" | "blocked";
    cutoffMinutes?: number;
    reason?: string;
    redirectProductId?: number | null;
    redirectProductSlug?: string | null;
    redirectUrl?: string | null;
};

export type StorefrontAvailabilityConfig = {
    dateMode?: StorefrontDateMode;
    fixedDate?: string;
    allowedDates?: string[];
    cutoffMinutes?: number;
    blockedDates?: StorefrontAvailabilityBlockedDate[];
    dateOverrides?: StorefrontAvailabilityDateOverride[];
};

export type StorefrontProductConfig = {
    /** Additional public JSON fields consumed by storefronts. */
    [key: string]: unknown;
    participantMode?: StorefrontParticipantMode;
    minParticipants?: number;
    maxParticipants?: number;
    sectionOrder?: StorefrontBookingSection[];
    dateRequired?: boolean;
    timeMode?: StorefrontTimeMode;
    defaultStartTime?: string;
    startTimes?: string[];
    fullNameRequired?: boolean;
    emailRequired?: boolean;
    phoneRequired?: boolean;
    content?: StorefrontProductContent;
    availability?: StorefrontAvailabilityConfig;
};

export type ProductImage = {
    url: string;
    alt: string;
    order: number;
};

export type Product = {
    id: number;
    name: string;
    productTypeId: number;
    price: number;
    createdAt: Date;
    updatedAt: Date;
    createdBy: number;
    updatedBy: number;
    status: boolean;
    requiresNightReportCostReconciliation: boolean;
    storefrontConfig: StorefrontProductConfig;
    imageUrl: string | null;
    images: ProductImage[];
};
