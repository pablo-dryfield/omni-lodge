import {
  Anchor,
  Badge,
  Button,
  Group,
  Image,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { IconFile, IconMapPin, IconUser } from "@tabler/icons-react";
import {
  mediaPreviewUrl,
  type WhatsAppDraft,
  type WhatsAppPreview,
} from "../../api/whatsappMessages";
import WhatsAppFormattedText from "./WhatsAppFormattedText";
export default function WhatsAppMessagePreview({
  message,
  qr,
}: {
  message: WhatsAppDraft;
  qr?: Pick<NonNullable<WhatsAppPreview["qr"]>,"value"|"field"|"dataUrl">;
}) {
  const c = message.content as Record<string, unknown>,
    media = mediaPreviewUrl(c),
    body = c.body as { text?: string } | undefined;
  return (
    <Paper
      p="md"
      radius="lg"
      bg="green.0"
      withBorder
      style={{
        maxWidth: 440,
        width: "100%",
        marginInline: "auto",
        overflowWrap: "anywhere",
      }}
    >
      <Stack gap="sm">
        {message.type === "text" ? (
          <Text style={{ whiteSpace: "pre-wrap" }}><WhatsAppFormattedText>{String(c.body ?? "")}</WhatsAppFormattedText></Text>
        ) : ["image", "sticker"].includes(message.type) ? (
          <>
            <Image
              src={qr?.dataUrl ?? media}
              alt={
                qr
                  ? "Booking QR"
                  : message.type === "sticker"
                    ? "Sticker"
                    : "WhatsApp image"
              }
              mah={300}
              w={message.type === "sticker" ? 128 : "100%"}
              fit="contain"
            />
            {qr && (
              <>
                <Text ta="center" fw={700}>
                  {qr.value}
                </Text>
                <Badge variant="light">
                  {qr.field === "id" ? "Booking ID" : "Platform reference"}
                </Badge>
              </>
            )}
          </>
        ) : message.type === "video" ? (
          <video
            controls
            preload="metadata"
            src={media}
            style={{ width: "100%", maxHeight: 300 }}
          />
        ) : message.type === "audio" ? (
          <audio
            controls
            preload="metadata"
            src={media}
            style={{ width: "100%" }}
          />
        ) : message.type === "document" ? (
          <Anchor href={media} target="_blank" rel="noopener noreferrer">
            <IconFile size={18} /> {String(c.filename ?? "Document")}
          </Anchor>
        ) : message.type === "location" ? (
          <Paper withBorder p="sm">
            <Group justify="center">
              <IconMapPin />
              <Text fw={700}>{String(c.name ?? "Meeting point")}</Text>
            </Group>
            <Text ta="center">{String(c.address ?? "")}</Text>
            <Anchor
              display="block"
              ta="center"
              href={`https://www.google.com/maps?q=${c.latitude},${c.longitude}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open map · {String(c.latitude)}, {String(c.longitude)}
            </Anchor>
          </Paper>
        ) : message.type === "contacts" ? (
          <>
            {(Array.isArray(message.content) ? message.content : [])
              .filter((v) => v && typeof v === "object")
              .map((v, i) => (
                <Paper withBorder p="sm" key={i}>
                  <Group>
                    <IconUser />
                    <Text fw={700}>
                      {String(
                        (v.name as Record<string, unknown>)?.formatted_name ??
                          "Contact",
                      )}
                    </Text>
                  </Group>
                  {(Array.isArray(v.phones)
                    ? (v.phones as { phone?: string }[])
                    : []
                  ).map((p, j) => (
                    <Text size="sm" key={j}>
                      {p.phone}
                    </Text>
                  ))}
                </Paper>
              ))}
          </>
        ) : message.type === "reaction" ? (
          <Text size="xl" ta="center">
            {String(c.emoji || "Remove reaction")}
          </Text>
        ) : (
          <>
            {!!c.header &&
              String((c.header as Record<string, unknown>).type) === "text" && (
                <Text fw={700}>
                  {String((c.header as Record<string, unknown>).text ?? "")}
                </Text>
              )}
            {body?.text && (
              <Text style={{ whiteSpace: "pre-wrap" }}>
                <WhatsAppFormattedText>{String(body.text)}</WhatsAppFormattedText>
              </Text>
            )}
            {String(c.type) === "button" && (
              <Stack gap="xs">
                {(
                  ((c.action as Record<string, unknown>)?.buttons as {
                    reply?: { id: string; title: string };
                  }[]) ?? []
                ).map((b, i) => (
                  <Button variant="light" key={i}>
                    {String(b.reply?.title ?? "Reply")}
                  </Button>
                ))}
              </Stack>
            )}
            {String(c.type) === "list" && (
              <Button variant="light">
                {String(
                  (c.action as Record<string, unknown>)?.button ?? "Choose",
                )}
              </Button>
            )}
            {String(c.type) === "cta_url" && (
              <Button variant="light">
                {String(
                  (
                    (c.action as Record<string, unknown>)?.parameters as Record<
                      string,
                      unknown
                    >
                  )?.display_text ?? "Open link",
                )}
              </Button>
            )}
            {["product", "product_list", "catalog_message"].includes(
              String(c.type),
            ) && (
              <Paper p="sm" withBorder>
                <Text fw={700}>Catalog</Text>
                <Text size="sm">
                  {String(
                    (c.action as Record<string, unknown>)
                      ?.product_retailer_id ??
                      "Products selected in the message configuration",
                  )}
                </Text>
              </Paper>
            )}
            {String(c.type) === "location_request_message" && (
              <Button variant="light" leftSection={<IconMapPin size={16} />}>
                Send location
              </Button>
            )}
            {String(c.type) === "flow" && (
              <Button variant="light">
                {String(
                  (
                    (c.action as Record<string, unknown>)?.parameters as Record<
                      string,
                      unknown
                    >
                  )?.flow_cta ?? "Open form",
                )}
              </Button>
            )}
          </>
        )}
        {!!c.caption && (
          <Text style={{ whiteSpace: "pre-wrap" }}><WhatsAppFormattedText>{String(c.caption)}</WhatsAppFormattedText></Text>
        )}
        {!!c.footer && (
          <Text size="xs" c="dimmed">
            {String((c.footer as Record<string, unknown>).text ?? "")}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
