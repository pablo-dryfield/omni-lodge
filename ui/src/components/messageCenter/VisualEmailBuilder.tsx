import { useRef, useState, type ReactNode } from "react";
import {
  ActionIcon,
  Box,
  Button,
  ColorInput,
  Divider,
  Group,
  NumberInput,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import {
  IconArrowUp,
  IconArrowDown,
  IconCopy,
  IconTrash,
  IconPlus,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconGripVertical,
} from "@tabler/icons-react";
import EmailRichText, { type EmailVariable } from "./EmailRichText";
import {
  blockLabels,
  fonts,
  fontCss,
  newBlock,
  visualPreset,
  type VisualDesign,
  type VisualBlock,
  type RichNode,
} from "./emailDesign";
import classes from "./VisualEmailBuilder.module.css";
function content(n: RichNode): ReactNode {
  if (n.type === "text") {
    let result: ReactNode = n.text;
    for (const m of n.marks ?? [])
      result =
        m.type === "bold" ? (
          <strong>{result}</strong>
        ) : m.type === "italic" ? (
          <em>{result}</em>
        ) : m.type === "underline" ? (
          <u>{result}</u>
        ) : m.type === "strike" ? (
          <s>{result}</s>
        ) : (
          result
        );
    return result;
  }
  if (n.type === "hardBreak") return <br />;
  const children = n.content?.map((v, i) => <span key={i}>{content(v)}</span>);
  return n.type === "paragraph" ? (
    <p style={{ margin: "0 0 10px" }}>{children}</p>
  ) : n.type === "bulletList" ? (
    <ul>{children}</ul>
  ) : n.type === "orderedList" ? (
    <ol>{children}</ol>
  ) : n.type === "listItem" ? (
    <li>{children}</li>
  ) : (
    <>{children}</>
  );
}
export default function VisualEmailBuilder({
  value,
  onChange,
  variables,
}: {
  value: VisualDesign;
  onChange: (value: VisualDesign) => void;
  variables: EmailVariable[];
}) {
  const [selected, setSelected] = useState(value.blocks[0]?.id),
    [addType, setAddType] = useState<VisualBlock["type"]>("text"),
    [revision, setRevision] = useState(0);
  const past = useRef<VisualDesign[]>([]),
    future = useRef<VisualDesign[]>([]),
    dragging = useRef<string | null>(null);
  const commit = (next: VisualDesign) => {
    past.current.push(value);
    if (past.current.length > 50) past.current.shift();
    future.current = [];
    setRevision(revision + 1);
    onChange(next);
  };
  const block = value.blocks.find((b) => b.id === selected),
    index = value.blocks.findIndex((b) => b.id === selected);
  const patch = (p: Partial<VisualBlock>) =>
    commit({
      ...value,
      blocks: value.blocks.map((b) => (b.id === selected ? { ...b, ...p } : b)),
    });
  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= value.blocks.length || from === to) return;
    const blocks = [...value.blocks];
    const [b] = blocks.splice(from, 1);
    blocks.splice(to, 0, b);
    commit({ ...value, blocks });
  };
  return (
    <Stack>
      <Group justify="space-between">
        <Select
          comboboxProps={{ withinPortal: false }}
          aria-label="Starting design"
          placeholder="Starting design"
          value={null}
          data={[
            { value: "confirmation", label: "Confirmation style" },
            { value: "announcement", label: "Announcement" },
            { value: "blank", label: "Blank email" },
          ]}
          onChange={(v) => {
            if (v) {
              const next = visualPreset(v);
              commit(next);
              setSelected(next.blocks[0].id);
            }
          }}
        />
        <Group gap="xs">
          <ActionIcon
            aria-label="Undo design"
            variant="light"
            disabled={!past.current.length}
            onClick={() => {
              const previous = past.current.pop();
              if (previous) {
                future.current.push(value);
                onChange(previous);
                setRevision(revision + 1);
              }
            }}
          >
            <IconArrowBackUp size={18} />
          </ActionIcon>
          <ActionIcon
            aria-label="Redo design"
            variant="light"
            disabled={!future.current.length}
            onClick={() => {
              const next = future.current.pop();
              if (next) {
                past.current.push(value);
                onChange(next);
                setRevision(revision + 1);
              }
            }}
          >
            <IconArrowForwardUp size={18} />
          </ActionIcon>
        </Group>
      </Group>
      <div className={classes.layout}>
        <Box className={classes.canvas} bg={value.background}>
          <div
            style={{
              maxWidth: value.width,
              margin: "0 auto",
              background: value.surface,
              color: value.color,
              fontFamily: fontCss[value.font],
              padding: 12,
            }}
          >
            {value.blocks.map((b, i) => (
              <div
                key={b.id}
                className={classes.section}
                data-selected={b.id === selected}
                onClick={() => setSelected(b.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  move(
                    value.blocks.findIndex((x) => x.id === dragging.current),
                    i,
                  );
                  dragging.current = null;
                }}
                style={{
                  padding: b.padding,
                  background:
                    b.type === "button" ? undefined : b.background || undefined,
                  color: b.color || value.color,
                  fontSize: b.fontSize,
                  fontFamily: fontCss[b.font || value.font],
                  textAlign: b.align,
                  borderRadius: b.radius,
                  opacity: b.hidden ? 0.4 : 1,
                  overflowWrap: "anywhere",
                }}
              >
                <Group
                  justify="space-between"
                  gap={4}
                  mb={6}
                  style={{ fontSize: 12, color: "#868e96" }}
                >
                  <Group gap={4}>
                    <span
                      draggable
                      onDragStart={(e) => {
                        dragging.current = b.id;
                        e.dataTransfer.setData("text/plain", b.id);
                      }}
                      aria-label={`Drag section ${i + 1}`}
                    >
                      <IconGripVertical size={16} />
                    </span>
                    <Text size="xs">
                      {blockLabels[b.type]} {b.hidden ? "· hidden" : ""}
                    </Text>
                  </Group>
                  <Group gap={3}>
                    <ActionIcon
                      size="xs"
                      variant="light"
                      aria-label={`Move section ${i + 1} up`}
                      disabled={i === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        move(i, i - 1);
                      }}
                    >
                      <IconArrowUp size={13} />
                    </ActionIcon>
                    <ActionIcon
                      size="xs"
                      variant="light"
                      aria-label={`Move section ${i + 1} down`}
                      disabled={i === value.blocks.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        move(i, i + 1);
                      }}
                    >
                      <IconArrowDown size={13} />
                    </ActionIcon>
                  </Group>
                </Group>
                {(b.type === "text" || b.type === "heading") &&
                  (b.id === selected ? (
                    <EmailRichText
                      key={b.id}
                      label="Section text"
                      value={b.content}
                      variables={variables}
                      onChange={(v) => patch({ content: v })}
                    />
                  ) : (
                    content(b.content)
                  ))}
                {b.type === "columns" &&
                  (b.id === selected ? (
                    <div className={classes.columns}>
                      <EmailRichText
                        label="Left column text"
                        value={b.content}
                        variables={variables}
                        onChange={(v) => patch({ content: v })}
                      />
                      <EmailRichText
                        label="Right column text"
                        value={b.secondContent}
                        variables={variables}
                        onChange={(v) => patch({ secondContent: v })}
                      />
                    </div>
                  ) : (
                    <div className={classes.columns}>
                      <div>{content(b.content)}</div>
                      <div>{content(b.secondContent)}</div>
                    </div>
                  ))}
                {b.type === "image" &&
                  (b.url && !b.url.includes("{{") ? (
                    <img
                      src={b.url}
                      alt={b.alt}
                      style={{
                        maxWidth: "100%",
                        height: "auto",
                        borderRadius: b.radius,
                      }}
                    />
                  ) : (
                    <Paper withBorder p="xl">
                      <Text c="dimmed" size="sm">
                        {b.alt || "Image"}
                        {b.url.includes("{{") ? ` · ${b.url}` : ""}
                      </Text>
                    </Paper>
                  ))}
                {b.type === "button" && (
                  <span
                    style={{
                      display: "inline-block",
                      background: b.background || value.accent,
                      color: b.color || "#080708",
                      padding: "14px 24px",
                      borderRadius: b.radius,
                      fontWeight: 800,
                    }}
                  >
                    {b.text}
                  </span>
                )}
                {b.type === "divider" && (
                  <hr
                    style={{
                      border: 0,
                      borderTop: `1px solid ${b.color || value.accent}`,
                    }}
                  />
                )}
                {b.type === "spacer" && <div style={{ height: b.padding }} />}
              </div>
            ))}
          </div>
          <Group justify="center" mt="sm">
            <Select
              comboboxProps={{ withinPortal: false }}
              aria-label="New section type"
              data={Object.entries(blockLabels).map(([v, label]) => ({
                value: v,
                label,
              }))}
              value={addType}
              onChange={(v) => setAddType(v as VisualBlock["type"])}
              w={150}
            />
            <Button
              leftSection={<IconPlus size={16} />}
              disabled={value.blocks.length >= 40}
              onClick={() => {
                const b = newBlock(addType);
                const blocks = [...value.blocks];
                blocks.splice(index + 1, 0, b);
                commit({ ...value, blocks });
                setSelected(b.id);
              }}
            >
              Section
            </Button>
          </Group>
        </Box>
        <Stack className={classes.properties} gap="sm">
          <Paper p="sm" withBorder>
            <Stack gap="xs">
              <Text fw={700}>Email style</Text>
              <Select
                comboboxProps={{ withinPortal: false }}
                label="Font"
                data={fonts}
                value={value.font}
                onChange={(v) => v && commit({ ...value, font: v })}
              />
              <NumberInput
                label="Email width"
                value={value.width}
                min={320}
                max={800}
                onChange={(v) =>
                  typeof v === "number" && commit({ ...value, width: v })
                }
              />
              {(
                [
                  ["background", "Page background"],
                  ["surface", "Email background"],
                  ["color", "Text colour"],
                  ["accent", "Accent colour"],
                ] as const
              ).map(([key, label]) => (
                <ColorInput
                  key={key}
                  label={label}
                  format="hex"
                  value={value[key]}
                  onChange={(v) => commit({ ...value, [key]: v })}
                />
              ))}
            </Stack>
          </Paper>
          {block && (
            <Paper p="sm" withBorder>
              <Stack gap="xs">
                <Group justify="space-between">
                  <Text fw={700}>{blockLabels[block.type]} settings</Text>
                  <Group gap={3}>
                    <Tooltip label="Duplicate section">
                      <ActionIcon
                        aria-label="Duplicate section"
                        variant="light"
                        disabled={value.blocks.length >= 40}
                        onClick={() => {
                          const copy = { ...block, id: crypto.randomUUID() };
                          const blocks = [...value.blocks];
                          blocks.splice(index + 1, 0, copy);
                          commit({ ...value, blocks });
                          setSelected(copy.id);
                        }}
                      >
                        <IconCopy size={16} />
                      </ActionIcon>
                    </Tooltip>
                    <ActionIcon
                      aria-label="Delete section"
                      color="red"
                      variant="light"
                      disabled={value.blocks.length <= 1}
                      onClick={() => {
                        commit({
                          ...value,
                          blocks: value.blocks.filter((b) => b.id !== selected),
                        });
                        setSelected(
                          value.blocks[index === 0 ? 1 : index - 1].id,
                        );
                      }}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Group>
                </Group>
                <Switch
                  label="Visible"
                  checked={!block.hidden}
                  onChange={(e) => patch({ hidden: !e.currentTarget.checked })}
                />
                <Select
                  comboboxProps={{ withinPortal: false }}
                  label="Show when variable is available"
                  clearable
                  searchable
                  data={variables.map((v) => ({
                    value: v.key,
                    label: v.label,
                  }))}
                  value={block.hideIfEmpty || null}
                  onChange={(v) => patch({ hideIfEmpty: v || "" })}
                />
                {(block.type === "button" || block.type === "image") && (
                  <>
                    <TextInput
                      label={
                        block.type === "image" ? "Image URL" : "Button URL"
                      }
                      value={block.url}
                      onChange={(e) => patch({ url: e.currentTarget.value })}
                    />
                    <Select
                      comboboxProps={{ withinPortal: false }}
                      aria-label="Insert variable in URL"
                      placeholder="Insert URL variable"
                      searchable
                      value={null}
                      data={variables.map((v) => ({
                        value: v.key,
                        label: v.label,
                      }))}
                      onChange={(v) => v && patch({ url: `{{${v}}}` })}
                    />
                    <TextInput
                      label={
                        block.type === "image"
                          ? "Image description"
                          : "Button text"
                      }
                      value={block.type === "image" ? block.alt : block.text}
                      onChange={(e) =>
                        patch(
                          block.type === "image"
                            ? { alt: e.currentTarget.value }
                            : { text: e.currentTarget.value },
                        )
                      }
                    />
                  </>
                )}
                <Select
                  comboboxProps={{ withinPortal: false }}
                  label="Alignment"
                  data={["left", "center", "right"]}
                  value={block.align}
                  onChange={(v) => patch({ align: v as VisualBlock["align"] })}
                />
                <Select
                  comboboxProps={{ withinPortal: false }}
                  label="Section font"
                  data={[{ value: "", label: "Email font" }, ...fonts]}
                  value={block.font}
                  onChange={(v) => patch({ font: v || "" })}
                />
                <NumberInput
                  label="Font size"
                  min={10}
                  max={72}
                  value={block.fontSize}
                  onChange={(v) =>
                    typeof v === "number" && patch({ fontSize: v })
                  }
                />
                <ColorInput
                  label="Section text colour"
                  value={block.color}
                  placeholder="Email text colour"
                  format="hex"
                  onChange={(v) => patch({ color: v })}
                />
                <ColorInput
                  label={
                    block.type === "button"
                      ? "Button background"
                      : "Section background"
                  }
                  value={block.background}
                  placeholder="Transparent"
                  format="hex"
                  onChange={(v) => patch({ background: v })}
                />
                <NumberInput
                  label="Padding"
                  min={0}
                  max={64}
                  value={block.padding}
                  onChange={(v) =>
                    typeof v === "number" && patch({ padding: v })
                  }
                />
                <NumberInput
                  label="Corner radius"
                  min={0}
                  max={32}
                  value={block.radius}
                  onChange={(v) =>
                    typeof v === "number" && patch({ radius: v })
                  }
                />
              </Stack>
            </Paper>
          )}
          <Divider />
        </Stack>
      </div>
    </Stack>
  );
}
