import { useState } from "react";
import { ActionIcon, Badge, Button, Group, NativeSelect, Paper, Stack, Tabs, Text, TextInput, Title } from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import {
  groupForGuests, placementError, placements,
  type GroupConfig, type GroupProduct, type GroupPromotion, type GuestRule, type Placement,
} from "./productGroupConfig";
import PlacementDiscount from "./PlacementDiscount";

type Props = {
  draft: GroupConfig;
  products: GroupProduct[];
  promotions?: GroupPromotion[];
  disabled: boolean;
  change: (patch: Partial<GroupConfig>) => void;
};

function firstFreeRange(rules: GuestRule[]) {
  let minGuests = 1;
  for (const rule of [...rules].sort((a, b) => a.minGuests - b.minGuests)) {
    if (rule.minGuests > minGuests) return { minGuests, maxGuests: rule.minGuests - 1 };
    if (rule.maxGuests === null || rule.maxGuests >= 10000) return null;
    minGuests = rule.maxGuests + 1;
  }
  return { minGuests, maxGuests: null };
}

export default function SuccessGroupRules(props: Props) {
  const [sample, setSample] = useState("2");
  return (
    <Paper withBorder radius="md" p="lg" style={{ minWidth: 0 }}>
      <Title order={4}>Recommendation rules</Title>
      <Text c="dimmed" size="sm" mt={4}>
        Choose groups separately for the page and email. For orders with several activities, we use the largest guest
        count on a single activity.
      </Text>
      <Tabs defaultValue="page" keepMounted={false} mt="sm">
        <Tabs.List grow aria-label="Recommendation placement">
          {placements.map(({ id, label }) => (
            <Tabs.Tab key={id} value={id} px={6}>{label}</Tabs.Tab>
          ))}
        </Tabs.List>
        {placements.map(placement => (
          <Tabs.Panel key={placement.id} value={placement.id} pt="md">
            <PlacementRules {...props} placement={placement} sample={sample} setSample={setSample} />
          </Tabs.Panel>
        ))}
      </Tabs>
    </Paper>
  );
}

type PlacementProps = Props & { placement: Placement; sample: string; setSample: (value: string) => void };

function PlacementRules({ draft, products, promotions, disabled, change, placement, sample, setSample }: PlacementProps) {
  const groups = draft.groups.filter(group => group.enabled).map(group => ({
    value: group.key, label: group.name.trim() || group.key,
  }));
  const isEmail = placement.id === "email";
  const rules = draft[placement.rules];
  const fallback = draft[placement.fallback];
  const invalid = Boolean(placementError(draft, placement));
  const nextRange = firstFreeRange(rules);
  const validSample = Number.isInteger(Number(sample)) && Number(sample) > 0 && Number(sample) <= 10000;
  const selected = groupForGuests(draft, placement, Number(sample));
  const setRules = (next: GuestRule[]) => change({ [placement.rules]: next });

  const patchRule = (index: number, patch: Partial<GuestRule>) => {
    setRules(rules.map((rule, i) => i === index ? { ...rule, ...patch } : rule));
  };
  const addRange = () => {
    const groupKey = fallback ?? groups[0]?.value;
    if (!groupKey || !nextRange) return;
    setRules([...rules, { ...nextRange, groupKey }]);
  };

  return (
    <Stack gap="md">
      {isEmail && (
        <Text size="sm" c="dimmed">
          Offers require a paid website booking and a one-booking email request or active email opt-in.
          Cards in emails already sent stay unchanged.
        </Text>
      )}
      <NativeSelect
        label="Default group"
        description="Used when no guest range matches."
        data={[{ value: "", label: "No recommendations" }, ...groups]}
        value={fallback ?? ""}
        onChange={event => change({ [placement.fallback]: event.currentTarget.value || null })}
        disabled={disabled}
      />
      <Stack gap="xs">
        <Group justify="space-between" gap="xs">
          <Text size="sm" fw={600}>Guest ranges</Text>
          <Button
            size="xs" variant="light" leftSection={<IconPlus size={14} />}
            disabled={disabled || !groups.length || invalid || !nextRange || rules.length >= 100}
            onClick={addRange}
          >
            Add range
          </Button>
        </Group>
        {rules.length === 0 && (
          <Text size="sm" c="dimmed">
            {fallback ? "All guest counts use the default group."
              : isEmail ? "Confirmation emails have no recommendations." : "No groups are assigned to this page."}
          </Text>
        )}
        {rules.map((rule, index) => (
          <Paper key={index} withBorder p="sm" radius="sm">
            <Group gap="xs" align="end">
              <TextInput
                type="number" label="Min" aria-label={`Range ${index + 1} minimum guests`}
                min={1} max={10000} value={rule.minGuests || ""} disabled={disabled}
                style={{ flex: "1 0 64px" }}
                onChange={event => patchRule(index, { minGuests: Number(event.currentTarget.value) })}
              />
              <TextInput
                type="number" label="Max" aria-label={`Range ${index + 1} maximum guests`}
                min={1} max={10000} value={rule.maxGuests ?? ""} placeholder="Any" disabled={disabled}
                style={{ flex: "1 0 64px" }}
                onChange={event => patchRule(index, { maxGuests: event.currentTarget.value === "" ? null : Number(event.currentTarget.value) })}
              />
              <NativeSelect
                label="Group" aria-label={`Range ${index + 1} group`} data={groups} value={rule.groupKey}
                style={{ flex: "3 0 110px", minWidth: 0, maxWidth: "100%" }} disabled={disabled}
                onChange={event => patchRule(index, { groupKey: event.currentTarget.value })}
              />
              <ActionIcon
                variant="subtle" color="red" size="lg" aria-label={`Remove range ${index + 1}`}
                disabled={disabled}
                onClick={() => setRules(rules.filter((_, i) => i !== index))}
              >
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          </Paper>
        ))}
        {rules.length > 0 && (
          <Text size="xs" c="dimmed">
            Both limits are included. Leave Max blank for no upper limit.
            {!nextRange && !invalid && " Adjust a limit to make room for another range."}
          </Text>
        )}
      </Stack>
      <PlacementDiscount
        promotions={promotions} products={products} value={draft[placement.promotion]}
        onChange={id => change({ [placement.promotion]: id })}
        disabled={disabled} group={selected} guests={validSample && !invalid ? Number(sample) : null}
      />
      <Paper bg="var(--mantine-primary-color-light)" p="md" radius="md">
        <Group gap="md" align="end">
          <TextInput
            w={106} type="number" label="Guest count" min={1} max={10000}
            value={sample} onChange={event => setSample(event.currentTarget.value)}
          />
          <Stack gap={4} pb={4} style={{ flex: "1 1 124px", minWidth: 0 }}>
            <Badge variant="transparent" px={0}>{isEmail ? "Email preview" : "Page preview"}</Badge>
            <Text fw={600} size="sm" aria-live="polite" style={{ overflowWrap: "anywhere" }}>
              {invalid ? "Check your changes" : !validSample ? "Enter 1 to 10,000 guests" : selected?.name ?? "No recommendations"}
            </Text>
          </Stack>
        </Group>
      </Paper>
      <Text size="xs" c="dimmed">
        Customers see eligible products outside their current order. An empty group shows no recommendations.
        {isEmail && " The usual confirmation still goes out even without recommendations."}
      </Text>
    </Stack>
  );
}
