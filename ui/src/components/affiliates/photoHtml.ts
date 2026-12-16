function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function secureUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? escapeHtml(url.href) : "";
  } catch {
    return "";
  }
}

export function photoHtml({ src, alt, caption, href, width, height }: {
  src: string; alt: string; caption: string; href?: string; width: number; height: number;
}) {
  const image = secureUrl(src);
  const target = href && secureUrl(href);
  if (!image || !alt.trim() || (href && !target)) return "";
  const size = Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0
    ? ` width="${width}" height="${height}"` : "";
  const img = `<img src="${image}" alt="${escapeHtml(alt.trim())}"${size} loading="lazy" decoding="async" style="display:block;max-width:100%;height:auto">`;
  const content = target ? `<a href="${target}">${img}</a>` : img;
  return caption.trim()
    ? `<figure style="margin:0">\n  ${content}\n  <figcaption>${escapeHtml(caption.trim())}</figcaption>\n</figure>`
    : content;
}
