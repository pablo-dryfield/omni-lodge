export type BookingMeetingPoint = {
  name: string;
  address: string;
  instructions: string;
  mapUrl: string;
  photoUrl: string;
};
export function productBookingMeetingPoint(
  config: unknown,
): BookingMeetingPoint | null {
  if (!config || typeof config !== "object") return null;
  const content = (
      config as { content?: { meetingPoint?: Record<string, unknown> } }
    ).content,
    point = content?.meetingPoint;
  if (!point || typeof point !== "object") return null;
  const clean = (v: unknown) =>
    typeof v === "string"
      ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()
      : "";
  const value = {
    name: clean(point.name),
    address: clean(point.address),
    instructions: clean(point.instructions),
    mapUrl: clean(point.mapUrl),
    photoUrl: clean(point.photoUrl),
  };
  return value.name || value.address ? value : null;
}
export function defaultBookingPickup(config: unknown): string | null {
  const p = productBookingMeetingPoint(config);
  return p
    ? [p.name, p.address].filter(Boolean).join(" — ").slice(0, 512)
    : null;
}
