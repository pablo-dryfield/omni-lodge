import { useState } from "react";
import {
  Alert,
  FileInput,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconPhoto, IconUpload } from "@tabler/icons-react";
import { whatsappApi } from "../../api/whatsappMessages";
import { messageError } from "../../api/messageCenter";
export default function WhatsAppMediaFields({
  kind,
  value,
  onChange,
  allowQr = true,
}: {
  kind: string;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  allowQr?: boolean;
}) {
  const [mode, setMode] = useState(
      value.bookingQr ? "qr" : value.link ? "url" : value.id ? "id" : "upload",
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [name, setName] = useState("");
  const upload = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    setError("");
    onChange({});
    try {
      const result = await whatsappApi.upload(file);
      if (result.kind !== kind) throw new Error(`Choose a ${kind} file.`);
      setName(result.filename);
      onChange({ assetId: result.id });
    } catch (e) {
      setError(messageError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap="xs">
      <SegmentedControl
        fullWidth
        value={mode}
        onChange={(v) => {
          setMode(v);
          onChange(v === "qr" ? { bookingQr: true } : {});
          setError("");
        }}
        data={[
          { value: "upload", label: "Upload" },
          { value: "url", label: "URL" },
          { value: "id", label: "Meta ID" },
          ...(allowQr && kind === "image"
            ? [{ value: "qr", label: "Booking QR" }]
            : []),
        ]}
      />
      {mode === "upload" ? (
        <>
          <FileInput
            label={`${kind[0].toUpperCase() + kind.slice(1)} file`}
            leftSection={<IconUpload size={16} />}
            placeholder={
              value.assetId ? "Uploaded file saved" : "Choose a file"
            }
            accept={
              kind === "image"
                ? "image/jpeg,image/png"
                : kind === "sticker"
                  ? "image/webp"
                  : kind === "video"
                    ? "video/mp4,video/3gpp"
                    : kind === "audio"
                      ? "audio/*"
                      : ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt"
            }
            disabled={busy}
            onChange={(f) => void upload(f)}
          />
          {name && (
            <Text size="xs" c="dimmed">
              {name}
            </Text>
          )}
        </>
      ) : mode === "url" ? (
        <TextInput
          label="Public media URL"
          placeholder="https://…"
          value={String(value.link ?? "")}
          onChange={(e) => onChange({ link: e.currentTarget.value })}
        />
      ) : mode === "id" ? (
        <TextInput
          label="Meta media ID"
          placeholder="Uploaded Meta media ID"
          value={String(value.id ?? "")}
          onChange={(e) => onChange({ id: e.currentTarget.value })}
        />
      ) : (
        <Text size="sm">
          <IconPhoto size={15} /> Booking QR uses this booking’s configured
          platform identifier.
        </Text>
      )}
      {busy && <Text size="xs">Uploading…</Text>}
      {error && <Alert color="red">{error}</Alert>}
    </Stack>
  );
}
