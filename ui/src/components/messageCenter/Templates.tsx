import { lazy, Suspense, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { IconEye, IconPlus } from "@tabler/icons-react";
import {
  automationApi,
  type EmailTemplate,
} from "../../api/messageAutomations";
import { messageError, type Channel } from "../../api/messageCenter";
import { safeEmailDocument } from "./MessageCard";
const WhatsAppTemplates = lazy(
  () => import("../../pages/settings/SettingsWhatsAppTemplates"),
);
const initial: Omit<EmailTemplate, "id"> = {
  name: "",
  description: null,
  templateType: "plain_text",
  subjectTemplate: "",
  bodyTemplate: "",
  isActive: true,
};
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
      template ?? initial,
    ),
    [bookingId, setBookingId] = useState<number | string>(""),
    cache = useQueryClient();
  const fields = useQuery({
    queryKey: ["mc-rule-fields"],
    queryFn: automationApi.fields,
  });
  const save = useMutation({
    mutationFn: () => automationApi.saveTemplate(value, template?.id),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: ["mc-email-templates"] });
      onClose();
    },
  });
  const preview = useMutation({
    mutationFn: () => automationApi.previewTemplate(value, Number(bookingId)),
  });
  const change = (patch: Partial<typeof value>) => {
    setValue({ ...value, ...patch });
    preview.reset();
  };
  return (
    <Modal
      opened
      onClose={onClose}
      title={template ? "Edit email template" : "New email template"}
      size="xl"
    >
      <Stack>
        <TextInput
          label="Name"
          required
          value={value.name}
          onChange={(e) => change({ name: e.currentTarget.value })}
        />
        <Select
          comboboxProps={{ withinPortal: false }}
          label="Format"
          data={[
            { value: "plain_text", label: "Plain text" },
            { value: "react_email", label: "React Email" },
          ]}
          value={value.templateType}
          onChange={(v) =>
            change({ templateType: v as EmailTemplate["templateType"] })
          }
        />
        <Switch
          label="Active"
          checked={value.isActive}
          onChange={(e) => change({ isActive: e.currentTarget.checked })}
        />
        <TextInput
          label="Subject"
          value={value.subjectTemplate}
          onChange={(e) => change({ subjectTemplate: e.currentTarget.value })}
        />
        <Textarea
          label="Content"
          autosize
          minRows={8}
          maxRows={24}
          value={value.bodyTemplate}
          onChange={(e) => change({ bodyTemplate: e.currentTarget.value })}
        />
        <Select
          comboboxProps={{ withinPortal: false }}
          label="Insert booking variable"
          searchable
          value={null}
          data={(fields.data?.fields ?? []).map((f) => ({
            value: f.key,
            label: f.label,
          }))}
          onChange={(v) =>
            v && change({ bodyTemplate: value.bodyTemplate + `{{${v}}}` })
          }
        />
        <Group align="end">
          <NumberInput
            label="Preview booking ID"
            min={1}
            allowDecimal={false}
            value={bookingId}
            onChange={(v) => {
              setBookingId(v);
              preview.reset();
            }}
          />
          <Button
            leftSection={<IconEye size={16} />}
            variant="light"
            disabled={!Number(bookingId)}
            loading={preview.isPending}
            onClick={() => preview.mutate()}
          >
            Preview
          </Button>
        </Group>
        {[save.error, preview.error].filter(Boolean).map((e, i) => (
          <Alert key={i} color="red">
            {messageError(e)}
          </Alert>
        ))}
        {preview.data && (
          <>
            <Text fw={600}>{preview.data.subject}</Text>
            {preview.data.htmlBody ? (
              <iframe
                title="Email template preview"
                sandbox=""
                srcDoc={safeEmailDocument(preview.data.htmlBody)}
                style={{ width: "100%", height: 450, border: 0 }}
              />
            ) : (
              <Paper withBorder p="md">
                <Text style={{ whiteSpace: "pre-wrap" }}>
                  {preview.data.textBody}
                </Text>
              </Paper>
            )}
          </>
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
              !value.bodyTemplate.trim()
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
              <Text fw={600}>{t.name}</Text>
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
