import { Select, Stack, Text } from "@mantine/core";
import type { GroupProduct, GroupPromotion, ProductGroup } from "./productGroupConfig";

type Props = {
  promotions?: GroupPromotion[];
  value: number | null;
  onChange: (id: number | null) => void;
  disabled: boolean;
  products: GroupProduct[];
  group?: ProductGroup;
  guests: number | null;
};

const dateLabel = (iso: string) => new Date(iso).toLocaleString("en-GB", {
  timeZone: "Europe/Warsaw", year: "numeric", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", timeZoneName: "short",
});

// Assignment is independent of today's eligibility. A paused or scheduled code
// can be selected in advance. The storefront rechecks before offering it.
function unavailableReason(promotion: GroupPromotion, now: number): string | null {
  if (!promotion.isActive) return "Inactive";
  if (promotion.currency && promotion.currency !== "PLN") return "Unavailable in PLN";
  if (!(promotion.value > 0) || (promotion.type === "percentage" && promotion.value > 100)) return "Invalid amount";
  if (promotion.validFrom && Date.parse(promotion.validFrom) > now) return "Scheduled";
  if (promotion.validTo && Date.parse(promotion.validTo) < now) return "Expired";
  if (promotion.maxRedemptions != null && promotion.redemptionCount >= promotion.maxRedemptions) return "Limit reached";
  return null;
}

function codeLabel(promotion: GroupPromotion, now: number) {
  const discount = promotion.type === "percentage"
    ? `${promotion.value}% off`
    : `${promotion.value} ${promotion.currency || "PLN"} per ${promotion.applicationBasis === "person" ? "person" : "booking"}`;
  return [promotion.code, discount, unavailableReason(promotion, now)].filter(Boolean).join(" · ");
}

export default function PlacementDiscount({ promotions, value, onChange, disabled, products, group, guests }: Props) {
  const now = Date.now();
  // Single-cart codes must never appear in reusable offers, even if a stale
  // assignment still points at one. Treat that assignment as a missing code.
  const reusable = promotions?.filter(promotion => promotion.isPersonalRecovery !== true) ?? [];
  const selected = reusable.find(promotion => promotion.id === value);
  const missing = promotions && value !== null && !selected;
  const reason = selected && unavailableReason(selected, now);
  const options = [
    { value: "none", label: "No discount code" },
    ...reusable.map(promotion => ({ value: String(promotion.id), label: codeLabel(promotion, now) })),
    ...(missing ? [{ value: String(value), label: "Missing discount code", disabled: true }] : []),
  ];

  const details = selected && [
    selected.discountScope === "tour" ? "Tour price only" : "Tour and add-ons",
    selected.minSubtotal > 0 && `Minimum subtotal ${selected.minSubtotal} PLN`,
    selected.maxRedemptions != null && `Limit of ${selected.maxRedemptions} uses`,
    selected.validFrom && `From ${dateLabel(selected.validFrom)}`,
    selected.validTo && `Until ${dateLabel(selected.validTo)}`,
  ].filter(Boolean).join(" · ");

  const allowed = new Set(selected?.productIds.map(Number));
  const eligible = group?.productIds
    .filter(id => !allowed.size || allowed.has(id))
    .map(id => products.find(product => product.id === id && product.isActive !== false)?.name)
    .filter(Boolean);

  return (
    <Stack gap={6}>
      <Select
        label="Discount code"
        description={promotions
          ? "Choose one code for the default group and all guest ranges. Groups control recommendations only."
          : "Discount settings unavailable. Saved codes stay in place."}
        searchable allowDeselect={false} nothingFoundMessage="No matching discount code"
        value={promotions ? String(value ?? "none") : null}
        placeholder="Unavailable" data={promotions ? options : []}
        disabled={disabled || !promotions}
        onChange={choice => onChange(choice && choice !== "none" ? Number(choice) : null)}
      />
      {missing && (
        <Text size="xs" c="orange" role="status">This saved code is missing. Choose another code or No discount code.</Text>
      )}
      {selected && (
        <>
          <Text size="sm" aria-live="polite">
            <Text span fw={600}>{allowed.size ? "Selected activities only" : "All store activities"}</Text>
            {allowed.size
              ? ". The code covers the activities selected in its settings, even outside this group."
              : ". The code has no product restrictions and covers activities outside this group too."}
          </Text>
          <Text size="xs" c="dimmed">{details}. Availability is checked at checkout.</Text>
          <Text size="sm" fw={500} c={reason || !eligible?.length ? "orange" : undefined} aria-live="polite">
            {reason ? `${reason}. Customers won’t see this code while it’s unavailable.`
              : guests === null ? "Choose a valid guest count to check eligible products."
              : !group ? "No group is assigned for this guest count."
              : !eligible?.length ? "No activities in this group qualify for the discount."
              : `For ${guests} ${guests === 1 ? "guest" : "guests"}, this group offers the discount on ${eligible.join(", ")}.`}
          </Text>
        </>
      )}
    </Stack>
  );
}
