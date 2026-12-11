import { useEffect, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { ActionIcon, Group, Select, TextInput, Tooltip } from "@mantine/core";
import {
  IconBold,
  IconItalic,
  IconUnderline,
  IconList,
  IconListNumbers,
  IconLink,
  IconArrowBackUp,
  IconArrowForwardUp,
} from "@tabler/icons-react";
import type { RichNode } from "./emailDesign";
export type EmailVariable = { key: string; label: string };
export default function EmailRichText({
  value,
  onChange,
  variables,
  label,
}: {
  value: RichNode;
  onChange: (value: RichNode) => void;
  variables: EmailVariable[];
  label: string;
}) {
  const [href, setHref] = useState("");
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        code: false,
        codeBlock: false,
        horizontalRule: false,
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false },
      }),
    ],
    content: value,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": label,
        class: "email-rich-text",
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getJSON() as RichNode),
  });
  useEffect(() => {
    if (editor && JSON.stringify(editor.getJSON()) !== JSON.stringify(value))
      editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);
  if (!editor) return null;
  const tools = [
    ["Bold", IconBold, () => editor.chain().focus().toggleBold().run(), "bold"],
    [
      "Italic",
      IconItalic,
      () => editor.chain().focus().toggleItalic().run(),
      "italic",
    ],
    [
      "Underline",
      IconUnderline,
      () => editor.chain().focus().toggleUnderline().run(),
      "underline",
    ],
    [
      "Bullet list",
      IconList,
      () => editor.chain().focus().toggleBulletList().run(),
      "bulletList",
    ],
    [
      "Numbered list",
      IconListNumbers,
      () => editor.chain().focus().toggleOrderedList().run(),
      "orderedList",
    ],
    [
      "Undo text",
      IconArrowBackUp,
      () => editor.chain().focus().undo().run(),
      "",
    ],
    [
      "Redo text",
      IconArrowForwardUp,
      () => editor.chain().focus().redo().run(),
      "",
    ],
  ] as const;
  return (
    <div>
      <Group gap={3} mb="xs">
        {tools.map(([name, Icon, action, active]) => (
          <Tooltip key={name} label={name}>
            <ActionIcon
              aria-label={name}
              variant={active && editor.isActive(active) ? "filled" : "subtle"}
              onMouseDown={(e) => e.preventDefault()}
              onClick={action}
            >
              <Icon size={16} />
            </ActionIcon>
          </Tooltip>
        ))}
        <Select
          comboboxProps={{ withinPortal: false }}
          aria-label={`Insert variable in ${label}`}
          placeholder="Insert variable"
          searchable
          clearable
          value={null}
          data={variables.map((v) => ({ value: v.key, label: v.label }))}
          onChange={(v) =>
            v && editor.chain().focus().insertContent(`{{${v}}}`).run()
          }
          w={190}
        />
      </Group>
      <EditorContent editor={editor} />
      <Group gap="xs" mt="xs">
        <TextInput
          aria-label={`Link URL in ${label}`}
          placeholder="https://..."
          value={href}
          onChange={(e) => setHref(e.currentTarget.value)}
          flex={1}
        />
        <ActionIcon
          aria-label={`Insert link in ${label}`}
          disabled={!href.trim()}
          onClick={() => {
            editor
              .chain()
              .focus()
              .extendMarkRange("link")
              .setLink({ href })
              .run();
            setHref("");
          }}
        >
          <IconLink size={16} />
        </ActionIcon>
      </Group>
    </div>
  );
}
