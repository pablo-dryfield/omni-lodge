import { useState } from "react";
import {
  Badge,
  Box,
  Code,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Text,
} from "@mantine/core";
import type { RenderedPreview } from "../../api/messageAutomations";
export const templatePreviewDocument = (html: string, qr?: RenderedPreview["bookingQrAttachment"]) => {
  if (qr && /^booking-qr-[1-9]\d*@omnilodge$/.test(qr.contentId)
    && qr.contentBase64.length <= 2000000 && /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(qr.contentBase64)) {
    html = html.split(`cid:${qr.contentId}`).join(`data:image/png;base64,${qr.contentBase64}`);
  }
  const guard = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><style>html,body{overflow-wrap:anywhere}body{margin:0}img{max-width:100%;height:auto}a{pointer-events:none}</style>`;
  return /<head[\s>]/i.test(html)
    ? html.replace(/<head([^>]*)>/i, `<head$1>${guard}`)
    : `<!doctype html><html><head>${guard}</head><body>${html}</body></html>`;
};
export default function EmailPreview({ value }: { value: RenderedPreview }) {
  const [width, setWidth] = useState("desktop"),
    [view, setView] = useState("design");
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text fw={700}>{value.subject}</Text>
        <Badge variant="light">
          {value.sample ? "Sample data" : "Booking preview"}
        </Badge>
      </Group>
      <Group justify="space-between">
        <SegmentedControl
          aria-label="Preview content"
          value={view}
          onChange={setView}
          data={[
            { value: "design", label: "Email preview" },
            { value: "text", label: "Plain text" },
            { value: "source", label: "Rendered HTML" },
          ]}
        />
        <SegmentedControl
          aria-label="Preview device"
          value={width}
          onChange={setWidth}
          data={[
            { value: "desktop", label: "Desktop" },
            { value: "mobile", label: "Mobile" },
          ]}
        />
      </Group>
      {view === "source" ? (
        <Code
          block
          style={{
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            maxHeight: 500,
            overflowY: "auto",
          }}
        >
          {value.htmlBody ?? value.textBody}
        </Code>
      ) : view === "text" || !value.htmlBody ? (
        <Paper withBorder p="md">
          <Text style={{ whiteSpace: "pre-wrap" }}>{value.textBody}</Text>
        </Paper>
      ) : (
        <Box bg="gray.1" p="xs" style={{ minWidth: 0 }}>
          <iframe
            title="Email template preview"
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={templatePreviewDocument(value.htmlBody, value.bookingQrAttachment)}
            style={{
              display: "block",
              width: width === "mobile" ? 390 : "100%",
              maxWidth: "100%",
              height: 600,
              border: 0,
              margin: "0 auto",
            }}
          />
        </Box>
      )}
    </Stack>
  );
}
