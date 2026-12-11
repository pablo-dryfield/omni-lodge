import HttpError from "../../errors/HttpError.js";

// A versioned, declarative body format within the existing React Email template store.
// This format never evaluates JavaScript or accepts raw HTML.
export const VISUAL_EMAIL_MARKER = "@omnilodge-visual-email:1\n";
export const isVisualEmail = (body: string) =>
  body.startsWith(VISUAL_EMAIL_MARKER);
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
export type VisualEmail = {
  version: 1;
  background: string;
  surface: string;
  color: string;
  accent: string;
  font: string;
  width: number;
  blocks: VisualBlock[];
};
export const EMAIL_FONTS: Record<string, string> = {
  arial: "Arial,Helvetica,sans-serif",
  verdana: "Verdana,Geneva,sans-serif",
  georgia: "Georgia,serif",
  trebuchet: '"Trebuchet MS",Arial,sans-serif',
  impact: 'Impact,"Arial Black",Arial,sans-serif',
};
const fail = (message: string): never => {
  throw new HttpError(400, message);
};
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : fail("Invalid visual email design.");
const text = (v: unknown, max = 20000) =>
  typeof v === "string" && v.length <= max && !v.includes("\0")
    ? v
    : fail("Email content is invalid or too long.");
const number = (v: unknown, min: number, max: number) =>
  Number.isSafeInteger(v) && Number(v) >= min && Number(v) <= max
    ? Number(v)
    : fail("Invalid email size or spacing.");
const color = (v: unknown, optional = false) =>
  v === "" && optional
    ? ""
    : typeof v === "string" && /^#[\da-f]{6}$/i.test(v)
      ? v
      : fail("Choose a six-digit email colour.");
const font = (v: unknown, optional = false) =>
  v === "" && optional
    ? ""
    : typeof v === "string" && Object.hasOwn(EMAIL_FONTS, v)
      ? v
      : fail("Choose a supported email font.");
const boolean = (v: unknown) =>
  typeof v === "boolean" ? v : fail("Invalid section visibility.");
let nodeBudget = 0;
function rich(raw: unknown, depth = 0): RichNode {
  if (depth > 12 || ++nodeBudget > 4000)
    return fail("Email content is too complex.");
  const n = object(raw),
    type = String(n.type);
  if (
    ![
      "doc",
      "paragraph",
      "text",
      "hardBreak",
      "bulletList",
      "orderedList",
      "listItem",
      "heading",
      "blockquote",
    ].includes(type)
  )
    return fail("Unsupported rich text content.");
  const result: RichNode = { type };
  if (type === "text") result.text = text(n.text);
  if (n.attrs) {
    const a = object(n.attrs);
    result.attrs = {};
    if (type === "heading") result.attrs.level = number(a.level, 1, 3);
  }
  if (n.marks) {
    if (!Array.isArray(n.marks) || n.marks.length > 8)
      return fail("Invalid text formatting.");
    result.marks = n.marks.map((m) => {
      const mark = object(m),
        mt = String(mark.type);
      if (
        ![
          "bold",
          "italic",
          "underline",
          "strike",
          "link",
          "textStyle",
        ].includes(mt)
      )
        return fail("Unsupported text formatting.");
      const attrs: Record<string, unknown> = {};
      if (mt === "link") {
        const a = object(mark.attrs);
        attrs.href = text(a.href, 2000);
        validateUrlTemplate(String(attrs.href));
      }
      if (mt === "textStyle") {
        const a = object(mark.attrs);
        if (a.color) attrs.color = color(a.color);
        if (a.fontSize)
          attrs.fontSize = number(
            Number(String(a.fontSize).replace(/px$/, "")),
            10,
            72,
          );
        if (a.fontFamily) attrs.fontFamily = font(a.fontFamily);
      }
      return { type: mt, attrs };
    });
  }
  if (n.content) {
    if (!Array.isArray(n.content) || n.content.length > 1000)
      return fail("Invalid rich text sections.");
    result.content = n.content.map((v) => rich(v, depth + 1));
  }
  return result;
}
const TOKEN = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
export function visualTokens(value: string): string[] {
  const tokens = [...value.matchAll(TOKEN)].map((m) => m[1]);
  if (value.replace(TOKEN, "").includes("{{"))
    fail("Use variables such as {{guestFirstName}}.");
  return [...new Set(tokens)];
}
export function validateUrlTemplate(value: string): void {
  visualTokens(value);
  if (value && !value.includes("{{")) safeUrl(value);
}
export function parseVisualEmail(source: string): VisualEmail {
  if (source.length > 100000 || !isVisualEmail(source))
    return fail("Invalid visual email body.");
  let value: unknown;
  try {
    value = JSON.parse(source.slice(VISUAL_EMAIL_MARKER.length));
  } catch {
    return fail("The visual email design could not be read.");
  }
  const d = object(value);
  if (
    d.version !== 1 ||
    !Array.isArray(d.blocks) ||
    d.blocks.length < 1 ||
    d.blocks.length > 40
  )
    return fail("Use between 1 and 40 email sections.");
  const ids = new Set<string>();
  nodeBudget = 0;
  const blocks = d.blocks.map((raw) => {
    const b = object(raw),
      id = text(b.id, 80),
      type = String(b.type) as VisualBlock["type"];
    if (!id || ids.has(id))
      return fail("Email section identifiers must be unique.");
    ids.add(id);
    if (
      ![
        "text",
        "heading",
        "image",
        "button",
        "columns",
        "divider",
        "spacer",
      ].includes(type)
    )
      return fail("Unsupported email section.");
    const align = b.align;
    if (!["left", "center", "right"].includes(String(align)))
      return fail("Choose a section alignment.");
    const block: VisualBlock = {
      id,
      type,
      content: rich(b.content),
      secondContent: rich(b.secondContent),
      text: text(b.text),
      url: text(b.url, 2000),
      alt: text(b.alt, 500),
      align: align as VisualBlock["align"],
      font: font(b.font, true),
      fontSize: number(b.fontSize, 10, 72),
      color: color(b.color, true),
      background: color(b.background, true),
      padding: number(b.padding, 0, 64),
      radius: number(b.radius, 0, 32),
      hidden: boolean(b.hidden),
      hideIfEmpty: text(b.hideIfEmpty, 80),
    };
    if (block.hideIfEmpty && !/^[a-zA-Z0-9_.-]+$/.test(block.hideIfEmpty))
      return fail("Choose a variable for conditional visibility.");
    if (type === "image" || type === "button") validateUrlTemplate(block.url);
    for (const s of [
      JSON.stringify(block.content),
      JSON.stringify(block.secondContent),
      block.text,
      block.url,
      block.alt,
    ])
      visualTokens(s);
    return block;
  });
  return {
    version: 1,
    background: color(d.background),
    surface: color(d.surface),
    color: color(d.color),
    accent: color(d.accent),
    font: font(d.font),
    width: number(d.width, 320, 800),
    blocks,
  };
}
export const escapeEmailHtml = (v: unknown): string =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
function safeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (
      ["https:", "http:", "mailto:", "tel:"].includes(u.protocol) &&
      !u.username &&
      !u.password
    )
      return u.toString();
  } catch {}
  return fail("Use an https, http, email or telephone link.");
}
const scalar = (value: unknown) =>
  Array.isArray(value)
    ? value.join(", ")
    : value instanceof Date
      ? value.toISOString()
      : String(value ?? "");
export function renderVisualEmail(
  source: string,
  context: Record<string, unknown>,
  subject: string,
) {
  const d = parseVisualEmail(source),
    plain: string[] = [];
  const fill = (s: string) => {
    visualTokens(s);
    return s.replace(TOKEN, (_, key: string) => {
      const v = context[key];
      if (v === null || v === undefined || v === "")
        throw new HttpError(409, `Missing template variables: ${key}.`);
      return scalar(v);
    });
  };
  const richHtml = (n: RichNode): string => {
    if (n.type === "text") {
      const value = fill(n.text ?? "");
      plain.push(value);
      let html = escapeEmailHtml(value);
      for (const m of n.marks ?? []) {
        if (m.type === "bold") html = `<strong>${html}</strong>`;
        else if (m.type === "italic") html = `<em>${html}</em>`;
        else if (m.type === "underline") html = `<u>${html}</u>`;
        else if (m.type === "strike") html = `<s>${html}</s>`;
        else if (m.type === "link")
          html = `<a href="${escapeEmailHtml(safeUrl(fill(String(m.attrs?.href ?? ""))))}" style="color:inherit;text-decoration:underline">${html}</a>`;
        else if (m.type === "textStyle") {
          const a = m.attrs ?? {};
          html = `<span style="${a.color ? `color:${a.color};` : ""}${a.fontSize ? `font-size:${a.fontSize}px;` : ""}${a.fontFamily ? `font-family:${escapeEmailHtml(EMAIL_FONTS[String(a.fontFamily)])};` : ""}">${html}</span>`;
        }
      }
      return html;
    }
    if (n.type === "hardBreak") {
      plain.push("\n");
      return "<br />";
    }
    const body = (n.content ?? []).map(richHtml).join("");
    if (n.type === "doc") return body;
    const tag = (
      {
        paragraph: "p",
        bulletList: "ul",
        orderedList: "ol",
        listItem: "li",
        blockquote: "blockquote",
        heading: `h${n.attrs?.level ?? 2}`,
      } as Record<string, string>
    )[n.type];
    plain.push("\n");
    return `<${tag} style="margin:0 0 12px;line-height:1.6">${body}</${tag}>`;
  };
  const htmlBlocks = d.blocks
    .filter((b) => !b.hidden && (!b.hideIfEmpty || !!context[b.hideIfEmpty]))
    .map((b) => {
      const style = `padding:${b.padding}px;text-align:${b.align};font-family:${escapeEmailHtml(EMAIL_FONTS[b.font || d.font])};font-size:${b.fontSize}px;color:${b.color || d.color};${b.background && b.type !== "button" ? `background-color:${b.background};` : ""}border-radius:${b.radius}px;overflow-wrap:anywhere;`;
      let html = "";
      if (b.type === "text" || b.type === "heading")
        html =
          b.type === "heading"
            ? `<h1 style="margin:0;line-height:1.15;font-size:inherit">${richHtml(b.content)}</h1>`
            : richHtml(b.content);
      else if (b.type === "columns")
        html = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td class="email-column" width="50%" style="padding:8px;vertical-align:top">${richHtml(b.content)}</td><td class="email-column" width="50%" style="padding:8px;vertical-align:top">${richHtml(b.secondContent)}</td></tr></table>`;
      else if (b.type === "button") {
        const label = fill(b.text),
          href = safeUrl(fill(b.url));
        plain.push(`${label}: ${href}\n`);
        html = `<a href="${escapeEmailHtml(href)}" style="display:inline-block;background:${b.background || d.accent};color:${b.color || "#080708"};padding:14px 24px;border-radius:${b.radius}px;font-weight:800;text-decoration:none;line-height:1.4">${escapeEmailHtml(label)}</a>`;
      } else if (b.type === "image") {
        const src = safeUrl(fill(b.url));
        if (!/^https?:/.test(src))
          return fail("Images must use an https or http URL.");
        const alt = fill(b.alt);
        plain.push(alt ? `${alt}: ${src}\n` : `${src}\n`);
        html = `<img src="${escapeEmailHtml(src)}" alt="${escapeEmailHtml(alt)}" width="${d.width - b.padding * 2 - 48}" style="display:block;max-width:100%;width:100%;height:auto;border-radius:${b.radius}px" />`;
      } else if (b.type === "divider")
        html = `<hr style="border:0;border-top:1px solid ${b.color || d.accent};margin:0" />`;
      else
        html = `<div style="height:${b.padding}px;line-height:${b.padding}px">&#8203;</div>`;
      return `<tr><td style="${style}">${html}</td></tr>`;
    })
    .join("");
  return {
    htmlBody: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1" /><meta charset="UTF-8" /><title>${escapeEmailHtml(subject)}</title><style>@media only screen and (max-width:480px){.email-column{display:block!important;width:100%!important;box-sizing:border-box!important}.email-shell{padding:16px!important}}</style></head><body style="margin:0;background:${d.background};color:${d.color}"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${d.background}"><tr><td align="center" style="padding:24px 8px"><table role="presentation" width="${d.width}" cellspacing="0" cellpadding="0" style="width:100%;max-width:${d.width}px;background:${d.surface};font-family:${escapeEmailHtml(EMAIL_FONTS[d.font])};color:${d.color}"><tr><td class="email-shell" style="padding:24px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${htmlBlocks}</table></td></tr></table></td></tr></table></body></html>`,
    textBody: plain
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
}
