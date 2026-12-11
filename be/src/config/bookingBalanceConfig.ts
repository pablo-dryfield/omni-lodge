export const BOOKING_BALANCE_CONFIG = [
  {
    key: "BOOKING_BALANCE_RECEIPT_REFRESH_HOURS",
    label: "Paid balance receipt refresh (hours)",
    valueType: "number" as const,
    defaultValue: 24,
    validation: { integer: true, min: 1, max: 168 },
    description:
      "Background interval for checking previously paid card balances for refunds. Signed Stripe events and staff Refresh checks do not wait for this interval.",
  },
  {
    key: "BOOKING_BALANCE_CARD_ENABLED",
    label: "Xperience balance payments by card",
    valueType: "boolean" as const,
    defaultValue: true,
    description:
      "Allow staff to create Stripe Checkout QR codes for Xperience resale balances. Disabling stops new card links; existing payments, receipt history and verification remain available.",
  },
  {
    key: "BOOKING_BALANCE_CARD_FEE_PERCENT",
    label: "Balance card payment fee (%)",
    valueType: "number" as const,
    defaultValue: 0,
    validation: { min: 0, max: 20 },
    description:
      "Optional percentage added to a new card balance payment. Defaults to zero. Staff and the customer see the full amount before payment; existing links retain their quoted fee.",
  },
  {
    key: "BOOKING_BALANCE_CARD_FEE_FIXED_PLN",
    label: "Balance card payment fixed fee (PLN)",
    valueType: "number" as const,
    defaultValue: 0,
    validation: { min: 0, max: 100 },
    description:
      "Optional fixed amount added to each new PLN card balance payment. Defaults to zero. Cash payments have no fee. Existing links retain their quoted fee.",
  },
  {
    key: "BOOKING_BALANCE_CHECKOUT_MINUTES",
    label: "Balance payment link lifetime (minutes)",
    valueType: "number" as const,
    defaultValue: 35,
    validation: { integer: true, min: 35, max: 1440 },
    description:
      "Lifetime of a new Stripe Checkout session. An active link is reused. Its payment is verified before an expired or cancelled link can be replaced.",
  },
  {
    key: "BOOKING_BALANCE_PUBLIC_ORIGIN",
    label: "Balance payment return URL origin",
    valueType: "string" as const,
    defaultValue: "https://omni-lodge.com",
    validation: {
      maxLength: 255,
      pattern:
        "^https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?/?$|^http://localhost(?::[0-9]{1,5})?/?$",
    },
    description:
      "Public OmniLodge origin used for the customer payment-result page. Production uses HTTPS; localhost is available for isolated development.",
  },
  {
    key: "BOOKING_BALANCE_SYNC_BATCH_SIZE",
    label: "Balance payments per verification batch",
    valueType: "number" as const,
    defaultValue: 20,
    validation: { integer: true, min: 1, max: 100 },
    description:
      "Maximum pending or due payment receipts reconciled per worker tick. Existing payments continue to be reconciled when new card payments are disabled.",
  },
  {
    key: "BOOKING_BALANCE_SYNC_INTERVAL_MINUTES",
    label: "Balance payment verification interval (minutes)",
    valueType: "number" as const,
    defaultValue: 1,
    validation: { integer: true, min: 1, max: 60 },
    description:
      "Minimum interval between background verification runs. Signed Stripe events and the staff Refresh button also verify payment.",
  },
].map((definition) => ({
  ...definition,
  category: "Booking Payments",
  impact: "high" as const,
}));
