import { fetchPhoto, type AffiliatePhoto, type PhotoRequest } from "../../api/affiliatePhotos";

function saveFile(file: Blob, name: string) {
  const href = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 30000);
}

export async function downloadGallery(
  request: PhotoRequest, label: string, photos: AffiliatePhoto[], signal: AbortSignal,
  onProgress: (completed: number) => void, index?: number,
) {
  const stem = label.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-|-$/g, "") || "photos";
  const name = (i: number) => `${stem}-${String(i + 1).padStart(2, "0")}.jpg`;
  if (index !== undefined) {
    const photo = await fetchPhoto(request, photos[index].id, signal);
    if (!signal.aborted) saveFile(photo, name(index));
    return;
  }
  // Serialize downloads to keep image conversion and bandwidth bounded.
  // JPEGs are already compressed, so the ZIP only needs to store them.
  const { zipSync } = await import("fflate");
  const files: Record<string, Uint8Array> = {};
  let bytes = 0;
  for (const [i, photo] of photos.entries()) {
    if (signal.aborted) return;
    const blob = await fetchPhoto(request, photo.id, signal);
    bytes += blob.size;
    if (bytes > 80 * 1024 * 1024) throw new Error("Gallery too large");
    files[name(i)] = new Uint8Array(await blob.arrayBuffer());
    if (!signal.aborted) onProgress(i + 1);
  }
  if (!signal.aborted) {
    const zip = zipSync(files, { level: 0 });
    saveFile(new Blob([zip], { type: "application/zip" }), stem + ".zip");
  }
}
