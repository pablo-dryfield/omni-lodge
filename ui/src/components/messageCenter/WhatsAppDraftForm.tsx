import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import {
  fetchWhatsAppTemplateVariables,
  searchWhatsAppTemplateBookings,
} from "../../api/whatsappTemplates";
import {
  whatsappApi,
  type WhatsAppDraft,
  type WhatsAppPreview,
} from "../../api/whatsappMessages";
import { messageError, type Detail } from "../../api/messageCenter";
import WhatsAppMediaFields from "./WhatsAppMediaFields";
import WhatsAppMessagePreview from "./WhatsAppMessagePreview";
const interactive = (type: string): Record<string, unknown> => ({
  type,
  body: { text: "Choose an option" },
  action:
    type === "button"
      ? {
          buttons: [
            { type: "reply", reply: { id: "yes", title: "Yes" } },
            { type: "reply", reply: { id: "no", title: "No" } },
          ],
        }
      : type === "list"
        ? {
            button: "View options",
            sections: [
              {
                title: "Options",
                rows: [
                  { id: "option_1", title: "First option", description: "" },
                ],
              },
            ],
          }
        : type === "cta_url"
          ? {
              name: "cta_url",
              parameters: {
                display_text: "Open link",
                url: "https://example.com",
              },
            }
          : type === "location_request_message"
            ? { name: "send_location" }
            : type === "product"
              ? { catalog_id: "", product_retailer_id: "" }
              : type === "product_list"
                ? {
                    catalog_id: "",
                    sections: [
                      {
                        title: "Experiences",
                        product_items: [{ product_retailer_id: "" }],
                      },
                    ],
                  }
                : type === "catalog_message"
                  ? { name: "catalog_message", parameters: {} }
                  : type === "flow"
                    ? {
                        name: "flow",
                        parameters: {
                          flow_message_version: "3",
                          flow_id: "",
                          flow_cta: "Continue",
                          flow_action: "navigate",
                          flow_action_payload: { screen: "START" },
                        },
                      }
                    : type === "voice_call"
                      ? { name: "voice_call" }
                      : {
                          name: "address_message",
                          parameters: { country: "IN" },
                        },
  ...(type === "product_list"
    ? { header: { type: "text", text: "Our experiences" } }
    : {}),
});
const formats = [
  ["text", "Text"],
  ["image", "Image / Booking QR"],
  ["video", "Video"],
  ["audio", "Audio"],
  ["document", "Document"],
  ["sticker", "Sticker"],
  ["location", "Location"],
  ["contacts", "Contacts"],
  ["reaction", "Reaction"],
  ["button", "Reply buttons"],
  ["list", "List"],
  ["cta_url", "Link button"],
  ["location_request_message", "Request location"],
  ["product", "Single product"],
  ["product_list", "Multiple products"],
  ["catalog_message", "Catalog"],
  ["flow", "Flow"],
  ["address_message", "Request address"],
  ["voice_call", "Call button"],
].map(([value, label]) => ({ value, label }));
export default function WhatsAppDraftForm({
  onChange,
  onPreview,
  onBooking,
  bookingId,
  conversation,
  broadcast,
}: {
  onChange: (value: WhatsAppDraft | null) => void;
  onPreview: (value: WhatsAppPreview | null) => void;
  onBooking: (id: number | undefined) => void;
  bookingId?: number;
  conversation?: Detail;
  broadcast?: boolean;
}) {
  const [actionJson, setActionJson] = useState<string | null>(null);
  const [format, setFormat] = useState("text"),
    [draft, setDraft] = useState<WhatsAppDraft>({
      type: "text",
      content: { body: "", preview_url: false },
    }),
    [search, setSearch] = useState(""),
    [json, setJson] = useState<string | null>(null),
    [jsonError, setJsonError] = useState("");
  const [q] = useDebouncedValue(search, 350),
    [debounced] = useDebouncedValue(draft, 400);
  const variables = useQuery({
    queryKey: ["whatsapp-template-variables"],
    queryFn: fetchWhatsAppTemplateVariables,
  });
  const bookings = useQuery({
    queryKey: ["wa-message-bookings", q],
    queryFn: () => searchWhatsAppTemplateBookings(q),
    enabled: !!q.trim(),
  });
  const synced =
    JSON.stringify(draft) === JSON.stringify(debounced) && !jsonError;
  const c = draft.content as Record<string, unknown>;
  const ready =
    draft.type === "text"
      ? !!String(c.body ?? "").trim()
      : draft.type === "reaction"
        ? !!c.message_id
        : draft.type === "location"
          ? c.latitude !== undefined && c.longitude !== undefined
          : ["image", "video", "audio", "document", "sticker"].includes(
                draft.type,
              )
            ? !!(c.assetId || c.link || c.id || c.bookingQr)
            : true;
  const preview = useQuery({
    queryKey: ["wa-message-preview", debounced, bookingId],
    queryFn: () => whatsappApi.preview(debounced, bookingId),
    enabled: synced && ready,
    retry: false,
    gcTime: 30000,
  });
  useEffect(() => {
    onChange(jsonError ? null : draft);
    onPreview(null);
  }, [draft, jsonError, onChange, onPreview]);
  useEffect(() => {
    onPreview(synced && ready && preview.data ? preview.data : null);
  }, [preview.data, synced, ready, onPreview]);
  const change = (patch: Record<string, unknown>) => {
    setJson(null);
    setDraft((v) => ({ ...v, content: { ...v.content, ...patch } }));
    setJsonError("");
  };
  const choose = (value: string) => {
    setActionJson(null);
    setFormat(value);
    setJsonError("");
    setJson(null);
    setDraft(
      value === "contacts"
        ? {
            type: "contacts",
            content: [
              {
                name: { formatted_name: "", first_name: "" },
                phones: [{ phone: "" }],
              },
            ],
          }
        : value === "reaction"
          ? {
              type: "reaction",
              content: {
                message_id: conversation?.messages.at(-1)?.providerId ?? "",
                emoji: "👍",
              },
            }
          : value === "text"
            ? { type: "text", content: { body: "", preview_url: false } }
            : ["image", "video", "audio", "document", "sticker"].includes(value)
              ? { type: value as WhatsAppDraft["type"], content: {} }
              : value === "location"
                ? { type: "location", content: {} }
                : { type: "interactive", content: interactive(value) },
    );
  };
  const advanced = (value: string) => {
    setJson(value);
    try {
      const content = JSON.parse(value);
      if (
        draft.type === "contacts"
          ? !Array.isArray(content) ||
            content.some(
              (x) =>
                !x ||
                typeof x !== "object" ||
                !x.name ||
                typeof x.name !== "object",
            )
          : !content || typeof content !== "object" || Array.isArray(content)
      )
        throw new Error("shape");
      setDraft((v) => ({ ...v, content }));
      setActionJson(null);
      setJsonError("");
    } catch {
      setJsonError("Complete the JSON before sending.");
      onPreview(null);
    }
  };
  const putVariable = (key: string | null) => {
    if (!key) return;
    const token = `{{${key}}}`;
    if (draft.type === "text")
      change({ body: `${String(c.body ?? "")}${c.body ? " " : ""}${token}` });
    else if (["image", "video", "document"].includes(draft.type))
      change({
        caption: `${String(c.caption ?? "")}${c.caption ? " " : ""}${token}`,
      });
    else if (draft.type === "interactive")
      change({
        body: {
          text: `${String((c.body as Record<string, unknown>)?.text ?? "")} ${token}`,
        },
      });
  };
  return (
    <Stack gap="sm">
      <Select
        label="Message format"
        searchable
        value={format}
        onChange={(v) => v && choose(v)}
        data={formats}
        comboboxProps={{ withinPortal: false }}
      />
      <Select
        label={broadcast ? "Preview booking" : "Booking for variables / QR"}
        searchable
        clearable
        placeholder="Search name or reference"
        searchValue={search}
        onSearchChange={setSearch}
        value={bookingId ? String(bookingId) : null}
        data={[
          ...(bookings.data ?? []).map((b) => ({
            value: String(b.id),
            label: `${b.guestName} · ${b.reference} · ${b.productName}`,
          })),
          ...(bookingId &&
          !(bookings.data ?? []).some((b) => b.id === bookingId)
            ? [{ value: String(bookingId), label: `Booking #${bookingId}` }]
            : []),
        ]}
        onChange={(v) => onBooking(v ? Number(v) : undefined)}
        filter={({ options }) => options}
        comboboxProps={{ withinPortal: false }}
      />
      {draft.type === "text" ? (
        <>
          <Textarea
            label="Message"
            autosize
            minRows={4}
            value={String(c.body ?? "")}
            onChange={(e) => change({ body: e.currentTarget.value })}
          />
          <Checkbox
            label="Show link preview"
            checked={c.preview_url === true}
            onChange={(e) => change({ preview_url: e.currentTarget.checked })}
          />
        </>
      ) : ["image", "video", "audio", "document", "sticker"].includes(
          draft.type,
        ) ? (
        <>
          <WhatsAppMediaFields
            key={draft.type}
            kind={draft.type}
            value={c}
            onChange={(value) =>
              setDraft((v) => ({
                ...v,
                content: {
                  ...value,
                  ...(c.caption ? { caption: c.caption } : {}),
                  ...(c.filename ? { filename: c.filename } : {}),
                },
              }))
            }
          />
          {["image", "video", "document"].includes(draft.type) && (
            <Textarea
              label="Caption"
              autosize
              minRows={2}
              maxLength={1024}
              value={String(c.caption ?? "")}
              onChange={(e) => change({ caption: e.currentTarget.value })}
            />
          )}
          {draft.type === "document" && (
            <TextInput
              label="Filename"
              value={String(c.filename ?? "")}
              onChange={(e) => change({ filename: e.currentTarget.value })}
            />
          )}
        </>
      ) : draft.type === "location" ? (
        <>
          <SimpleGrid cols={2}>
            <NumberInput
              label="Latitude"
              min={-90}
              max={90}
              value={(c.latitude as number) ?? ""}
              onChange={(v) => change({ latitude: v })}
            />
            <NumberInput
              label="Longitude"
              min={-180}
              max={180}
              value={(c.longitude as number) ?? ""}
              onChange={(v) => change({ longitude: v })}
            />
          </SimpleGrid>
          <TextInput
            label="Place name"
            value={String(c.name ?? "")}
            onChange={(e) => change({ name: e.currentTarget.value })}
          />
          <TextInput
            label="Address"
            value={String(c.address ?? "")}
            onChange={(e) => change({ address: e.currentTarget.value })}
          />
        </>
      ) : draft.type === "reaction" ? (
        <>
          <Select
            label="Message to react to"
            value={String(c.message_id ?? "")}
            data={(conversation?.messages ?? []).map((m) => ({
              value: m.providerId,
              label: `${m.direction === "inbound" ? "Customer" : "Team"}: ${m.text.slice(0, 100)}`,
            }))}
            onChange={(v) => change({ message_id: v ?? "" })}
            comboboxProps={{ withinPortal: false }}
          />
          <TextInput
            label="Emoji (empty removes the reaction)"
            value={String(c.emoji ?? "")}
            onChange={(e) => change({ emoji: e.currentTarget.value })}
          />
        </>
      ) : draft.type === "contacts" ? (
        <>
          {(draft.content as Record<string, unknown>[]).map(
            (contact, index) => {
              const name = contact.name as Record<string, unknown>,
                phones = contact.phones as Record<string, unknown>[];
              const update = (patch: Record<string, unknown>) =>
                setDraft((v) => ({
                  ...v,
                  content: (v.content as Record<string, unknown>[]).map(
                    (x, i) => (i === index ? { ...x, ...patch } : x),
                  ),
                }));
              return (
                <Stack gap="xs" key={index}>
                  <Group justify="space-between">
                    <Text fw={600}>Contact {index + 1}</Text>
                    <ActionIcon
                      aria-label={`Remove contact ${index + 1}`}
                      variant="subtle"
                      color="red"
                      disabled={(draft.content as unknown[]).length === 1}
                      onClick={() =>
                        setDraft((v) => ({
                          ...v,
                          content: (
                            v.content as Record<string, unknown>[]
                          ).filter((_, i) => i !== index),
                        }))
                      }
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Group>
                  <TextInput
                    label="Name"
                    value={String(name?.formatted_name ?? "")}
                    onChange={(e) =>
                      update({
                        name: {
                          formatted_name: e.currentTarget.value,
                          first_name: e.currentTarget.value,
                        },
                      })
                    }
                  />
                  <TextInput
                    label="Phone"
                    value={String(phones?.[0]?.phone ?? "")}
                    onChange={(e) =>
                      update({ phones: [{ phone: e.currentTarget.value }] })
                    }
                  />
                </Stack>
              );
            },
          )}
          <Button
            variant="light"
            leftSection={<IconPlus size={16} />}
            onClick={() =>
              setDraft((v) => ({
                ...v,
                content: [
                  ...(v.content as Record<string, unknown>[]),
                  {
                    name: { formatted_name: "", first_name: "" },
                    phones: [{ phone: "" }],
                  },
                ],
              }))
            }
          >
            Contact
          </Button>
        </>
      ) : (
        <>
          <Textarea
            label="Message body"
            autosize
            minRows={2}
            value={String((c.body as Record<string, unknown>)?.text ?? "")}
            onChange={(e) => change({ body: { text: e.currentTarget.value } })}
          />
          <Textarea
            label="Action configuration"
            minRows={7}
            autosize
            value={actionJson ?? JSON.stringify(c.action, null, 2)}
            onChange={(e) => {
              setActionJson(e.currentTarget.value);
              try {
                change({ action: JSON.parse(e.currentTarget.value) });
                setJsonError("");
              } catch {
                setJsonError("Complete the action JSON before sending.");
              }
            }}
          />
        </>
      )}
      {["text", "image", "video", "document", "interactive"].includes(
        draft.type,
      ) && (
        <Select
          label="Insert booking variable"
          placeholder="Choose a variable"
          searchable
          value={null}
          data={(variables.data ?? []).map((v) => ({
            value: v.key,
            label: v.label,
          }))}
          onChange={putVariable}
          comboboxProps={{ withinPortal: false }}
        />
      )}
      <details>
        <summary>Advanced JSON</summary>
        <Textarea
          aria-label="WhatsApp message content JSON"
          minRows={9}
          autosize
          value={json ?? JSON.stringify(draft.content, null, 2)}
          onChange={(e) => advanced(e.currentTarget.value)}
        />
      </details>
      {jsonError && <Alert color="red">{jsonError}</Alert>}
      {preview.error && ready && (
        <Alert color="red">{messageError(preview.error)}</Alert>
      )}
      {synced && preview.data && !jsonError && (
        <>
          <Group justify="center">
            <Badge variant="light">
              {preview.data.sample ? "Sample preview" : "Booking preview"}
            </Badge>
          </Group>
          <WhatsAppMessagePreview
            message={preview.data.message}
            qr={preview.data.qr}
          />
        </>
      )}
    </Stack>
  );
}
