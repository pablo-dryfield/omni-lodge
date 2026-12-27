import { isSocialMediaWork, socialMediaDeliveries, type DeliverySource } from '../volunteerSocialMediaPolicy';

const stay = { userId: 7, startDate: '2026-11-01', endDate: '2026-11-29' };
const now = new Date('2026-12-10T12:00:00Z');
const video = (patch: Partial<DeliverySource> = {}): DeliverySource => ({ id: 1, title: 'Video', producedBy: 7,
  status: 'ready', archivedAt: null, productionStartedAt: '2026-11-15T12:00Z', readyAt: '2026-11-20T12:00Z', publishedAt: null,
  assets: [{ kind: 'final_video', mimeType: 'video/mp4', sizeBytes: 100 }], ...patch });

it('counts one producer video in either eligible state, never two credits for two platforms or duplicate assets', () => {
  const rows = socialMediaDeliveries([video(), video({ status: 'published' })], stay, now);
  expect(rows).toHaveLength(1); expect(rows[0].credited).toBe(true);
});
it.each([
  { status: 'archived' }, { archivedAt: '2026-11-25' }, { status: 'in_production' }, { producedBy: 8 },
  { assets: [{ kind: 'final_image', mimeType: 'image/jpeg', sizeBytes: 10 }] }, { assets: [] },
  { productionStartedAt: '2026-10-31T12:00Z' }, { readyAt: '2027-01-01T12:00Z' },
])('does not count unqualified evidence %j', (patch) => expect(socialMediaDeliveries([video(patch)], stay, now)).toEqual([]));
it('uses Warsaw dates and the exclusive departure boundary, even before midnight UTC', () => {
  expect(socialMediaDeliveries([video({ readyAt: '2026-11-28T22:59:59Z' })], stay, now)[0].late).toBe(false);
  expect(socialMediaDeliveries([video({ readyAt: '2026-11-28T23:00:00Z' })], stay, now)[0]).toMatchObject({ late: true, credited: false });
});
it('requires a scoped manager extension for late delivery and does not also credit the next stay', () => {
  const late = video({ readyAt: '2026-12-02T12:00Z' });
  const approved = { ...stay, assessment: { videoDeadline: { ...stay, actorId: 9, updatedAt: '2026-12-03T12:00Z', deadline: '2026-12-02', reason: 'Extra editing agreed' } } };
  expect(socialMediaDeliveries([late], stay, now)[0].credited).toBe(false);
  expect(socialMediaDeliveries([late], approved, now)[0].credited).toBe(true);
  expect(socialMediaDeliveries([late], { ...stay, startDate: '2026-11-29', endDate: '2026-12-27' }, now)).toEqual([]);
  expect(socialMediaDeliveries([late], { ...approved, endDate: '2026-11-30' }, now)[0].credited).toBe(false);
  expect(socialMediaDeliveries([late], { ...approved, assessment: { videoDeadline: { ...approved.assessment.videoDeadline, actorId: 7 } } }, now)[0].credited).toBe(false);
  expect(socialMediaDeliveries([video({ readyAt: '2026-12-03T12:00Z' })], approved, now)[0].credited).toBe(false);
});
it('counts a Social Media role or an explicitly configured standalone type, excluding cleaning', () => {
  const role = { roleInShift: 'Social Media', shiftInstance: { shiftTypeId: 1, shiftType: { key: 'PUB_CRAWL', name: 'Pub Crawl' } } };
  expect(isSocialMediaWork(role, [])).toBe(true);
  expect(isSocialMediaWork({ ...role, roleInShift: 'Guide' }, [])).toBe(false);
  expect(isSocialMediaWork({ ...role, roleInShift: 'Staff' }, [1])).toBe(true);
  expect(isSocialMediaWork({ ...role, shiftInstance: { shiftTypeId: 7, shiftType: { key: 'CLEANING', name: 'Cleaning' } } }, [7])).toBe(false);
});

it('accepts new work completed under an extension but gives an actual later stay priority', () => {
  const afterDeparture = video({ productionStartedAt: '2026-12-01T12:00Z', readyAt: '2026-12-02T12:00Z' });
  const old = { ...stay, assessment: { videoDeadline: { ...stay, actorId: 9, updatedAt: '2026-11-28T12:00Z', deadline: '2026-12-05', reason: 'Finish editing after departure' } } };
  expect(socialMediaDeliveries([afterDeparture], old, now)[0].credited).toBe(true);
  const next = { ...stay, startDate: '2026-11-30', endDate: '2026-12-28' };
  expect(socialMediaDeliveries([afterDeparture], old, now, [old, next])).toEqual([]);
  expect(socialMediaDeliveries([afterDeparture], next, now, [old, next])[0].credited).toBe(true);
});
