import { useState } from "react";
import {
  ActionIcon, Alert, Badge, Button, Code, Divider, Group, NativeSelect, Paper,
  SimpleGrid, Stack, Switch, Text, TextInput, Title,
} from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconCheck, IconPlus, IconTrash, IconX } from "@tabler/icons-react";
import {
  groupError, newGroupKey, placements, withPlacementDefaults, type GroupConfig, type GroupProduct, type GroupPromotion, type ProductGroup,
} from "./productGroupConfig";
import SuccessGroupRules from "./SuccessGroupRules";

export type { GroupConfig, GroupPromotion } from "./productGroupConfig";

type Props = {
  products: GroupProduct[];
  promotions?: GroupPromotion[];
  value: GroupConfig;
  onSave: (value: GroupConfig) => Promise<GroupConfig>;
  readOnly?: boolean;
};

export default function ProductGroupEditor({ products, promotions, value, onSave, readOnly = false }: Props) {
  const [saved, setSaved] = useState(() => withPlacementDefaults(value));
  const [draft, setDraft] = useState(saved);
  const [selectedKey, setSelectedKey] = useState(value.groups[0]?.key);
  const [newName, setNewName] = useState<string | null>(null);
  const [addition, setAddition] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [success, setSuccess] = useState(false);
  const disabled = readOnly || saving;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const current = draft.groups.find(group => group.key === selectedKey) ?? draft.groups[0];
  const assignments = placements.filter(({ fallback, rules }) => current && (
    current.key === draft[fallback] || draft[rules].some(rule => rule.groupKey === current.key)
  ));
  const productMap = new Map(products.map(product => [product.id, product]));
  const available = products
    .filter(product => product.isActive !== false && !current?.productIds.includes(product.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const error = groupError(draft);
  const duplicate = draft.groups.some(group => group.name.trim().toLowerCase() === newName?.trim().toLowerCase());

  const select = (key: string) => {
    setSelectedKey(key);
    setAddition("");
    setDeleting(false);
    setNewName(null);
  };
  const change = (patch: Partial<GroupConfig>) => {
    setDraft({ ...draft, ...patch });
    setDeleting(false);
    setSaveError("");
    setSuccess(false);
  };
  const update = (patch: Partial<ProductGroup>) => {
    change({ groups: draft.groups.map(group => group.key === current.key ? { ...group, ...patch } : group) });
  };
  const move = (from: number, to: number) => {
    const ids = [...current.productIds];
    [ids[from], ids[to]] = [ids[to], ids[from]];
    update({ productIds: ids });
  };
  const create = () => {
    const name = newName?.trim();
    if (!name || duplicate || disabled || draft.groups.length >= 100) return;
    const key = newGroupKey(name, draft.groups);
    change({ groups: [...draft.groups, { key, name, enabled: true, productIds: [] }] });
    select(key);
  };
  const remove = () => {
    const groups = draft.groups.filter(group => group.key !== current.key);
    change({ groups });
    select(groups[0]?.key ?? "");
  };
  const save = async () => {
    if (disabled || !dirty || error || newName !== null || deleting) return;
    setSaving(true);
    setSaveError("");
    try {
      const result = await onSave({
        ...draft,
        // Keep existing assignments intact if promotion access changes during editing.
        ...(!promotions && { successPromotionId: saved.successPromotionId, emailPromotionId: saved.emailPromotionId }),
        groups: draft.groups.map(group => ({ ...group, name: group.name.trim() })),
      });
      const updated = withPlacementDefaults(result);
      setSaved(updated);
      setDraft(updated);
      setSuccess(true);
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "Could not save product groups. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <div>
          <Title order={4}>Product groups</Title>
          <Text c="dimmed" size="sm">A product can appear in several groups. Each group has its own display order.</Text>
        </div>
        {readOnly ? <Badge color="gray">View only</Badge> : (
          <Group gap="xs">
            {dirty && (
              <Button variant="subtle" color="gray" disabled={saving} onClick={() => {
                setDraft(saved);
                select(saved.groups[0]?.key ?? "");
                setSaveError("");
              }}>
                Discard edits
              </Button>
            )}
            <Button leftSection={<IconCheck size={16} />} loading={saving}
              disabled={!dirty || Boolean(error) || newName !== null || deleting} onClick={save}>
              Save changes
            </Button>
          </Group>
        )}
      </Group>
      {success && <Text c="teal" size="sm" role="status">Product groups and booking rules saved.</Text>}
      {(error || saveError) && <Alert color="red">{error || saveError}</Alert>}

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md" style={{ alignItems: "start" }}>
        <Paper withBorder radius="md" p="lg" style={{ minWidth: 0 }}>
          <Stack gap="md">
            <Group justify="space-between" gap="xs">
              <Title order={4}>Your groups</Title>
              {!readOnly && (
                <Button size="xs" variant="light" leftSection={<IconPlus size={14} />}
                  disabled={saving || newName !== null || draft.groups.length >= 100}
                  onClick={() => { setDeleting(false); setNewName(""); }}>
                  New group
                </Button>
              )}
            </Group>
            {newName !== null && (
              <form onSubmit={event => { event.preventDefault(); create(); }}>
                <Stack gap="xs">
                  <TextInput label="New group name" placeholder="Stag Do, Hen Do or After Purchase"
                    maxLength={80} value={newName} disabled={disabled}
                    onChange={event => setNewName(event.currentTarget.value)}
                    error={duplicate ? "Choose a different name." : undefined} />
                  <Group gap="xs">
                    <Button type="submit" size="xs" disabled={disabled || !newName.trim() || duplicate}>Create group</Button>
                    <Button variant="subtle" size="xs" color="gray" onClick={() => setNewName(null)}>Cancel</Button>
                  </Group>
                </Stack>
              </form>
            )}
            {!current && newName === null && <Text size="sm" c="dimmed">No groups yet.</Text>}
            {current && newName === null && (
              <>
                <NativeSelect
                  label="Selected group" value={current.key} disabled={saving}
                  data={draft.groups.map(group => ({
                    value: group.key, label: (group.name.trim() || group.key) + (group.enabled ? "" : " (disabled)"),
                  }))}
                  onChange={event => select(event.currentTarget.value)}
                />
                <Group align="end" gap="md">
                  <TextInput label="Group name" maxLength={80} style={{ flex: "1 1 184px", minWidth: 0 }}
                    value={current.name} disabled={disabled} onChange={event => update({ name: event.currentTarget.value })} />
                  <Switch label="Enabled" mb="xs" checked={current.enabled} disabled={disabled || assignments.length > 0}
                    onChange={event => update({ enabled: event.currentTarget.checked })} />
                </Group>
                <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                  Reuse this key on other pages <Code>{current.key}</Code>
                </Text>
                <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                  WordPress shortcode <Code>{`[ktk_product_group key="${current.key}"]`}</Code>
                </Text>
                <Divider />
                <Group justify="space-between">
                  <Text size="sm" fw={600}>Display order</Text>
                  <Badge variant="light">{current.productIds.length} {current.productIds.length === 1 ? "product" : "products"}</Badge>
                </Group>
                {current.productIds.length === 0 && <Text c="dimmed" size="sm">Choose the first product for this group.</Text>}
                {current.productIds.map((id, index) => {
                  const product = productMap.get(id);
                  const name = product?.name ?? `Product #${id}`;
                  return (
                    <Group key={id} wrap="nowrap" gap="xs">
                      <Text size="xs" c="dimmed" fw={600}>{index + 1}</Text>
                      <Text size="sm" fw={500} style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                        {name}{!product ? " (missing)" : product.isActive === false ? " (inactive)" : ""}
                      </Text>
                      {!readOnly && (
                        <Group wrap="nowrap" gap={2}>
                          <ActionIcon variant="subtle" color="gray" aria-label={`Move ${name} up`}
                            disabled={disabled || index === 0} onClick={() => move(index, index - 1)}>
                            <IconArrowUp size={16} />
                          </ActionIcon>
                          <ActionIcon variant="subtle" color="gray" aria-label={`Move ${name} down`}
                            disabled={disabled || index === current.productIds.length - 1} onClick={() => move(index, index + 1)}>
                            <IconArrowDown size={16} />
                          </ActionIcon>
                          <ActionIcon variant="subtle" color="red" aria-label={`Remove ${name} from group`}
                            disabled={disabled} onClick={() => update({ productIds: current.productIds.filter(value => value !== id) })}>
                            <IconX size={16} />
                          </ActionIcon>
                        </Group>
                      )}
                    </Group>
                  );
                })}
                {!readOnly && (
                  <>
                    <Group align="end" gap="xs">
                      <NativeSelect label="Add product" value={addition}
                        disabled={disabled || !available.length || current.productIds.length >= 100}
                        style={{ flex: "1 1 162px", minWidth: 0 }}
                        data={[{ value: "", label: available.length ? "Choose a product" : "No more active products" },
                          ...available.map(product => ({ value: String(product.id), label: product.name }))]}
                        onChange={event => setAddition(event.currentTarget.value)} />
                      <Button variant="light"
                        disabled={disabled || !available.some(product => product.id === Number(addition)) || current.productIds.length >= 100}
                        onClick={() => {
                          update({ productIds: [...current.productIds, Number(addition)] });
                          setAddition("");
                        }}>
                        Add
                      </Button>
                    </Group>
                    <Divider />
                    {assignments.length > 0 ? (
                      <Text size="xs" c="dimmed">
                        To disable or delete this group, first remove it from {assignments.map(item => item.label).join(" and ")}.
                      </Text>
                    ) : deleting ? (
                      <Stack gap="xs">
                        <Text size="sm">Delete this group? Products will stay in the catalogue.</Text>
                        <Group gap="xs">
                          <Button size="xs" color="red" onClick={remove}>Confirm deletion</Button>
                          <Button size="xs" variant="subtle" color="gray" onClick={() => setDeleting(false)}>Cancel</Button>
                        </Group>
                      </Stack>
                    ) : (
                      <Button size="xs" variant="subtle" color="red" leftSection={<IconTrash size={14} />}
                        style={{ alignSelf: "start" }} onClick={() => setDeleting(true)} disabled={disabled}>
                        Delete group
                      </Button>
                    )}
                  </>
                )}
              </>
            )}
          </Stack>
        </Paper>
        <SuccessGroupRules draft={draft} change={change} disabled={disabled} promotions={promotions} products={products} />
      </SimpleGrid>
    </Stack>
  );
}
