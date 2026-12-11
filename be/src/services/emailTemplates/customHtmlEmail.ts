import { Parser } from "htmlparser2";
import sanitizeHtml from "sanitize-html";
import HttpError from "../../errors/HttpError.js";
import { escapeEmailHtml, visualTokens } from "./visualEmail.js";
export const CUSTOM_HTML_MARKER = "@omnilodge-html-email:1\n";
export const isCustomHtmlEmail = (source: string) =>
  source.startsWith(CUSTOM_HTML_MARKER);
export function parseCustomHtmlEmail(source: string): {
  html: string;
  css: string;
} {
  let value: unknown;
  try {
    value = JSON.parse(source.slice(CUSTOM_HTML_MARKER.length));
  } catch {
    throw new HttpError(400, "The HTML email could not be read.");
  }
  const d = value as { html?: unknown; css?: unknown };
  if (
    !isCustomHtmlEmail(source) ||
    !d ||
    typeof d.html !== "string" ||
    typeof d.css !== "string" ||
    source.length > 100000 ||
    d.css.length > 16000
  )
    throw new HttpError(
      400,
      "Use HTML content and up to 16,000 characters of CSS.",
    );
  visualTokens(d.html);
  if (d.css.includes("{{"))
    throw new HttpError(
      400,
      "Insert booking variables in HTML, rather than CSS.",
    );
  return { html: d.html, css: d.css };
}
const css = (value: string) =>
  value
    .replace(/@import\s[^;]+;?/gi, "")
    .replace(/@font-face\s*\{[^}]*\}/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/(?:-moz-binding|behavior)\s*:[^;}]+;?/gi, "")
    .replace(
      /url\(\s*(['"]?)\s*(?:javascript|vbscript|data)\s*:[^)]*\)/gi,
      "none",
    );
export function renderCustomHtmlEmail(
  source: string,
  context: Record<string, unknown>,
  subject: string,
) {
  const d = parseCustomHtmlEmail(source);
  const body = d.html.replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
    (_, key: string) => {
      const v = context[key];
      if (v === null || v === undefined || v === "")
        throw new HttpError(409, `Missing template variables: ${key}.`);
      return escapeEmailHtml(Array.isArray(v) ? v.join(", ") : v);
    },
  );
  const safe = sanitizeEmailMarkup(body);
  const chunks: string[] = [];
  const parser = new Parser(
    { ontext: (value) => chunks.push(value) },
    { decodeEntities: true },
  );
  parser.write(
    safe
      .replace(/<head[\s\S]*?<\/head>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n"),
  );
  parser.end();
  const textBody = chunks
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const styles = `<style>${css(d.css).replace(/<\/style/gi, "")}</style>`;
  const htmlBody = /<html[\s>]/i.test(safe)
    ? safe.includes("</head>")
      ? safe.replace("</head>", styles + "</head>")
      : safe.replace(/<html([^>]*)>/i, `<html$1><head>${styles}</head>`)
    : `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeEmailHtml(subject)}</title>${styles}</head><body>${safe}</body></html>`;
  return { htmlBody, textBody };
}

export function sanitizeEmailMarkup(body: string): string {
  const clean = sanitizeHtml(body, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      "html",
      "head",
      "body",
      "title",
      "style",
      "img",
      "font",
      "center",
      "meta",
    ],
    allowedAttributes: {
      "*": [
        "style",
        "class",
        "id",
        "align",
        "width",
        "height",
        "bgcolor",
        "valign",
        "border",
        "cellpadding",
        "cellspacing",
        "role",
        "dir",
        "lang",
        "title",
      ],
      a: ["href", "target", "rel", "name"],
      meta: ["name", "content", "charset"],
      img: ["src", "alt", "width", "height", "style"],
      font: ["color", "face", "size"],
    },
    allowedSchemes: ["https", "http", "mailto", "tel", "cid"],
    allowProtocolRelative: false,
    allowVulnerableTags: true,
    parseStyleAttributes: false,
    transformTags: {
      "*": (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          ...(attribs.style ? { style: css(attribs.style) } : {}),
        },
      }),
      style: (_tagName, attribs) => ({ tagName: "style", attribs }),
    },
    nonTextTags: ["script", "textarea", "option", "iframe", "object", "embed"],
  });
  return clean.replace(
    /<style([^>]*)>([\s\S]*?)<\/style>/gi,
    (_, attrs: string, value: string) => `<style${attrs}>${css(value)}</style>`,
  );
}
