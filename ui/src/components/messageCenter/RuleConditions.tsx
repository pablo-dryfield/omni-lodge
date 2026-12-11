import {
  ActionIcon,
  Button,
  Group,
  JsonInput,
  NumberInput,
  Paper,
  Select,
  Stack,
  Switch,
  TextInput,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import type { Condition, Field } from "../../api/messageAutomations";
const labels: Record<string, string> = {
  eq: "Equals",
  neq: "Does not equal",
  gt: "Greater than / after",
  gte: "At least / on or after",
  lt: "Less than / before",
  lte: "At most / on or before",
  contains: "Contains",
  not_contains: "Does not contain",
  starts_with: "Starts with",
  ends_with: "Ends with",
  in: "Is one of",
  not_in: "Is not one of",
  between: "Between",
  is_empty: "Is empty",
  is_not_empty: "Is present",
  within_next: "Within next (minutes)",
  within_last: "Within last (minutes)",
  weekday_in: "Weekdays (0 Sunday–6 Saturday)",
};
export const newCondition = (): Condition => ({
  field: "partySizeTotal",
  operator: "gt",
  value: 8,
});
export function parseConditionJson(text: string): Condition | null {
  let count = 0;
  const valid = (v: unknown, depth = 0): boolean => {
    if (
      ++count > 100 ||
      depth > 5 ||
      !v ||
      typeof v !== "object" ||
      Array.isArray(v)
    )
      return false;
    const node = v as Record<string, unknown>;
    if ("all" in node || "any" in node) {
      const children = "all" in node ? node.all : node.any;
      return (
        Object.keys(node).length === 1 &&
        Array.isArray(children) &&
        children.length > 0 &&
        children.every((c) => valid(c, depth + 1))
      );
    }
    return typeof node.field === "string" && typeof node.operator === "string";
  };
  try {
    const value = JSON.parse(text);
    return valid(value) ? (value as Condition) : null;
  } catch {
    return null;
  }
}
function JsonValue({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const [text, setText] = useState(JSON.stringify(value ?? []));
  return (
    <JsonInput
      label="Values"
      value={text}
      onChange={(v) => {
        setText(v);
        try {
          onChange(JSON.parse(v));
        } catch {
          /* Preserve incomplete input while typing. */
        }
      }}
      autosize
      minRows={2}
      formatOnBlur
      validationError="Enter a JSON list"
    />
  );
}
export default function RuleConditions({
  value,
  onChange,
  fields,
  operators,
  depth = 0,
}: {
  value: Condition;
  onChange: (v: Condition) => void;
  fields: Field[];
  operators: Record<Field["kind"], string[]>;
  depth?: number;
}) {
  if ("all" in value || "any" in value) {
    const all = "all" in value,
      children = all ? value.all : value.any;
    const update = (items: Condition[]) =>
      onChange(all ? { all: items } : { any: items });
    return (
      <Paper
        p="sm"
        withBorder
        bg={depth % 2 ? "var(--mantine-color-gray-0)" : undefined}
      >
        <Stack gap="xs">
          <Select
            comboboxProps={{ withinPortal: false }}
            aria-label="Condition group"
            w={180}
            data={[
              { value: "all", label: "Match ALL (AND)" },
              { value: "any", label: "Match ANY (OR)" },
            ]}
            value={all ? "all" : "any"}
            onChange={(v) =>
              onChange(v === "any" ? { any: children } : { all: children })
            }
          />
          {children.map((c, index) => (
            <Group key={index} wrap="nowrap" align="start">
              <div style={{ flex: 1, minWidth: 0 }}>
                <RuleConditions
                  value={c}
                  fields={fields}
                  operators={operators}
                  depth={depth + 1}
                  onChange={(next) =>
                    update(
                      children.map((item, i) => (i === index ? next : item)),
                    )
                  }
                />
              </div>
              <ActionIcon
                aria-label="Remove condition"
                color="red"
                variant="subtle"
                disabled={children.length === 1}
                onClick={() => update(children.filter((_, i) => i !== index))}
              >
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          ))}
          <Group gap="xs">
            <Button
              size="xs"
              variant="light"
              leftSection={<IconPlus size={14} />}
              onClick={() => update([...children, newCondition()])}
            >
              Condition
            </Button>
            {depth < 4 && (
              <Button
                size="xs"
                variant="subtle"
                onClick={() => update([...children, { any: [newCondition()] }])}
              >
                AND/OR group
              </Button>
            )}
          </Group>
        </Stack>
      </Paper>
    );
  }
  const field = fields.find((f) => f.key === value.field),
    kind = field?.kind ?? "text",
    noValue = value.operator.startsWith("is_");
  const numeric =
    kind === "number" ||
    ["within_next", "within_last"].includes(value.operator);
  const list = [
    "between",
    "in",
    "not_in",
    "weekday_in",
    "has_any",
    "has_all",
    "has_none",
  ].includes(value.operator);
  const inputValue = (v: unknown) =>
    onChange({ ...value, value: v, valueField: undefined });
  return (
    <Stack gap="xs">
      <Group grow align="end">
        <Select
          comboboxProps={{ withinPortal: false }}
          label="Booking field"
          searchable
          data={fields.map((f) => ({ value: f.key, label: f.label }))}
          value={value.field}
          onChange={(v) => {
            const f = fields.find((f) => f.key === v);
            if (f)
              onChange({
                field: f.key,
                operator: f.kind === "list" ? "has_any" : "eq",
                value:
                  f.kind === "number"
                    ? 0
                    : f.kind === "boolean"
                      ? true
                      : f.kind === "list"
                        ? []
                        : "",
              });
          }}
        />
        <Select
          comboboxProps={{ withinPortal: false }}
          label="Condition"
          data={(operators[kind] ?? []).map((op) => ({
            value: op,
            label:
              (kind === "number"
                ? (
                    {
                      gt: "Greater than",
                      gte: "At least",
                      lt: "Less than",
                      lte: "At most",
                    } as Record<string, string>
                  )[op]
                : ["date", "datetime"].includes(kind)
                  ? (
                      {
                        gt: "After",
                        gte: "On or after",
                        lt: "Before",
                        lte: "On or before",
                      } as Record<string, string>
                    )[op]
                  : undefined) ??
              labels[op] ??
              op,
          }))}
          value={value.operator}
          onChange={(v) =>
            onChange({
              ...value,
              operator: v ?? "eq",
              valueField: undefined,
              value: ["between", "in", "not_in", "weekday_in"].includes(v ?? "")
                ? []
                : value.value,
            })
          }
        />
      </Group>
      {!noValue && (
        <>
          {["eq", "neq", "gt", "gte", "lt", "lte"].includes(value.operator) && (
            <Switch
              size="xs"
              label="Compare with another booking field"
              checked={!!value.valueField}
              onChange={(e) =>
                onChange(
                  e.currentTarget.checked
                    ? {
                        field: value.field,
                        operator: value.operator,
                        valueField: fields.find((f) => f.kind === kind)?.key,
                      }
                    : {
                        field: value.field,
                        operator: value.operator,
                        value: "",
                      },
                )
              }
            />
          )}
          {value.valueField ? (
            <Select
              comboboxProps={{ withinPortal: false }}
              label="Compared field"
              searchable
              data={fields
                .filter((f) => f.kind === kind)
                .map((f) => ({ value: f.key, label: f.label }))}
              value={value.valueField}
              onChange={(v) => v && onChange({ ...value, valueField: v })}
            />
          ) : list ? (
            <JsonValue
              key={`${value.field}-${value.operator}`}
              value={value.value}
              onChange={inputValue}
            />
          ) : numeric ? (
            <NumberInput
              label="Value"
              value={typeof value.value === "number" ? value.value : ""}
              onChange={(v) => inputValue(v)}
            />
          ) : kind === "boolean" ? (
            <Select
              comboboxProps={{ withinPortal: false }}
              label="Value"
              data={[
                { value: "true", label: "Yes" },
                { value: "false", label: "No" },
              ]}
              value={String(value.value)}
              onChange={(v) => inputValue(v === "true")}
            />
          ) : (
            <TextInput
              label={
                kind === "datetime" ? "Date/time (with timezone)" : "Value"
              }
              placeholder={
                kind === "datetime" ? "2026-12-11T21:00:00+01:00" : undefined
              }
              type={kind === "date" ? "date" : "text"}
              value={String(value.value ?? "")}
              onChange={(e) => inputValue(e.currentTarget.value)}
            />
          )}
        </>
      )}
    </Stack>
  );
}
