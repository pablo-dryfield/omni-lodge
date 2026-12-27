import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { inAssessmentScope, type StayAssessment } from './volunteerStayAssessmentPolicy.js';

dayjs.extend(utc);
dayjs.extend(timezone);
type Scope = { startDate: string; endDate: string };
type DeliveryStay = Scope & { userId: number; position?: string; assessment?: StayAssessment | null };
const sameStay = (left: Scope, right: Scope) => left.startDate === right.startDate && left.endDate === right.endDate;
const validExtension = (stay: DeliveryStay, now: Date) => {
  const saved = stay.assessment?.videoDeadline;
  return inAssessmentScope(saved, stay) && /^\d{4}-\d{2}-\d{2}$/u.test(saved.deadline)
    && saved.deadline >= stay.endDate && saved.actorId !== stay.userId && saved.reason.trim()
    && Number.isFinite(Date.parse(saved.updatedAt)) && Date.parse(saved.updatedAt) <= now.valueOf() ? saved : null;
};
export type DeliverySource = {
  id: number; title: string; producedBy: number | null; status: string;
  archivedAt: Date | string | null; productionStartedAt: Date | string | null;
  readyAt: Date | string | null; publishedAt: Date | string | null;
  assets?: Array<{ kind: string; mimeType: string; sizeBytes: number | string }>;
};
const identity = (value: string | null | undefined) => (value ?? '').toLowerCase().replace(/[^a-z0-9]/gu, '');

export const isSocialMediaWork = (assignment: {
  roleInShift: string; shiftRole?: { slug: string; name: string } | null;
  shiftInstance?: { shiftTypeId: number; shiftType?: { key: string; name: string } };
}, standaloneTypes: number[]): boolean => {
  const type = assignment.shiftInstance?.shiftType;
  // Cleaning retains its own milestone even when a Social Media volunteer does it.
  if (/clean|housekeep/iu.test(`${type?.key ?? ''} ${type?.name ?? ''}`)) return false;
  return standaloneTypes.includes(assignment.shiftInstance?.shiftTypeId ?? -1)
    || [assignment.roleInShift, assignment.shiftRole?.slug, assignment.shiftRole?.name]
      .some((value) => identity(value) === 'socialmedia');
};

export const socialMediaDeliveries = (
  sources: DeliverySource[], stay: DeliveryStay, now: Date, allStays: DeliveryStay[] = [stay],
) => [...new Map(sources.map((source) => [source.id, source])).values()].flatMap((source) => {
  if (source.producedBy !== stay.userId || !['ready', 'published'].includes(source.status) || source.archivedAt
    || !source.assets?.some((asset) => asset.kind === 'final_video' && asset.mimeType.startsWith('video/') && Number(asset.sizeBytes) > 0)) return [];
  const delivered = source.readyAt ?? source.publishedAt;
  if (!delivered || !Number.isFinite(new Date(delivered).valueOf()) || new Date(delivered) > now) return [];
  const deliveredAt = new Date(delivered).toISOString();
  const deliveredDate = dayjs(delivered).tz('Europe/Warsaw').format('YYYY-MM-DD');
  const started = source.productionStartedAt ?? delivered;
  if (!Number.isFinite(new Date(started).valueOf()) || new Date(started) > new Date(delivered)) return [];
  const productionDate = dayjs(started).tz('Europe/Warsaw').format('YYYY-MM-DD');
  // An actual production stay takes priority. Work begun after departure may count
  // under an explicit extension when it does not belong to another recorded stay.
  const ownStays = allStays.filter((candidate) => candidate.userId === stay.userId);
  const productionStay = ownStays.find((candidate) => productionDate >= candidate.startDate && productionDate < candidate.endDate);
  const owner = productionStay ?? ownStays.filter((candidate) => {
    const extension = validExtension(candidate, now);
    return candidate.position !== 'guide' && extension && productionDate >= candidate.endDate
      && productionDate <= extension.deadline && deliveredDate <= extension.deadline;
  }).sort((left, right) => right.endDate.localeCompare(left.endDate))[0];
  if (!owner || !sameStay(owner, stay) || deliveredDate < stay.startDate) return [];
  const late = deliveredDate >= stay.endDate;
  const saved = validExtension(stay, now);
  const approval = late && saved && deliveredDate <= saved.deadline ? saved : null;
  return [{ id: source.id, title: source.title, status: source.status, deliveredAt, late,
    credited: !late || Boolean(approval), approval }];
}).sort((left, right) => right.deliveredAt.localeCompare(left.deliveredAt) || right.id - left.id);
