import { useRef } from "react";
import { Select, Stack, Textarea, Group } from "@mantine/core";
import VisualEmailBuilder from "./VisualEmailBuilder";
import type { EmailVariable } from "./EmailRichText";
import {
  editorMode,
  htmlSource,
  parseDesign,
  parseHtml,
  serializeDesign,
  visualPreset,
  type EmailEditorMode,
} from "./emailDesign";
const reactSource = `// @react-email-template-source
const { Html, Head, Body, Container, Heading, Text } = input.components;
return <Html><Head /><Body style={{backgroundColor:'#080708',color:'#fff8f2',fontFamily:'Arial'}}><Container><Heading>Hello {input.context.guestFirstName}</Heading><Text>Your message goes here.</Text></Container></Body></Html>;`;
export default function EmailBodyEditor({
  templateType,
  body,
  onChange,
  variables,
  canEditCode = true,
}: {
  templateType: "plain_text" | "react_email";
  body: string;
  onChange: (type: "plain_text" | "react_email", body: string) => void;
  variables: EmailVariable[];
  canEditCode?: boolean;
}) {
  const mode = editorMode(templateType, body),
    buffers = useRef<Partial<Record<EmailEditorMode, string>>>({}),
    area = useRef<HTMLTextAreaElement>(null),
    cssArea = useRef<HTMLTextAreaElement>(null);
  const change = (next: string) => onChange(templateType, next);
  const insert = (token: string) => {
    const target = area.current;
    if (!target) return;
    const start = target.selectionStart,
      end = target.selectionEnd;
    const html = parseHtml(body);
    const value = html?.html ?? body;
    const next = value.slice(0, start) + token + value.slice(end);
    change(html ? htmlSource(next, html.css) : next);
    requestAnimationFrame(() => {
      target.focus();
      target.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const design = parseDesign(body),
    html = parseHtml(body);
  return (
    <Stack gap="sm">
      <Select
        comboboxProps={{ withinPortal: false }}
        label="Editor"
        value={mode}
        data={[
          { value: "visual", label: "Visual design" },
          { value: "html", label: "Custom HTML / CSS" },
          { value: "plain", label: "Plain text" },
          ...(canEditCode
            ? [{ value: "react", label: "React Email (advanced code)" }]
            : mode === "react"
              ? [{ value: "react", label: "Saved React Email design" }]
              : []),
        ]}
        onChange={(v) => {
          if (!v) return;
          buffers.current[mode] = body;
          const next = v as EmailEditorMode;
          const nextBody =
            buffers.current[next] ??
            (next === "visual"
              ? serializeDesign(visualPreset())
              : next === "html"
                ? htmlSource(
                    "<h1>Hello {{guestFirstName}}</h1>\n<p>Your message goes here.</p>",
                    "body { margin: 0; padding: 24px; background: #080708; color: #fff8f2; font-family: Arial, sans-serif; }\nh1 { color: #ffd438; }",
                  )
                : next === "react"
                  ? reactSource
                  : "Hello {{guestFirstName}},\n\nYour message goes here.");
          onChange(next === "plain" ? "plain_text" : "react_email", nextBody);
        }}
      />
      {mode === "visual" && design ? (
        <VisualEmailBuilder
          key="visual"
          value={design}
          variables={variables}
          onChange={(d) => change(serializeDesign(d))}
        />
      ) : (
        <>
          <Group>
            <Select
              comboboxProps={{ withinPortal: false }}
              aria-label="Insert content variable"
              placeholder="Insert booking variable"
              searchable
              value={null}
              data={variables.map((v) => ({ value: v.key, label: v.label }))}
              onChange={(v) => v && insert(`{{${v}}}`)}
              w={260}
            />
          </Group>
          <Textarea
            ref={area}
            label={
              mode === "html"
                ? "HTML"
                : mode === "react"
                  ? "React Email source"
                  : "Content"
            }
            autosize
            minRows={8}
            maxRows={24}
            styles={
              mode === "html" || mode === "react"
                ? { input: { fontFamily: "monospace" } }
                : undefined
            }
            value={html?.html ?? body}
            readOnly={mode === "react" && !canEditCode}
            onChange={(e) =>
              change(
                html
                  ? htmlSource(e.currentTarget.value, html.css)
                  : e.currentTarget.value,
              )
            }
          />
          {mode === "html" && html && (
            <Textarea
              ref={cssArea}
              label="CSS"
              autosize
              minRows={5}
              maxRows={16}
              styles={{ input: { fontFamily: "monospace" } }}
              value={html.css}
              onChange={(e) =>
                change(htmlSource(html.html, e.currentTarget.value))
              }
            />
          )}
        </>
      )}
    </Stack>
  );
}
