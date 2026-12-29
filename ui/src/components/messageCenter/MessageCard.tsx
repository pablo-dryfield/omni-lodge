import { useState } from "react";
import type {ReactNode} from 'react';
import {
  Paper,
  Group,
  Text,
  Badge,
  Button,
  Code,
  Alert,
  Stack,
} from "@mantine/core";
import WhatsAppMessagePreview from "./WhatsAppMessagePreview";
import WhatsAppFormattedText from "./WhatsAppFormattedText";
import {whatsappApi} from "../../api/whatsappMessages";
import { IconArrowBackUp, IconChecks, IconDownload } from "@tabler/icons-react";
import {
  messageApi,
  messageError,
  type Message,
  type Processing,
} from "../../api/messageCenter";
const date = (v: string | null) =>
  v ? new Date(v).toLocaleString("en-GB") : "";
const statusColor = (s: string) =>
  ["processed", "sent", "delivered", "read", "completed"].includes(s)
    ? "teal"
    : ["failed", "unknown"].includes(s)
      ? "red"
      : "gray";
export function ProcessingDetails({ data }: { data: Processing | null }) {
  if (!data)
    return (
      <Badge variant="outline" color="gray" size="xs">
        Not in booking ingestion
      </Badge>
    );
  return (
    <Stack gap="xs" my="xs">
      <Group gap="xs">
        <Badge color={statusColor(data.ingestionStatus)}>
          {data.ingestionStatus}
        </Badge>
        <Text size="xs" c="dimmed">
          Import #{data.id}
        </Text>
      </Group>
      {data.failureReason && (
        <Alert
          color={data.ingestionStatus === "failed" ? "red" : "orange"}
          title="Ingestion details"
        >
          <Text
            size="xs"
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
          >
            {data.failureReason}
          </Text>
        </Alert>
      )}
      <details>
        <summary>Processing history & metadata</summary>
        <Code
          block
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {JSON.stringify(data, null, 2)}
        </Code>
      </details>
    </Stack>
  );
}
export const safeEmailDocument = (html: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><style>body{font-family:Arial,sans-serif;overflow-wrap:anywhere;margin:12px}img{max-width:100%;height:auto}table{max-width:100%}a{pointer-events:none}</style></head><body>${html}</body></html>`;
export default function MessageCard({
  message,
  conversation,
  onError,
  onReply,
  canMarkRead,
  extraContent,
  emptyLabel,
}: {
  message: Message;
  conversation?: string;
  onError: (s: string) => void;
  onReply?: () => void;
  canMarkRead?: boolean;
  extraContent?:ReactNode;
  emptyLabel?:string;
}) {
  const [design, setDesign] = useState(true);
  return (
    <Paper
      p="md"
      radius="md"
      withBorder
      bg={message.direction === "outbound" ? "blue.0" : "white"}
      style={{ maxWidth: "100%", overflowWrap: "anywhere" }}
    >
      <Group justify="space-between" mb="xs">
        <Text size="sm" fw={600}>
          {message.from ??
            (message.direction === "inbound" ? "Customer" : "Team")}
        </Text>
        <Group gap="xs">
          <Text size="xs" c="dimmed">
            {date(message.at)}
          </Text>
          {message.status && (
            <Badge
              size="xs"
              variant="light"
              color={statusColor(message.status)}
            >
              {message.status}
            </Badge>
          )}
        </Group>
      </Group>
      {message.error && <Alert color="red" title="Delivery failed">{message.error}</Alert>}
      {message.processing !== undefined && (
        <ProcessingDetails data={message.processing} />
      )}
      {message.to && (
        <Text size="xs" c="dimmed">
          To: {message.to}
          {message.cc ? ` · Cc: ${message.cc}` : ""}
        </Text>
      )}
      {message.subject && (
        <Text fw={600} my="xs">
          {message.subject}
        </Text>
      )}
      {message.html && (
        <Button
          size="compact-xs"
          variant="subtle"
          my="xs"
          onClick={() => setDesign((v) => !v)}
        >
          {design ? "Plain text" : "Email design"}
        </Button>
      )}
      {message.whatsappTemplate && !message.revoked ? <Stack gap="xs"><Badge variant="light">{message.whatsappTemplate.name}</Badge>{message.whatsappTemplate.preview?.header?.mediaUrl&&<WhatsAppMessagePreview message={{type:message.whatsappTemplate.preview.header.format.toLowerCase() as 'image'|'video'|'document',content:{link:message.whatsappTemplate.preview.header.mediaUrl}}}/>}<Text style={{whiteSpace:'pre-wrap'}}><WhatsAppFormattedText>{message.whatsappTemplate.preview?.body??message.text}</WhatsAppFormattedText></Text><details><summary>Sent template parameters</summary><Code block>{JSON.stringify(message.whatsappTemplate.components,null,2)}</Code></details></Stack> : message.whatsapp && !message.revoked ? <WhatsAppMessagePreview message={message.whatsapp}/> : design && message.html ? (
        <iframe
          title={`Email ${message.id}`}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={safeEmailDocument(message.html)}
          style={{ width: "100%", height: 420, border: 0, background: "white" }}
        />
      ) : (
        <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
          {message.revoked
            ? "Message deleted"
            : message.text ||
              emptyLabel || "No plain-text content. Open Email design to view this message."}
        </Text>
      )}
      {extraContent}
      {onReply&&<Button mt="xs" size="compact-xs" variant="subtle" leftSection={<IconArrowBackUp size={14}/>} onClick={onReply}>Reply to message</Button>}
      {canMarkRead&&conversation&&message.direction==='inbound'&&<Button mt="xs" size="compact-xs" variant="subtle" leftSection={<IconChecks size={14}/>} onClick={()=>void whatsappApi.markRead(conversation,message.providerId).catch(e=>onError(messageError(e)))}>Mark read in WhatsApp</Button>}
      {message.html && (
        <details>
          <summary>HTML source</summary>
          <Code
            block
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
          >
            {message.html}
          </Code>
        </details>
      )}
      {message.headers && (
        <details>
          <summary>Headers</summary>
          <Code block>{JSON.stringify(message.headers, null, 2)}</Code>
        </details>
      )}
      {!!message.attachments?.length && (
        <Group mt="sm">
          {message.attachments.map((a) =>
            conversation ? (
              <Button
                key={a.id}
                size="compact-xs"
                variant="light"
                leftSection={<IconDownload size={14} />}
                onClick={() =>
                  void messageApi
                    .attachment(
                      conversation!,
                      message.providerId,
                      a.id,
                      a.filename,
                    )
                    .catch((e) => onError(messageError(e)))
                }
              >
                {a.filename}
              </Button>
            ) : (
              <Badge
                key={a.id}
                variant="outline"
                title={`${a.contentType} ? ${a.size} bytes`}
              >
                {a.filename}
              </Badge>
            ),
          )}
        </Group>
      )}
    </Paper>
  );
}
