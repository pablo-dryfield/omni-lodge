import { useEffect, useState } from "react";
import {
  Alert,
  FileInput,
  NumberInput,
  SimpleGrid,
  Stack,
  TextInput,
  Textarea,
} from "@mantine/core";
import { whatsappApi, type TemplateDelivery } from "../../api/whatsappMessages";
import { messageError } from "../../api/messageCenter";
import WhatsAppMediaFields from "./WhatsAppMediaFields";
export default function WhatsAppDeliveryEditor({
  value,
  onChange,
  format,
  onValid,
}: {
  value: TemplateDelivery;
  onChange: (value: TemplateDelivery) => void;
  format?: string;
  onValid?: (value: boolean) => void;
}) {
  const [advanced, setAdvanced] = useState<string | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    onValid?.(!error && !busy);
  }, [error, busy, onValid]);
  const type = String(format ?? "TEXT").toLowerCase(),
    media = value.header?.media ?? {},
    location = value.header?.location ?? {};
  const change = (next: TemplateDelivery) => {
    onChange(next);
    setAdvanced(null);
    setError("");
  };
  const sample = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const result = await whatsappApi.upload(file);
      change({ ...value, sampleAssetId: result.id });
    } catch (e) {
      setError(messageError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap="sm">
      {["image", "video", "document"].includes(type) && (
        <>
          <WhatsAppMediaFields
            key={type}
            kind={type}
            value={media}
            onChange={(v) => change({ ...value, header: { type, media: v } })}
          />
          {!media.assetId && !media.bookingQr && (
            <FileInput
              label="Approval sample file"
              description={
                value.sampleAssetId
                  ? "Sample file saved"
                  : "Required by Meta when creating a media template"
              }
              accept={
                type === "image"
                  ? "image/jpeg,image/png"
                  : type === "video"
                    ? "video/mp4,video/3gpp"
                    : ".pdf"
              }
              disabled={busy}
              onChange={(f) => void sample(f)}
            />
          )}
        </>
      )}
      {type === "location" && (
        <>
          <SimpleGrid cols={2}>
            <NumberInput
              label="Latitude"
              min={-90}
              max={90}
              value={(location.latitude as number) ?? ""}
              onChange={(v) =>
                change({
                  ...value,
                  header: { type, location: { ...location, latitude: v } },
                })
              }
            />
            <NumberInput
              label="Longitude"
              min={-180}
              max={180}
              value={(location.longitude as number) ?? ""}
              onChange={(v) =>
                change({
                  ...value,
                  header: { type, location: { ...location, longitude: v } },
                })
              }
            />
          </SimpleGrid>
          <TextInput
            label="Place name"
            value={String(location.name ?? "")}
            onChange={(e) =>
              change({
                ...value,
                header: {
                  type,
                  location: { ...location, name: e.currentTarget.value },
                },
              })
            }
          />
          <TextInput
            label="Address"
            value={String(location.address ?? "")}
            onChange={(e) =>
              change({
                ...value,
                header: {
                  type,
                  location: { ...location, address: e.currentTarget.value },
                },
              })
            }
          />
        </>
      )}
      <details>
        <summary>Advanced send-time parameters</summary>
        <Textarea
          aria-label="Template send-time parameters JSON"
          autosize
          minRows={7}
          value={advanced ?? JSON.stringify(value, null, 2)}
          onChange={(e) => {
            const text = e.currentTarget.value;
            setAdvanced(text);
            try {
              const next = JSON.parse(text);
              if (!next || typeof next !== "object" || Array.isArray(next))
                throw new Error("shape");
              onChange(next);
              setError("");
            } catch {
              setError("Complete the delivery JSON before sending or saving.");
            }
          }}
        />
      </details>
      {error && <Alert color="red">{error}</Alert>}
    </Stack>
  );
}
