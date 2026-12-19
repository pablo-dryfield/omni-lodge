import { defaultProductVideo, projectProductVideo, validVideo } from '../storefrontVideo.js';

const assetId = 'ab9787f4-971c-4c7b-8ea4-a2dee6fb366c';
const on = { enabled: true, label: ' ' };
const off = { enabled: false, label: 'Do not show' };
const settings = { assetId, visible: true, gallery: on, booking: on };
const stored = (highlightVideo: unknown) => ({
  content: { summary: 'Test', highlightVideo }, minParticipants: 1,
  highlightVideoReadyId: assetId, highlightVideoDurationMs: 12000,
});
const clean = { config: { content: { summary: 'Test' }, minParticipants: 1 } };

test('only KTK 28 and 32 share the verified launch video by default', () => {
  for (const id of [28, 32]) {
    expect(projectProductVideo(id, {}).highlightVideo).toMatchObject({
      durationMs: 57408, url: 'https://media.krawlthroughkrakow.com/videos/ktk-highlights-v1/original.mp4',
      gallery: { label: 'Watch the highlights' }, booking: { label: 'WATCH OUR PUB CRAWL!' },
    });
    expect(projectProductVideo(id, stored(null))).toEqual(clean);
  }
  expect(defaultProductVideo(48)).toBeUndefined();
  expect(projectProductVideo(48, {})).toEqual({ config: {} });
});

test('one verified video can have distinct controls per product without mutating private settings', () => {
  const privateConfig = stored({ ...settings, booking: off });
  const expected = structuredClone(privateConfig);
  const a = projectProductVideo(28, privateConfig);
  const b = projectProductVideo(32, stored({ ...settings, gallery: off }));
  expect(a.config).toEqual(clean.config);
  expect(a.highlightVideo?.gallery).toEqual({ label: 'Watch the highlights' });
  expect(b.highlightVideo?.booking).toEqual({ label: 'Watch video' });
  expect(a.highlightVideo?.booking).toBeUndefined();
  expect(b.highlightVideo?.gallery).toBeUndefined();
  expect(a.highlightVideo?.url).toBe(b.highlightVideo?.url);
  for (const [quality, url] of Object.entries(a.highlightVideo!.sources)) {
    expect(url).toBe('https://media.krawlthroughkrakow.com/videos/' + assetId + '/' + quality + '.mp4');
  }
  expect(privateConfig).toEqual(expected);
});

test('hidden, disabled, malformed, unverified and mismatched settings never fall back to launch', () => {
  for (const value of [
    null, {}, { ...settings, visible: false }, { ...settings, gallery: off, booking: off },
    { ...settings, assetId: '../x' }, { ...settings, url: 'https://untrusted.invalid' },
    { ...settings, gallery: { enabled: true, label: '<b>Open</b>' } },
    { ...settings, gallery: { enabled: true, label: 'x'.repeat(49) } },
  ]) expect(projectProductVideo(28, stored(value))).toEqual(clean);
  expect(projectProductVideo(28, { ...stored(settings), highlightVideoReadyId: 'other' })).toEqual(clean);
  expect(projectProductVideo(28, { ...stored(settings), highlightVideoDurationMs: 0 })).toEqual(clean);
  expect(validVideo({ ...settings, gallery: { enabled: true, label: 'x'.repeat(48) } })).toBe(true);
});
