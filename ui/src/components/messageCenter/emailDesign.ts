export const VISUAL_MARKER = "@omnilodge-visual-email:1\n";
export const HTML_MARKER = "@omnilodge-html-email:1\n";
export type RichNode = {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: RichNode[];
};
export type VisualBlock = {
  id: string;
  type:
    | "text"
    | "heading"
    | "image"
    | "button"
    | "columns"
    | "divider"
    | "spacer";
  content: RichNode;
  secondContent: RichNode;
  text: string;
  url: string;
  alt: string;
  align: "left" | "center" | "right";
  font: string;
  fontSize: number;
  color: string;
  background: string;
  padding: number;
  radius: number;
  hidden: boolean;
  hideIfEmpty: string;
};
export type VisualDesign = {
  version: 1;
  background: string;
  surface: string;
  color: string;
  accent: string;
  font: string;
  width: number;
  blocks: VisualBlock[];
};
export type EmailEditorMode = "visual" | "html" | "plain" | "react";
export const fonts = [
  { value: "arial", label: "Arial" },
  { value: "verdana", label: "Verdana" },
  { value: "georgia", label: "Georgia" },
  { value: "trebuchet", label: "Trebuchet MS" },
  { value: "impact", label: "Impact" },
];
export const fontCss: Record<string, string> = {
  arial: "Arial,Helvetica,sans-serif",
  verdana: "Verdana,Geneva,sans-serif",
  georgia: "Georgia,serif",
  trebuchet: '"Trebuchet MS",Arial,sans-serif',
  impact: 'Impact,"Arial Black",Arial,sans-serif',
};
export const richText = (text: string): RichNode => ({
  type: "doc",
  content: text.split("\n").map((line) => ({
    type: "paragraph",
    content: line ? [{ type: "text", text: line }] : [],
  })),
});
export const blockLabels: Record<VisualBlock["type"], string> = {
  heading: "Heading",
  text: "Text",
  image: "Image",
  button: "Button",
  columns: "Two columns",
  divider: "Divider",
  spacer: "Spacer",
};
export const newBlock = (
  type: VisualBlock["type"],
  text = "",
): VisualBlock => ({
  id: crypto.randomUUID(),
  type,
  content: richText(
    text || (type === "heading" ? "Your heading" : "Your text"),
  ),
  secondContent: richText("Second column"),
  text: "View details",
  url: "https://krawlthroughkrakow.com/",
  alt: "",
  align: "center",
  font: "",
  fontSize: type === "heading" ? 36 : 16,
  color: "",
  background: "",
  padding: 12,
  radius: 8,
  hidden: false,
  hideIfEmpty: "",
});
export function visualPreset(preset = "confirmation"): VisualDesign {
  const design: VisualDesign = {
    version: 1,
    background: "#080708",
    surface: "#120e11",
    color: "#fff8f2",
    accent: "#ff168f",
    font: "arial",
    width: 640,
    blocks: [],
  };
  const block = (
    type: VisualBlock["type"],
    text: string,
    patch: Partial<VisualBlock> = {},
  ) => ({ ...newBlock(type, text), ...patch });
  design.blocks =
    preset === "blank"
      ? [block("text", "Hello {{guestFirstName}},\nYour message goes here.")]
      : [
          block("text", "KRAWL THROUGH KRAKOW", {
            color: "#ffd438",
            fontSize: 14,
          }),
          block(
            "text",
            preset === "confirmation"
              ? "BOOKING CONFIRMED"
              : "GOOD DAYS. GREAT NIGHTS.",
            { color: "#ff168f", fontSize: 12 },
          ),
          block(
            "heading",
            preset === "confirmation"
              ? "You're booked, {{guestFirstName}}!"
              : "Something to look forward to",
            { font: "impact", fontSize: 42 },
          ),
          ...(preset === "confirmation"
            ? [
                block("text", "BOOKING REFERENCE\n{{booking_reference}}", {
                  fontSize: 22,
                  color: "#ffd438",
                  background: "#1c1419",
                }),
              ]
            : []),
          block(
            "text",
            preset === "confirmation"
              ? "Your plans, meeting details, and everything you need for the experience are below."
              : "Hi {{guestFirstName}},\nWe have something special planned for you.",
          ),
          block("heading", "{{product_name}}", { fontSize: 26 }),
          block("columns", "{{experience_date}}\n{{experience_time}}", {
            secondContent: richText(
              "{{party_size_total}} guests\n{{total_amount}}",
            ),
            background: "#1c1419",
          }),
          block("text", "YOUR EXTRAS\n{{addons_summary}}", {
            hideIfEmpty: "addons_summary",
          }),
          block("divider", "", { color: "#3d3036" }),
          block("heading", "MEETING POINT", {
            fontSize: 18,
            color: "#ff168f",
            hideIfEmpty: "meeting_point_name",
          }),
          block("text", "{{meeting_point_name}}", {
            hideIfEmpty: "meeting_point_name",
          }),
          block("text", "{{meeting_point_address}}", {
            hideIfEmpty: "meeting_point_address",
          }),
          block("text", "{{meeting_point_instructions}}", {
            color: "#ffd438",
            hideIfEmpty: "meeting_point_instructions",
          }),
          block("image", "", {
            url: "{{meeting_point_photo_url}}",
            alt: "Meeting point",
            hideIfEmpty: "meeting_point_photo_url",
          }),
          block("button", "", {
            text: "GET MAP DIRECTIONS",
            url: "{{meeting_point_map_url}}",
            color: "#080708",
            background: "#ffd438",
            hideIfEmpty: "meeting_point_map_url",
          }),
          block("text", "Krawl Through Krakow\nSEE YOU IN KRAKOW", {
            color: "#ff168f",
            fontSize: 13,
          }),
        ];
  return design;
}
export const serializeDesign = (design: VisualDesign) =>
  VISUAL_MARKER + JSON.stringify(design);
export const parseDesign = (source: string): VisualDesign | null => {
  try {
    return source.startsWith(VISUAL_MARKER)
      ? JSON.parse(source.slice(VISUAL_MARKER.length))
      : null;
  } catch {
    return null;
  }
};
export const parseHtml = (
  source: string,
): { html: string; css: string } | null => {
  try {
    return source.startsWith(HTML_MARKER)
      ? JSON.parse(source.slice(HTML_MARKER.length))
      : null;
  } catch {
    return null;
  }
};
export const htmlSource = (html: string, css: string) =>
  HTML_MARKER + JSON.stringify({ html, css });
export const editorMode = (type: string, source: string): EmailEditorMode =>
  type === "plain_text"
    ? "plain"
    : source.startsWith(VISUAL_MARKER)
      ? "visual"
      : source.startsWith(HTML_MARKER)
        ? "html"
        : "react";
