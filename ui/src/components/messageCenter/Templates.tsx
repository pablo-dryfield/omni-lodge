import { lazy, Suspense, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import {
  automationApi,
  type EmailTemplate,
} from "../../api/messageAutomations";
import { messageError, type Channel } from "../../api/messageCenter";
import { serializeDesign, visualPreset, editorMode } from "./emailDesign";
import EmailPreview from "./EmailPreview";
const EmailBodyEditor = lazy(() => import("./EmailBodyEditor"));
const WhatsAppTemplates = lazy(
  () => import("../../pages/settings/SettingsWhatsAppTemplates"),
);
function Editor({
  template,
  onClose,
  canSave,
}: {
  template: EmailTemplate | null;
  onClose: () => void;
  canSave: boolean;
}) {
  const [value, setValue] = useState<Omit<EmailTemplate, "id">>(
    () =>
      template ?? {
        name: "",
        description: null,
        templateType: "react_email",
        subjectTemplate: "Booking confirmed · {{product_name}}",
        bodyTemplate: serializeDesign(visualPreset()),
        isActive: true,
      },
  );
  const [bookingId, setBookingId] = useState<number | undefined>(),
    [search, setSearch] = useState(""),
    [q] = useDebouncedValue(search, 350),
    [debounced] = useDebouncedValue(value, 600),
    cache = useQueryClient(),
    subjectInput = useRef<HTMLInputElement>(null);
  const variables = useQuery({
    queryKey: ["mc-email-variables"],
    queryFn: automationApi.emailVariables,
  });
  const bookings = useQuery({
    queryKey: ["mc-template-bookings", q],
    queryFn: () => automationApi.templateBookings(q),
    enabled: !!q.trim(),
  });
  const save = useMutation({
    mutationFn: () => automationApi.saveTemplate(value, template?.id),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: ["mc-email-templates"] });
      onClose();
    },
  });
  const synced = JSON.stringify(value) === JSON.stringify(debounced);
  const preview = useQuery({
    queryKey: ["mc-editor-preview", debounced, bookingId, template?.id],
    queryFn: () =>
      automationApi.previewTemplate(
        { ...debounced, name: debounced.name || "Preview" },
        bookingId,
        template?.isActive ? template.id : undefined,
      ),
    enabled: synced && !!debounced.bodyTemplate && !!debounced.subjectTemplate,
    retry: false,
    gcTime: 30000,
  });
  const choices = (bookings.data ?? []).map((b) => ({
    value: String(b.id),
    label: `${b.guestName} · ${b.reference} · ${b.productName}`,
  }));
  if (bookingId && !choices.some((b) => b.value === String(bookingId)))
    choices.push({ value: String(bookingId), label: `Booking #${bookingId}` });
  return (
    <Modal
      opened
      onClose={onClose}
      title={template ? "Edit email template" : "New email template"}
      size="95%"
      styles={{ content: { maxWidth: 1500 } }}
      closeOnClickOutside={false}
    >
      <Stack>
        <Group grow align="end">
          <TextInput
            label="Name"
            required
            value={value.name}
            onChange={(e) =>
              setValue({ ...value, name: e.currentTarget.value })
            }
          />
          <Switch
            label="Active"
            checked={value.isActive}
            onChange={(e) =>
              setValue({ ...value, isActive: e.currentTarget.checked })
            }
          />
        </Group>
        <TextInput
          ref={subjectInput}
          label="Subject"
          value={value.subjectTemplate}
          onChange={(e) =>
            setValue({ ...value, subjectTemplate: e.currentTarget.value })
          }
        />
        <Select
          comboboxProps={{ withinPortal: false }}
          aria-label="Insert subject variable"
          placeholder="Insert subject variable"
          searchable
          value={null}
          data={(variables.data ?? []).map((v) => ({
            value: v.key,
            label: v.label,
          }))}
          onChange={(v) => {
            if (!v) return;
            const input = subjectInput.current,
              start = input?.selectionStart ?? value.subjectTemplate.length,
              end = input?.selectionEnd ?? start,
              token = `{{${v}}}`;
            setValue({
              ...value,
              subjectTemplate:
                value.subjectTemplate.slice(0, start) +
                token +
                value.subjectTemplate.slice(end),
            });
            requestAnimationFrame(() => {
              input?.focus();
              input?.setSelectionRange(
                start + token.length,
                start + token.length,
              );
            });
          }}
        />
        <Suspense fallback={<Loader size="sm" />}>
          <EmailBodyEditor
            templateType={value.templateType}
            body={value.bodyTemplate}
            variables={variables.data ?? []}
            canEditCode={canSave}
            onChange={(templateType, bodyTemplate) =>
              setValue({ ...value, templateType, bodyTemplate })
            }
          />
        </Suspense>
        <Select
          comboboxProps={{ withinPortal: false }}
          label="Preview booking"
          placeholder="Sample data, or search for a booking"
          searchable
          clearable
          searchValue={search}
          onSearchChange={setSearch}
          data={choices}
          value={bookingId ? String(bookingId) : null}
          onChange={(v) => setBookingId(v ? Number(v) : undefined)}
          nothingFoundMessage={
            bookings.isFetching
              ? "Searching..."
              : "Search customer, reference or booking ID"
          }
        />
        {[
          save.error,
          variables.error,
          bookings.error,
          synced ? preview.error : null,
        ]
          .filter(Boolean)
          .map((e, i) => (
            <Alert key={i} color="red">
              {messageError(e)}
            </Alert>
          ))}
        {preview.isFetching && <Loader size="sm" />}
        {synced && preview.data && !preview.error && (
          <EmailPreview value={preview.data} />
        )}
        <Group justify="end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              !canSave ||
              !value.name.trim() ||
              !value.subjectTemplate.trim() ||
              !value.bodyTemplate.trim() ||
              !!preview.error ||
              !synced ||
              preview.isFetching
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save template
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
export default function Templates({
  channel,
  canCreate,
  canUpdate,
}: {
  channel: Channel;
  canCreate: boolean;
  canUpdate: boolean;
}) {
  const [selected, setSelected] = useState<EmailTemplate | null | undefined>();
  const query = useQuery({
    queryKey: ["mc-email-templates"],
    queryFn: automationApi.templates,
    enabled: channel === "email",
  });
  if (channel === "whatsapp")
    return (
      <Suspense fallback={<Loader />}>
        <WhatsAppTemplates embedded />
      </Suspense>
    );
  return (
    <Stack>
      <Group justify="end">
        {canCreate && (
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => setSelected(null)}
          >
            New template
          </Button>
        )}
      </Group>
      {query.error && <Alert color="red">{messageError(query.error)}</Alert>}
      {query.isLoading && <Loader />}
      {query.data?.map((t) => (
        <Paper key={t.id} withBorder p="sm">
          <Group justify="space-between">
            <div>
              <Group gap="xs">
                <Text fw={600}>{t.name}</Text>
                <Badge variant="light">
                  {editorMode(t.templateType, t.bodyTemplate)}
                </Badge>
                {!t.isActive && <Badge color="gray">Inactive</Badge>}
              </Group>
              <Text size="sm" c="dimmed">
                {t.subjectTemplate}
              </Text>
            </div>
            <Button variant="light" onClick={() => setSelected(t)}>
              {canUpdate ? "Edit" : "Preview"}
            </Button>
          </Group>
        </Paper>
      ))}
      {selected !== undefined && (
        <Editor
          template={selected}
          canSave={selected ? canUpdate : canCreate}
          onClose={() => setSelected(undefined)}
        />
      )}
    </Stack>
  );
}
