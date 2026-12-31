import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  Group,
  JsonInput,
  Loader,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { IconBolt, IconEye, IconHistory, IconPlus } from "@tabler/icons-react";
import {
  automationApi,
  type Rule,
  type RuleDefinition,
  type RulePreview,
} from "../../api/messageAutomations";
import {
  messageApi,
  messageError,
  type Channel,
} from "../../api/messageCenter";
import RuleConditions, { parseConditionJson } from "./RuleConditions";
import { safeEmailDocument } from "./MessageCard";
import StaffInvitations from './StaffInvitations';
const fresh = (channel: Channel): RuleDefinition => ({
  channel,
  account: "primary",
  templateId: "",
  conditions: { all: [{ field: "partySizeTotal", operator: "gt", value: 8 }] },
  timing: {
    field: "createdAt",
    offsetMinutes: 60,
    late: "send_if_upcoming",
    maxLateMinutes: null,
  },
});
function Preview({ data }: { data: RulePreview }) {
  const p = data.preview;
  const emailHtml = p && 'htmlBody' in p && p.htmlBody
    ? p.htmlBody.replace(/cid:([^"'<>\s]+)/g, (original, id: string) =>
      p.bookingQrAttachment?.contentId === id && /^[A-Za-z0-9+/=]+$/.test(p.bookingQrAttachment.contentBase64)
        ? `data:image/png;base64,${p.bookingQrAttachment.contentBase64}` : original)
    : null;
  return (
    <Stack gap="sm">
      <Group>
        <Badge color={data.conditions.matches ? "teal" : "gray"}>
          {data.conditions.matches ? "Matches" : "Does not match"}
        </Badge>
        <Text size="sm">
          {data.timing.dueAt
            ? new Date(data.timing.dueAt).toLocaleString()
            : "No scheduled time"}
        </Text>
      </Group>
      {data.timing.reason && <Text size="sm">{data.timing.reason}</Text>}
      {data.error && <Alert color="orange">{data.error}</Alert>}
      {p &&
        ("htmlBody" in p ? (
          <>
            <Text fw={600}>{p.subject}</Text>
            {p.htmlBody ? (
              <iframe
                title="Automation email preview"
                sandbox=""
                srcDoc={safeEmailDocument(emailHtml ?? p.htmlBody)}
                style={{ width: "100%", height: 450, border: 0 }}
              />
            ) : (
              <Paper withBorder p="md">
                <Text style={{ whiteSpace: "pre-wrap" }}>{p.textBody}</Text>
              </Paper>
            )}
          </>
        ) : (
          <Paper withBorder p="md" bg="var(--mantine-color-teal-0)">
            <Text style={{ whiteSpace: "pre-wrap" }}>
              {[p.header?.text, p.body, p.footer].filter(Boolean).join("\n\n")}
            </Text>
          </Paper>
        ))}
      <details>
        <summary>Condition results</summary>
        <Code block>{JSON.stringify(data.conditions.trace, null, 2)}</Code>
      </details>
    </Stack>
  );
}
function RuleEditor({
  rule,
  channel,
  onClose,
  canCreate,
  canUpdate,
}: {
  rule: Rule | null;
  channel: Channel;
  onClose: () => void;
  canCreate: boolean;
  canUpdate: boolean;
}) {
  const cache = useQueryClient(),
    [name, setName] = useState(rule?.name ?? ""),
    [definition, setDefinition] = useState(rule?.definition ?? fresh(channel));
  const [enabled, setEnabled] = useState(rule?.enabled ?? false),
    [eligible, setEligible] = useState(
      rule?.eligible_from ?? new Date().toISOString(),
    );
  const [advanced, setAdvanced] = useState(false),
    [json, setJson] = useState(JSON.stringify(definition.conditions, null, 2)),
    [bookingId, setBookingId] = useState<number | string>("");
  const fields = useQuery({
    queryKey: ["mc-rule-fields"],
    queryFn: automationApi.fields,
  });
  const emails = useQuery({
    queryKey: ["mc-email-templates"],
    queryFn: automationApi.templates,
    enabled: definition.channel === "email",
  });
  const whatsapp = useQuery({
    queryKey: ["mc-templates"],
    queryFn: messageApi.templates,
    enabled: definition.channel === "whatsapp",
  });
  const preview = useMutation({
    mutationFn: () =>
      automationApi.preview(definition, Number(bookingId), eligible),
  });
  const save = useMutation({
    mutationFn: () =>
      automationApi.save(
        {
          name,
          enabled,
          definition,
          eligibleFrom: eligible,
          version: rule?.version,
        },
        rule?.id,
      ),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: ["mc-automations"] });
      onClose();
    },
  });
  useEffect(() => {
    preview.reset(); /* A changed draft must never retain a stale preview. */
  }, [definition, bookingId, eligible]); // eslint-disable-line react-hooks/exhaustive-deps
  const templates =
    definition.channel === "email"
      ? (emails.data ?? []).map((t) => ({
          value: String(t.id),
          label: t.name,
          disabled: !t.isActive,
        }))
      : (whatsapp.data?.managed ?? []).map((t) => ({
          value: t.metaTemplateId,
          label: `${t.name} · ${t.language} · ${t.status}`,
          disabled: t.status !== "APPROVED" || !t.bookingSendSupported,
        }));
  return (
    <Modal
      opened
      onClose={onClose}
      title={rule ? "Edit automation" : "New automation"}
      size="xl"
    >
      <Stack>
        {[fields.error, emails.error, whatsapp.error, save.error]
          .filter(Boolean)
          .map((e, i) => (
            <Alert key={i} color="red">
              {messageError(e)}
            </Alert>
          ))}
        <TextInput
          label="Rule name"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          required
        />
        {rule && (
          <Switch
            label="Enabled"
            checked={enabled}
            disabled={!canCreate || !canUpdate}
            onChange={(e) => setEnabled(e.currentTarget.checked)}
          />
        )}
        <Switch
          label="Include cancelled bookings"
          checked={definition.includeCancelled === true}
          onChange={(e) =>
            setDefinition({
              ...definition,
              includeCancelled: e.currentTarget.checked,
            })
          }
        />
        {definition.channel === 'whatsapp' && <Select label="Complete Task Planner follow-up" clearable searchable data={fields.data?.feedbackTasks ?? []}
          value={definition.taskPlannerRuleId ?? null} onChange={v => setDefinition({ ...definition, taskPlannerRuleId: v || undefined, bookingConsent: undefined })} />}
        <Switch label="Send at a local calendar time" checked={!!definition.timing.calendar} onChange={e => setDefinition({ ...definition, timing: { ...definition.timing,
          field: definition.timing.field.replace(/^calendar:/,''),
          calendar: e.currentTarget.checked ? { daysAfter: 1, time: '12:00', timeZone: 'Europe/Warsaw' } : undefined } })} />
        {definition.timing.calendar && <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <NumberInput label="Days after anchor date" min={0} max={90} allowDecimal={false} value={definition.timing.calendar.daysAfter} onChange={v => setDefinition({ ...definition, timing: { ...definition.timing, calendar: { ...definition.timing.calendar!, daysAfter: Number(v) } } })} />
          <TextInput label="Local sending time" type="time" value={definition.timing.calendar.time} onChange={e => setDefinition({ ...definition, timing: { ...definition.timing, calendar: { ...definition.timing.calendar!, time: e.currentTarget.value } } })} />
          <TextInput label="Calendar timezone" value={definition.timing.calendar.timeZone} onChange={e => setDefinition({ ...definition, timing: { ...definition.timing, calendar: { ...definition.timing.calendar!, timeZone: e.currentTarget.value } } })} />
        </SimpleGrid>}
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select
            comboboxProps={{ withinPortal: false }}
            label="Channel"
            data={[
              { value: "email", label: "Email" },
              { value: "whatsapp", label: "WhatsApp" },
            ]}
            value={definition.channel}
            onChange={(v) =>
              setDefinition({
                ...definition,
                channel: v as Channel,
                templateId: "",
                bookingConsent: undefined,
                taskPlannerRuleId: undefined,
                includeBookingQr: undefined,
              })
            }
          />
          {definition.channel === "email" && (
            <Select
              comboboxProps={{ withinPortal: false }}
              label="Mailbox"
              data={[
                { value: "primary", label: "Primary" },
                { value: "backup", label: "Backup" },
              ]}
              value={definition.account}
              onChange={(v) =>
                setDefinition({
                  ...definition,
                  account: v as "primary" | "backup",
                })
              }
            />
          )}
        </SimpleGrid>
        <Select
          comboboxProps={{ withinPortal: false }}
          label="Template"
          disabled={
            definition.channel === "email"
              ? emails.isLoading
              : whatsapp.isLoading
          }
          required
          searchable
          data={templates}
          value={definition.templateId || null}
          onChange={(v) =>
            setDefinition({ ...definition, templateId: v ?? "" })
          }
        />
        {definition.channel === 'email' && (
          <Switch label="Include booking QR code" checked={definition.includeBookingQr === true}
            onChange={e => setDefinition({ ...definition, includeBookingQr: e.currentTarget.checked })} />
        )}
        {definition.channel === "whatsapp" && (
          <>
            <Switch
              label={definition.taskPlannerRuleId ? "Ticket holders consented to WhatsApp feedback requests" : "Ticket holders consented to WhatsApp booking reminders"}
              checked={definition.bookingConsent?.confirmed === true}
              onChange={(e) => setDefinition({
                ...definition,
                bookingConsent: e.currentTarget.checked ? { confirmed: true, source: "" } : undefined,
              })}
            />
            {definition.bookingConsent && (
              <Textarea
                label="Consent source"
                required
                maxLength={1000}
                value={definition.bookingConsent.source}
                onChange={(e) => setDefinition({
                  ...definition,
                  bookingConsent: { confirmed: true, source: e.currentTarget.value },
                })}
              />
            )}
          </>
        )}
        <Group justify="space-between">
          <Text fw={600}>Booking conditions</Text>
          <Switch
            size="xs"
            label="Advanced JSON"
            checked={advanced}
            onChange={(e) => {
              setJson(JSON.stringify(definition.conditions, null, 2));
              setAdvanced(e.currentTarget.checked);
            }}
          />
        </Group>
        {fields.data &&
          (advanced ? (
            <JsonInput
              label="Advanced booking conditions"
              value={json}
              onChange={(v) => {
                setJson(v);
                preview.reset();
                const parsed = parseConditionJson(v);
                if (parsed)
                  setDefinition({ ...definition, conditions: parsed });
              }}
              autosize
              minRows={5}
              formatOnBlur
              validationError="Invalid JSON"
              error={
                !parseConditionJson(json)
                  ? "Use a condition or a nonempty AND/OR group."
                  : undefined
              }
            />
          ) : (
            <RuleConditions
              fields={fields.data.fields}
              operators={fields.data.operators}
              value={definition.conditions}
              onChange={(conditions) =>
                setDefinition({ ...definition, conditions })
              }
            />
          ))}
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select
            comboboxProps={{ withinPortal: false }}
            label="Timing anchor"
            searchable
            data={(fields.data?.fields ?? [])
              .filter((f) => f.kind === "datetime")
              .map((f) => ({ value: f.key, label: f.label }))}
            value={definition.timing.field.replace(/^calendar:/,'')}
            onChange={(v) =>
              setDefinition({
                ...definition,
                timing: {
                  ...definition.timing,
                  field: v ?? "experienceStartAt",
                },
              })
            }
          />
          <NumberInput
            label="Offset in minutes (negative = before)"
            disabled={!!definition.timing.calendar}
            value={definition.timing.offsetMinutes}
            min={-525600}
            max={525600}
            allowDecimal={false}
            onChange={(v) =>
              setDefinition({
                ...definition,
                timing: { ...definition.timing, offsetMinutes: Number(v) },
              })
            }
          />
          <Select
            comboboxProps={{ withinPortal: false }}
            label="If the scheduled time has passed"
            data={[
              { value: "skip", label: "Skip" },
              {
                value: "send_if_upcoming",
                label: "Send while experience is upcoming",
              },
              { value: "send", label: "Send even after the experience" },
            ]}
            value={definition.timing.late}
            onChange={(v) =>
              setDefinition({
                ...definition,
                timing: {
                  ...definition.timing,
                  late: v as RuleDefinition["timing"]["late"],
                },
              })
            }
          />
          <NumberInput
            label="Maximum lateness (minutes, blank = no limit)"
            min={0}
            max={525600}
            value={definition.timing.maxLateMinutes ?? ""}
            onChange={(v) =>
              setDefinition({
                ...definition,
                timing: {
                  ...definition.timing,
                  maxLateMinutes: v === "" ? null : Number(v),
                },
              })
            }
          />
        </SimpleGrid>
        <TextInput
          label="Include bookings created in OmniLodge from (with timezone)"
          value={eligible}
          onChange={(e) => setEligible(e.currentTarget.value)}
        />
        <Text size="xs" c="dimmed">
          One message per booking and rule. New rules are saved disabled.
        </Text>
        <Group align="end">
          <NumberInput
            label="Preview booking ID"
            value={bookingId}
            min={1}
            allowDecimal={false}
            onChange={setBookingId}
          />
          <Button
            variant="light"
            leftSection={<IconEye size={16} />}
            disabled={
              !Number(bookingId) || (advanced && !parseConditionJson(json))
            }
            loading={preview.isPending}
            onClick={() => preview.mutate()}
          >
            Preview
          </Button>
        </Group>
        {preview.error && (
          <Alert color="red">{messageError(preview.error)}</Alert>
        )}
        {preview.data && <Preview data={preview.data} />}
        <Group justify="end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              !name.trim() ||
              !definition.templateId ||
              (!!definition.bookingConsent && !definition.bookingConsent.source.trim()) ||
              (advanced && !parseConditionJson(json)) ||
              (rule ? !canUpdate : !canCreate)
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save{rule ? "" : " disabled"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
function History({
  rule,
  onClose,
  onConversation,
  onBooking,
}: {
  rule: Rule;
  onClose: () => void;
  onConversation: (id: string) => void;
  onBooking: (id: number) => void;
}) {
  const [page, setPage] = useState(0),
    data = useQuery({
      queryKey: ["mc-automation-history", rule.id, page],
      queryFn: () => automationApi.history(rule.id, page * 25),
      refetchInterval: 10000,
    });
  return (
    <Modal opened onClose={onClose} title={`${rule.name} · History`} size="xl">
      <Stack>
        {data.error && <Alert color="red">{messageError(data.error)}</Alert>}
        <ScrollArea>
          <Table miw={620}>
            <Table.Thead>
              <Table.Tr>
                {["Booking", "Experience", "Due", "Status", "Details", ""].map((t) => (
                  <Table.Th key={t}>{t}</Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.data?.rows.map((d) => (
                <Table.Tr key={d.id}>
                  <Table.Td>
                    <Anchor
                      component="button"
                      onClick={() => {
                        onClose();
                        onBooking(Number(d.booking_id));
                      }}
                    >
                      {d.reference || `#${d.booking_id}`}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>
                    {d.experience_start_at
                      ? new Date(d.experience_start_at).toLocaleString(undefined, { timeZone: "Europe/Warsaw" })
                      : d.experience_date ?? ""}
                  </Table.Td>
                  <Table.Td>
                    {d.due_at ? new Date(d.due_at).toLocaleString() : ""}
                  </Table.Td>
                  <Table.Td>
                    <Badge
                      color={
                        ["unknown", "failed", "blocked"].includes(
                          d.delivery_status ?? d.status,
                        )
                          ? "orange"
                          : "teal"
                      }
                    >
                      {d.delivery_status ?? d.status}
                    </Badge>
                    {d.replied_at && <Badge color="blue">Responded</Badge>}
                  </Table.Td>
                  <Table.Td>{d.last_error ?? d.reason}</Table.Td>
                  <Table.Td>
                    {d.conversation_id && (
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          onClose();
                          onConversation(d.conversation_id!);
                        }}
                      >
                        Open chat
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
        {!data.data?.rows.length && (
          <Text c="dimmed" ta="center">
            No matching bookings yet.
          </Text>
        )}
        <Group justify="center">
          <Button
            variant="light"
            disabled={!page}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <Text>{page + 1}</Text>
          <Button
            variant="light"
            disabled={!data.data?.hasMore}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
export default function Automations({
  channel,
  canCreate,
  canUpdate,
  onConversation,
  onBooking,
}: {
  channel: Channel;
  canCreate: boolean;
  canUpdate: boolean;
  onConversation: (id: string) => void;
  onBooking: (id: number) => void;
}) {
  const [page, setPage] = useState(0),
    [editor, setEditor] = useState<Rule | null | undefined>(),
    [history, setHistory] = useState<Rule | null>(null);
  const data = useQuery({
    queryKey: ["mc-automations", page],
    queryFn: () => automationApi.list(page * 25),
    refetchInterval: 15000,
  });
  return (
    <Stack>
      <Group justify="end">
        {canCreate && (
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => setEditor(null)}
          >
            New rule
          </Button>
        )}
      </Group>
      {data.error && <Alert color="red">{messageError(data.error)}</Alert>}
      {data.isLoading && <Loader />}
      {data.data?.rows.map((r) => (
        <Paper key={r.id} withBorder p="md">
          <Group justify="space-between" wrap="wrap">
            <Group>
              <IconBolt size={20} />
              <div>
                <Text fw={600}>{r.name}</Text>
                <Group gap="xs">
                  <Badge color={r.enabled ? "teal" : "gray"}>
                    {r.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                  <Text size="sm" c="dimmed">
                    {r.definition.channel} · {r.matches} matched · {r.sent} sent
                    {r.issues ? ` · ${r.issues} issues` : ""}
                  </Text>
                </Group>
              </div>
            </Group>
            <Group gap="xs">
              <Button
                variant="subtle"
                leftSection={<IconHistory size={16} />}
                onClick={() => setHistory(r)}
              >
                History
              </Button>
              {canUpdate && (
                <Button variant="light" onClick={() => setEditor(r)}>
                  Edit
                </Button>
              )}
            </Group>
          </Group>
          {r.last_error && (
            <Alert mt="sm" color="red">
              {r.last_error}
            </Alert>
          )}
        </Paper>
      ))}
      {!data.isLoading && !data.data?.rows.length && (
        <Text c="dimmed" ta="center">
          No automation rules.
        </Text>
      )}
      <Group justify="center">
        <Button
          variant="light"
          disabled={!page}
          onClick={() => setPage((p) => p - 1)}
        >
          Previous
        </Button>
        <Text>{page + 1}</Text>
        <Button
          variant="light"
          disabled={!data.data?.hasMore}
          onClick={() => setPage((p) => p + 1)}
        >
          Next
        </Button>
      </Group>
      {channel === 'whatsapp' && <StaffInvitations onConversation={onConversation} />}
      {editor !== undefined && (
        <RuleEditor
          rule={editor}
          channel={channel}
          canCreate={canCreate}
          canUpdate={canUpdate}
          onClose={() => setEditor(undefined)}
        />
      )}
      {history && (
        <History
          rule={history}
          onClose={() => setHistory(null)}
          onConversation={onConversation}
          onBooking={onBooking}
        />
      )}
    </Stack>
  );
}
