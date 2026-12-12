import type {WhatsAppDraft,WhatsAppPreview,TemplateDelivery} from '../../api/whatsappMessages';
import { lazy, Suspense, useEffect, useState, useCallback } from "react";
import type { EmailDraft, RenderedPreview } from "../../api/messageAutomations";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Divider,
  Group,
  Modal,
  MultiSelect,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import {
  IconDeviceFloppy,
  IconTrash,
  IconUsers,
  IconSend,
} from "@tabler/icons-react";
import {
  messageApi,
  messageError,
  type Channel,
  type Criteria,
  type Detail,
  type Audience,
  type Options,
} from "../../api/messageCenter";

const WhatsAppDraftForm=lazy(()=>import('./WhatsAppDraftForm'));
const WhatsAppTemplateDraft=lazy(()=>import('./WhatsAppTemplateDraft'));
const EmailDraftForm = lazy(() => import("./EmailDraftForm"));

export type ComposeState = {
  mode: "new" | "reply" | "reply-all" | "forward";
  conversation?: Detail;
  replyMessageId?: string;
  broadcast?: boolean;
  account?: string;
};
type Props = {
  channel: Channel;
  state: ComposeState;
  options?: Options;
  onClose: () => void;
  onSent: (id: string) => void;
};
export default function Composer({
  channel,
  state,
  options,
  onClose,
  onSent,
}: Props) {
  const cache = useQueryClient();
  const[whatsappDraft,setWhatsAppDraft]=useState<WhatsAppDraft|null>(null),[whatsappPreview,setWhatsAppPreview]=useState<WhatsAppPreview|null>(null),[whatsappBookingId,setWhatsAppBookingId]=useState<number|undefined>(state.conversation?.bookingIds?.[0]),[templateDelivery,setTemplateDelivery]=useState<TemplateDelivery|undefined>(),[whatsappTemplateReady,setWhatsAppTemplateReady]=useState(false);
  const changeWhatsApp=useCallback((value:WhatsAppDraft|null)=>{setWhatsAppDraft(value);setWhatsAppPreview(null);},[]);

  const [emailDraft, setEmailDraft] = useState<EmailDraft | null>(null),
    [emailRendered, setEmailRendered] = useState<RenderedPreview | null>(null);
  const changeEmailDraft = (draft: EmailDraft | null) => {
    setEmailRendered(null);
    if (draft) {
      const subjectTemplate =
        state.mode === "reply" || state.mode === "reply-all"
          ? state.conversation?.subject || draft.subjectTemplate
          : draft.subjectTemplate;
      setEmailDraft({ ...draft, subjectTemplate });
      setSubject(subjectTemplate);
    } else {
      setEmailDraft(null);
      setSubject(state.conversation?.subject ?? "");
    }
  };
  const [account, setAccount] = useState(
    state.conversation?.account ?? state.account ?? "primary",
  );
  const [address, setAddress] = useState(
    state.mode === "forward" ? "" : (state.conversation?.address ?? ""),
  );
  const [subject, setSubject] = useState(state.conversation?.subject ?? "");
  const [text, setText] = useState(""),
    [cc, setCc] = useState(""),
    [bcc, setBcc] = useState("");
  const [criteria, setCriteria] = useState<Criteria>({}),
    [bookings, setBookings] = useState(""),
    [times, setTimes] = useState(""),
    [preview, setPreview] = useState<Audience | null>(null),
    [selected, setSelected] = useState<string[]>([]);
  const [groupId, setGroupId] = useState<string | null>(null),
    [name, setName] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [template, setTemplate] = useState<string | null>(null),
    [consent, setConsent] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const groups = useQuery({
    queryKey: ["mc-groups", channel],
    queryFn: () => messageApi.groups(channel),
    enabled: !!state.broadcast,
  });
  const templates = useQuery({
    queryKey: ["mc-templates"],
    queryFn: messageApi.templates,
    enabled: channel === "whatsapp",
    retry: false,
  });
  const change = (patch: Partial<Criteria>) => {
    setCriteria((c) => ({ ...c, ...patch }));
    setPreview(null);
    setRequestId(crypto.randomUUID());
  };
  useEffect(() => {
    setRequestId(crypto.randomUUID());
  }, [
    text,
    subject,
    address,
    cc,
    bcc,
    template,
    consent,
    account,
    selected,
    emailDraft,whatsappDraft,whatsappBookingId,templateDelivery,
  ]);
  const parsedCriteria = (): Criteria => {
    const ids = bookings.trim() ? bookings.split(/[\s,;]+/).map(Number) : [];
    if (ids.some((n) => !Number.isSafeInteger(n) || n <= 0))
      throw new Error(
        "Booking IDs must be positive numbers separated by commas.",
      );
    const startTimes = times.trim() ? times.split(/[\s,;]+/) : [];
    if (startTimes.some((t) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))
      throw new Error("Use start times such as 20:30, separated by commas.");
    return { ...criteria, bookingIds: ids, startTimes };
  };
  const loadPreview = async () => {
    setBusy(true);
    setError("");
    try {
      const p = await messageApi.preview(channel, parsedCriteria());
      setPreview(p);
      setSelected(p.recipients.map((r) => r.key));
    } catch (e) {
      setError(messageError(e));
    } finally {
      setBusy(false);
    }
  };
  const loadGroup = (id: string | null) => {
    setGroupId(id);
    setPreview(null);
    const g = groups.data?.find((x) => x.id === id);
    if (g) {
      setName(g.name);
      setCriteria(g.criteria);
      setBookings((g.criteria.bookingIds ?? []).join(", "));
      setTimes((g.criteria.startTimes ?? []).join(", "));
    }
  };
  const saveGroup = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await messageApi.saveGroup(
        channel,
        name,
        parsedCriteria(),
        groupId ?? undefined,
      );
      if (response.data?.id) setGroupId(response.data.id);
      await groups.refetch();
    } catch (e) {
      setError(messageError(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const tpl = template?.startsWith("simple:")
        ? templates.data?.simple.find(
            (t) => `simple:${t.name}:${t.language}` === template,
          )
        : undefined;
      const result = await messageApi.submit({
        id: requestId,
        channel,
        account,
        address,
        name: state.broadcast
          ? name || subject || "Broadcast"
          : (emailRendered?.subject || subject || "Direct message").slice(
              0,
              160,
            ),
        kind: state.broadcast ? "broadcast" : "individual",
        criteria: state.broadcast ? parsedCriteria() : {},
        groupId: state.broadcast ? groupId : null,
        audienceHash: preview?.audienceHash,
        selectedKeys: state.broadcast ? selected : undefined,
        payload: {
          mode: state.mode,
          whatsapp:channel==='whatsapp'&&!template?whatsappDraft:undefined,
          whatsappBookingId:state.broadcast?undefined:whatsappBookingId,
          templateDelivery:template?.startsWith('managed:')?templateDelivery:undefined,
          emailDraft: emailDraft
            ? {
                ...emailDraft,
                bookingId: state.broadcast ? undefined : emailDraft.bookingId,
              }
            : undefined,
          emailPreviewHash: emailRendered?.previewHash,
          text,
          subject,
          cc,
          bcc,
          conversationId: state.conversation?.id,
          messageId: state.replyMessageId ??
            state.conversation?.messages
              .filter((m) => m.direction === "inbound")
              .at(-1)?.providerId ??
            state.conversation?.messages.at(-1)?.providerId,
          templateId: template?.startsWith("managed:")
            ? template.slice(8)
            : undefined,
          templateName: tpl?.name,
          templateLanguage: tpl?.language,
          consentConfirmed: consent,
        },
      });
      void cache.invalidateQueries({ queryKey: ["mc-campaigns"] });
      onSent(result.id);
    } catch (e) {
      setError(messageError(e));
    } finally {
      setBusy(false);
    }
  };
  const canSend =
    !busy &&
    (state.broadcast || !!address.trim()) &&
    (!state.broadcast || (!!preview && selected.length > 0)) &&
    (channel==='whatsapp'&&!template?!!whatsappPreview&&!!whatsappDraft&&(!whatsappPreview.sample||!JSON.stringify(whatsappDraft).includes('{{')):!!text.trim() || !!template || !!emailDraft) &&
    (!emailDraft ||
      (!!emailRendered &&
        (state.broadcast ||
          !emailRendered.sample ||
          !/\{\{/.test(
            emailDraft.subjectTemplate + emailDraft.bodyTemplate,
          )))) &&
    (channel !== "email" || !!subject.trim()) && (!template?.startsWith('managed:')||whatsappTemplateReady);
  const title = state.broadcast
    ? "New broadcast"
    : state.mode === "reply-all"
      ? "Reply to all"
      : state.mode === "reply"
        ? "Reply"
        : state.mode === "forward"
          ? "Forward email"
          : "New message";
  const templateOptions = [
    { value: "", label: "Custom message" },
    ...(templates.data?.simple ?? []).filter(t=>!(templates.data?.managed??[]).some(m=>m.name===t.name&&m.language===t.language)).map((t) => ({
      value: `simple:${t.name}:${t.language}`,
      label: `${t.name} · ${t.language}`,
    })),
    ...(templates.data?.managed??[]).filter(t=>t.status==='APPROVED').map(t=>({value:`managed:${t.metaTemplateId}`,label:`${t.name} · ${t.language} · configurable`})),
  ];
  return (
    <Modal
      opened
      onClose={onClose}
      title={title}
      size={emailDraft ? "95%" : state.broadcast ? "xl" : "lg"}
      styles={emailDraft ? { content: { maxWidth: 1500 } } : undefined}
      closeOnClickOutside={false}
    >
      <Stack>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {channel === "email" && (
          <Select
            label="Mailbox"
            data={options?.mailboxes ?? ["primary"]}
            value={account}
            onChange={(v) => setAccount(v ?? "primary")}
            disabled={!!state.conversation}
          />
        )}
        {state.broadcast ? (
          <>
            <Group align="end">
              <Select
                flex={1}
                label="Saved group"
                placeholder="Choose a group"
                clearable
                data={(groups.data ?? []).map((g) => ({
                  value: g.id,
                  label: g.name,
                }))}
                value={groupId}
                onChange={loadGroup}
              />
              <ActionIcon
                aria-label="Delete saved group"
                variant="light"
                color="red"
                disabled={!groupId || busy}
                onClick={() => {
                  if (groupId)
                    void messageApi
                      .deleteGroup(groupId)
                      .then(() => {
                        loadGroup(null);
                        void groups.refetch();
                      })
                      .catch((e) => setError(messageError(e)));
                }}
              >
                <IconTrash size={18} />
              </ActionIcon>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TextInput
                type="date"
                label="Experience date from"
                value={criteria.startDate ?? ""}
                onChange={(e) =>
                  change({ startDate: e.currentTarget.value || undefined })
                }
              />
              <TextInput
                type="date"
                label="Experience date to"
                value={criteria.endDate ?? ""}
                onChange={(e) =>
                  change({ endDate: e.currentTarget.value || undefined })
                }
              />
              <MultiSelect
                label="Product types"
                searchable
                clearable
                data={(options?.productTypes ?? []).map((p) => ({
                  value: String(p.id),
                  label: p.name,
                }))}
                value={(criteria.productTypeIds ?? []).map(String)}
                onChange={(v) => change({ productTypeIds: v.map(Number) })}
              />
              <MultiSelect
                label="Experiences"
                searchable
                clearable
                data={(options?.products ?? [])
                  .filter(
                    (p) =>
                      !criteria.productTypeIds?.length ||
                      criteria.productTypeIds.includes(p.productTypeId),
                  )
                  .map((p) => ({ value: String(p.id), label: p.name }))}
                value={(criteria.productIds ?? []).map(String)}
                onChange={(v) => change({ productIds: v.map(Number) })}
              />
              <TextInput
                label="Start times"
                placeholder="20:30, 21:00"
                value={times}
                onChange={(e) => {
                  setTimes(e.currentTarget.value);
                  setPreview(null);
                }}
              />
              <MultiSelect
                label="Platforms"
                searchable
                clearable
                data={options?.platforms ?? []}
                value={criteria.platforms ?? []}
                onChange={(v) => change({ platforms: v })}
              />
              <MultiSelect
                label="Add-ons"
                searchable
                clearable
                data={(options?.addons ?? []).map((p) => ({
                  value: String(p.id),
                  label: p.name,
                }))}
                value={(criteria.addonIds ?? []).map(String)}
                onChange={(v) => change({ addonIds: v.map(Number) })}
              />
              <Select
                label="Add-on match"
                data={[
                  { value: "any", label: "Any selected add-on" },
                  { value: "all", label: "All selected add-ons" },
                ]}
                value={criteria.addonMatch ?? "any"}
                onChange={(v) =>
                  change({ addonMatch: v === "all" ? "all" : "any" })
                }
              />
              <MultiSelect
                label="Booking status"
                placeholder="Excludes cancelled and no-shows"
                data={[
                  "pending",
                  "confirmed",
                  "amended",
                  "rebooked",
                  "completed",
                  "cancelled",
                  "no_show",
                  "unknown",
                ]}
                value={criteria.statuses ?? []}
                onChange={(v) => change({ statuses: v })}
              />
              <MultiSelect
                label="Payment status"
                data={[
                  "unknown",
                  "unpaid",
                  "deposit",
                  "partial",
                  "paid",
                  "refunded",
                ]}
                value={criteria.paymentStatuses ?? []}
                onChange={(v) => change({ paymentStatuses: v })}
              />
            </SimpleGrid>
            <TextInput
              label="Specific booking IDs"
              placeholder="12323, 12328"
              value={bookings}
              onChange={(e) => {
                setBookings(e.currentTarget.value);
                setPreview(null);
              }}
            />
            <TextInput
              label="Booking search"
              placeholder="Name, email, phone or booking reference"
              value={criteria.search ?? ""}
              onChange={(e) => change({ search: e.currentTarget.value })}
            />
            <Group align="end">
              <TextInput
                flex={1}
                label="Group / broadcast name"
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
              />
              <Button
                variant="light"
                leftSection={<IconDeviceFloppy size={16} />}
                onClick={() => void saveGroup()}
                disabled={!name.trim()}
                loading={busy}
              >
                Save group
              </Button>
              <Button
                leftSection={<IconUsers size={16} />}
                onClick={() => void loadPreview()}
                loading={busy}
              >
                Preview recipients
              </Button>
            </Group>
            {preview && (
              <>
                <Group justify="center">
                  <Badge>{preview.bookingCount} bookings</Badge>
                  <Badge color="teal">
                    {selected.length} selected contacts
                  </Badge>
                  {preview.missingContact > 0 && (
                    <Badge color="orange">
                      {preview.missingContact} bookings without a valid{" "}
                      {channel === "email" ? "email" : "phone"}
                    </Badge>
                  )}
                </Group>
                <ScrollArea h={240}>
                  <Table>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>
                          <Checkbox
                            aria-label="Select all recipients"
                            checked={
                              selected.length === preview.recipients.length &&
                              selected.length > 0
                            }
                            indeterminate={
                              selected.length > 0 &&
                              selected.length < preview.recipients.length
                            }
                            onChange={(e) =>
                              setSelected(
                                e.currentTarget.checked
                                  ? preview.recipients.map((r) => r.key)
                                  : [],
                              )
                            }
                          />
                        </Table.Th>
                        <Table.Th>Contact</Table.Th>
                        <Table.Th>Bookings</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {preview.recipients.map((r) => (
                        <Table.Tr key={r.key}>
                          <Table.Td>
                            <Checkbox
                              aria-label={`Select ${r.address}`}
                              checked={selected.includes(r.key)}
                              onChange={(e) =>
                                setSelected(
                                  e.currentTarget.checked
                                    ? [...selected, r.key]
                                    : selected.filter((k) => k !== r.key),
                                )
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <Text fw={600} size="sm">
                              {r.name}
                            </Text>
                            <Text size="xs">{r.address}</Text>
                          </Table.Td>
                          <Table.Td>
                            {r.bookingIds.join(", ")}
                            <Text size="xs" c="dimmed">
                              {r.productNames.join(", ")}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </>
            )}
            <Divider />
          </>
        ) : (
          <TextInput
            label={channel === "email" ? "To" : "Phone number"}
            placeholder={channel === "email" ? "guest@example.com" : "+48…"}
            value={address}
            onChange={(e) => setAddress(e.currentTarget.value)}
            readOnly={!!state.conversation && state.mode !== "forward"}
          />
        )}
        {channel === "email" ? (
          <>
            <TextInput
              label="Subject"
              value={subject}
              onChange={(e) => {
                const value = e.currentTarget.value;
                setSubject(value);
                if (emailDraft) {
                  setEmailDraft({ ...emailDraft, subjectTemplate: value });
                  setEmailRendered(null);
                }
              }}
              readOnly={state.mode === "reply" || state.mode === "reply-all"}
            />
            {!state.broadcast && (
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <TextInput
                  label="Cc"
                  value={cc}
                  onChange={(e) => setCc(e.currentTarget.value)}
                />
                <TextInput
                  label="Bcc"
                  value={bcc}
                  onChange={(e) => setBcc(e.currentTarget.value)}
                />
              </SimpleGrid>
            )}
          </>
        ) : (
          <>
            {templates.error && (
              <Alert color="orange">{messageError(templates.error)}</Alert>
            )}
            <Select
              label="WhatsApp message"
              searchable
              data={templateOptions}
              value={template ?? ""}
              onChange={(v) => {setTemplate(v||null);setTemplateDelivery(undefined);setWhatsAppTemplateReady(false);}}
            />
            {!template &&
              (!state.conversation?.lastInboundAt ||
                Date.now() - Date.parse(state.conversation.lastInboundAt) >=
                  86400000) && (
                <Alert color="yellow">
                  Choose an approved template to start a conversation outside
                  the 24-hour reply window.
                </Alert>
              )}
            {template?.startsWith("simple:") && (
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {
                  templates.data?.simple.find(
                    (t) => `simple:${t.name}:${t.language}` === template,
                  )?.body
                }
              </Text>
            )}
            {template?.startsWith('managed:')&&<Suspense fallback={<Text>Loading template…</Text>}><WhatsAppTemplateDraft key={template} template={templates.data?.managed.find(t=>t.metaTemplateId===template.slice(8))} bookingId={whatsappBookingId} onBooking={setWhatsAppBookingId} onDelivery={setTemplateDelivery} onReady={setWhatsAppTemplateReady}/></Suspense>}
            {template && (
              <Checkbox
                label="These recipients have agreed to receive WhatsApp messages from us."
                checked={consent}
                onChange={(e) => setConsent(e.currentTarget.checked)}
              />
            )}
          </>
        )}
        {channel === "email" && (
          <Suspense fallback={<Text size="sm">Loading templates?</Text>}>
            <EmailDraftForm
              value={emailDraft}
              onChange={changeEmailDraft}
              onPreview={setEmailRendered}
              bookingIds={state.conversation?.bookingIds}
            />
          </Suspense>
        )}
        {channel==='whatsapp'&&!template&&<Suspense fallback={<Text>Loading message…</Text>}><WhatsAppDraftForm onChange={changeWhatsApp} onPreview={setWhatsAppPreview} onBooking={setWhatsAppBookingId} bookingId={whatsappBookingId} conversation={state.conversation} broadcast={state.broadcast}/></Suspense>}
        {channel==='email' && !template && !emailDraft && (
          <Textarea
            label="Message"
            autosize
            minRows={5}
            maxRows={15}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
          />
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            leftSection={<IconSend size={17} />}
            onClick={() => void submit()}
            disabled={
              !canSend || (channel === "whatsapp" && !!template && !consent)
            }
            loading={busy}
          >
            {state.broadcast
              ? `Send to ${selected.length} contacts`
              : "Send message"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
