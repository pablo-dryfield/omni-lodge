import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import { Alert, Badge, Paper, Select, Stack, Text } from "@mantine/core";
import {
  previewWhatsAppTemplate,
  searchWhatsAppTemplateBookings,
} from "../../api/whatsappTemplates";
import { messageError, type Templates } from "../../api/messageCenter";
import type { TemplateDelivery } from "../../api/whatsappMessages";
import WhatsAppDeliveryEditor from "./WhatsAppDeliveryEditor";
import WhatsAppMessagePreview from "./WhatsAppMessagePreview";
import WhatsAppFormattedText from "./WhatsAppFormattedText";
export default function WhatsAppTemplateDraft({
  template,
  bookingId,
  onBooking,
  onDelivery,
  onReady,
}: {
  template?: Templates["managed"][number];
  bookingId?: number;
  onBooking: (id: number | undefined) => void;
  onDelivery: (value: TemplateDelivery) => void;
  onReady: (value: boolean) => void;
}) {
  const [value, setValue] = useState<TemplateDelivery>(
      template?.deliveryConfig ?? {},
    ),
    [search, setSearch] = useState(""),
    [valid, setValid] = useState(true),
    [q] = useDebouncedValue(search, 350),
    [debounced] = useDebouncedValue(value, 400);

  useEffect(() => {
    onDelivery(value);
    onReady(false);
  }, [value, onDelivery, onReady]);
  const bookings = useQuery({
    queryKey: ["wa-template-message-bookings", q],
    queryFn: () => searchWhatsAppTemplateBookings(q),
    enabled: !!q.trim(),
  });
  const definition = template
    ? {
        ...template,
        category: template.category ?? "UTILITY",
        parameterFormat: template.parameterFormat ?? "NAMED",
        messageSendTtlSeconds: template.messageSendTtlSeconds ?? null,
        deliveryConfig: debounced,
      }
    : undefined;
  const synced = JSON.stringify(value) === JSON.stringify(debounced);
  const preview = useQuery({
    queryKey: ["wa-compose-template-preview", definition, bookingId],
    queryFn: () =>
      previewWhatsAppTemplate({ definition: definition!, bookingId }),
    enabled: !!definition && synced && valid,
    retry: false,
    gcTime: 30000,
  });
  const needsBooking =
    JSON.stringify(definition ?? {}).includes("{{") ||
    JSON.stringify(value).includes('"bookingQr":true');
  useEffect(() => {
    onReady(
      valid &&
        synced &&
        !!preview.data &&
        preview.data.sendSupported !== false &&
        (!needsBooking || !!bookingId),
    );
  }, [valid, synced, preview.data, needsBooking, bookingId, onReady]);
  const header = template?.components.find(
    (c) => String(c.type).toUpperCase() === "HEADER",
  );
  return (
    <Stack gap="sm">
      <Select
        label="Booking for template variables / QR"
        searchable
        clearable
        placeholder="Search name or reference"
        searchValue={search}
        onSearchChange={setSearch}
        value={bookingId ? String(bookingId) : null}
        data={[
          ...(bookings.data ?? []).map((b) => ({
            value: String(b.id),
            label: `${b.guestName} · ${b.reference}`,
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
      <WhatsAppDeliveryEditor
        value={value}
        onChange={setValue}
        format={String(header?.format ?? "TEXT")}
        onValid={setValid}
      />
      {preview.error && (
        <Alert color="red">{messageError(preview.error)}</Alert>
      )}
      {preview.data && synced && (
        <>
          <Badge variant="light">
            {bookingId ? "Booking preview" : "Sample preview"}
          </Badge>
          <Paper withBorder p="md" radius="lg" bg="green.0">
            {preview.data.header?.mediaUrl && (
              <WhatsAppMessagePreview
                message={{
                  type: preview.data.header.format.toLowerCase() as
                    | "image"
                    | "video"
                    | "document",
                  content: { link: preview.data.header.mediaUrl },
                }}
                qr={
                  preview.data.header.qrValue
                    ? {
                        value: preview.data.header.qrValue,
                        field: preview.data.header.qrField ?? "id",
                        dataUrl: preview.data.header.mediaUrl,
                      }
                    : undefined
                }
              />
            )}
            {preview.data.header?.location && (
              <WhatsAppMessagePreview
                message={{
                  type: "location",
                  content: preview.data.header.location,
                }}
              />
            )}
            {preview.data.header?.text && (
              <Text fw={700}>{preview.data.header.text}</Text>
            )}
            <Text style={{ whiteSpace: "pre-wrap" }}><WhatsAppFormattedText>{preview.data.body}</WhatsAppFormattedText></Text>
            {preview.data.footer && (
              <Text size="xs" c="dimmed">
                {preview.data.footer}
              </Text>
            )}
            {preview.data.buttons.map((b, i) => (
              <Text c="blue" ta="center" key={i}>
                {b.text}
              </Text>
            ))}
          </Paper>
          {preview.data.sendSupported === false && (
            <Alert color="yellow">{preview.data.sendSupportReason}</Alert>
          )}
        </>
      )}
    </Stack>
  );
}
