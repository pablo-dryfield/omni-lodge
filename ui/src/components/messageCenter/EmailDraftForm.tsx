import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import {
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Select,
  Stack,
} from "@mantine/core";
import {
  automationApi,
  type EmailDraft,
  type RenderedPreview,
} from "../../api/messageAutomations";
import { messageError } from "../../api/messageCenter";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { serializeDesign, visualPreset, htmlSource } from "./emailDesign";
import EmailBodyEditor from "./EmailBodyEditor";
import EmailPreview from "./EmailPreview";
export default function EmailDraftForm({
  value,
  onChange,
  onPreview,
  bookingIds = [],
}: {
  value: EmailDraft | null;
  onChange: (value: EmailDraft | null) => void;
  onPreview: (value: RenderedPreview | null) => void;
  bookingIds?: number[];
}) {
  const [editing, setEditing] = useState(false);
  const access = useModuleAccess("message-center-conversations"),
    [search, setSearch] = useState(""),
    [q] = useDebouncedValue(search, 350),
    [debounced] = useDebouncedValue(value, 600);
  const templates = useQuery({
    queryKey: ["mc-email-templates"],
    queryFn: automationApi.templates,
    retry: false,
  });
  const variables = useQuery({
    queryKey: ["mc-email-variables"],
    queryFn: automationApi.emailVariables,
    retry: false,
  });
  const bookings = useQuery({
    queryKey: ["mc-template-bookings", q],
    queryFn: () => automationApi.templateBookings(q),
    enabled: !!q.trim(),
    retry: false,
  });
  const selectedTemplate = value?.templateId
    ? `template:${value.templateId}`
    : value
      ? value.bodyTemplate.startsWith("@omnilodge-html-email:")
        ? "new:html"
        : "new:visual"
      : "";
  const synced = JSON.stringify(value) === JSON.stringify(debounced);
  const preview = useQuery({
    queryKey: ["mc-draft-preview", debounced],
    queryFn: () => automationApi.previewDraft(debounced!),
    enabled: !!debounced && synced,
    retry: false,
    gcTime: 30000,
  });
  useEffect(
    () =>
      onPreview(
        value && synced && !preview.isFetching && !preview.error
          ? (preview.data ?? null)
          : null,
      ),
    [value, synced, preview.isFetching, preview.error, preview.data, onPreview],
  );
  const choices = [
    ...(bookings.data ?? []).map((b) => ({
      value: String(b.id),
      label: `${b.guestName} · ${b.reference} · ${b.productName}`,
    })),
    ...bookingIds
      .filter((id) => !bookings.data?.some((b) => b.id === id))
      .map((id) => ({ value: String(id), label: `Booking #${id}` })),
  ];
  if (
    value?.bookingId &&
    !choices.some((b) => b.value === String(value.bookingId))
  )
    choices.push({
      value: String(value.bookingId),
      label: `Booking #${value.bookingId}`,
    });
  return (
    <Stack gap="sm">
      {templates.error && (
        <Alert color="red">{messageError(templates.error)}</Alert>
      )}
      <Select
        comboboxProps={{ withinPortal: false }}
        label="Email template"
        placeholder="Write without a template"
        searchable
        clearable
        value={selectedTemplate}
        data={[
          { value: "new:visual", label: "New visual design" },
          { value: "new:html", label: "Custom HTML / CSS" },
          ...(templates.data ?? [])
            .filter((t) => t.isActive !== false)
            .map((t) => ({ value: `template:${t.id}`, label: t.name })),
        ]}
        onChange={(v) => {
          setEditing(false);
          if (!v) return onChange(null);
          const t = templates.data?.find((t) => v === `template:${t.id}`);
          onChange(
            t
              ? {
                  templateId: t.id,
                  templateType: t.templateType,
                  subjectTemplate: t.subjectTemplate,
                  bodyTemplate: t.bodyTemplate,
                  bookingId:
                    value?.bookingId ??
                    (bookingIds.length === 1 ? bookingIds[0] : undefined),
                }
              : {
                  templateType: "react_email",
                  subjectTemplate: "Your {{product_name}} experience",
                  bodyTemplate:
                    v === "new:html"
                      ? htmlSource(
                          "<h1>Hi {{guestFirstName}}</h1><p>Your message goes here.</p>",
                          "body { font-family: Arial; padding: 24px; }",
                        )
                      : serializeDesign(visualPreset("announcement")),
                  bookingId:
                    value?.bookingId ??
                    (bookingIds.length === 1 ? bookingIds[0] : undefined),
                },
          );
        }}
      />
      {value && (
        <>
          <Select
            comboboxProps={{ withinPortal: false }}
            label="Booking for variables"
            placeholder="Search customer, reference or booking ID"
            searchable
            clearable
            searchValue={search}
            onSearchChange={setSearch}
            data={choices}
            value={value.bookingId ? String(value.bookingId) : null}
            nothingFoundMessage={
              bookings.isFetching ? "Searching..." : "Search for a booking"
            }
            onChange={(v) =>
              onChange({ ...value, bookingId: v ? Number(v) : undefined })
            }
          />
          {bookings.error && (
            <Alert color="red">{messageError(bookings.error)}</Alert>
          )}
          <Group gap="xs">
            <Button
              variant={editing ? "light" : "filled"}
              onClick={() => setEditing(false)}
            >
              Preview email
            </Button>
            <Button
              variant={editing ? "filled" : "light"}
              onClick={() => setEditing(true)}
            >
              Edit email
            </Button>
          </Group>
          <Box hidden={!editing}>
            <EmailBodyEditor
              key={value.templateId ?? "unsaved"}
              templateType={value.templateType}
              body={value.bodyTemplate}
              variables={variables.data ?? []}
              canEditCode={access.canUpdate}
              onChange={(templateType, bodyTemplate) =>
                onChange({ ...value, templateType, bodyTemplate })
              }
            />
          </Box>
          {variables.error && (
            <Alert color="red">{messageError(variables.error)}</Alert>
          )}
          {(!synced || preview.isFetching) && <Loader size="sm" />}
          {preview.error && synced && (
            <Alert color="red">{messageError(preview.error)}</Alert>
          )}
          <Box hidden={editing}>
            {synced && preview.data && !preview.error && (
              <EmailPreview value={preview.data} />
            )}
          </Box>
        </>
      )}
    </Stack>
  );
}
