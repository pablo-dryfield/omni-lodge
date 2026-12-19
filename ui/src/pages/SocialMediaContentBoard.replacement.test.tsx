import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SocialMediaContentItem } from '../api/socialMedia';
import SocialMediaContentBoard from './SocialMediaContentBoard';

let mockItems: SocialMediaContentItem[] = [];
let mockCanUpdate = true;
const mockUpload = jest.fn();
const mockReady = jest.fn();
const mockPublish = jest.fn();
const mockDispatch = jest.fn();
jest.mock('../store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ session: { loggedUserId: 7, roleSlug: 'assistant-manager' } }),
}));
jest.mock('../hooks/useModuleAccess', () => ({ useModuleAccess: () => ({
  ready: true, loading: false, canView: true, canCreate: false, canUpdate: mockCanUpdate, canDelete: false,
}) }));
jest.mock('../components/access/PageAccessGuard', () => ({ PageAccessGuard: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../components/socialMedia/SocialMediaIdeaViewModal', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/socialMedia/SocialMediaAttribution', () => ({
  __esModule: true, default: () => null, socialMediaPersonName: () => 'Test Staff',
}));
jest.mock('@mantine/hooks', () => ({ ...jest.requireActual('@mantine/hooks'), useMediaQuery: () => false }));
jest.mock('../api/socialMedia', () => ({
  ...jest.requireActual('../types/socialMedia'),
  useSocialMediaContentList: () => ({ data: { items: mockItems }, isLoading: false }),
  useSocialMediaAttributionUsers: () => ({ data: [] }),
  useUploadSocialMediaAsset: () => ({ mutateAsync: mockUpload, isPending: false }),
  useMarkSocialMediaReady: () => ({ mutateAsync: mockReady, isPending: false }),
  usePublishSocialMediaContent: () => ({ mutateAsync: mockPublish, isPending: false }),
  useCheckSocialMediaProjectFolder: () => ({ isPending: false, mutateAsync: async () => ({
    item: mockItems[0], folderAvailable: true, reset: false,
  }) }),
  ...Object.fromEntries([
    'useCreateSocialMediaContent', 'useUpdateSocialMediaContent', 'useArchiveSocialMediaContent',
    'usePlanSocialMediaContent', 'useStartSocialMediaProduction', 'useCreateSocialMediaProjectFolder',
    'useDeleteSocialMediaAsset', 'useUpdateSocialMediaPublicationLinks',
    'useUpdateSocialMediaPublicationDate', 'useUpdateSocialMediaAttribution',
    'useUploadSocialMediaThumbnail', 'useRemoveSocialMediaThumbnail',
  ].map(name => [name, () => ({ isPending: false, mutateAsync: jest.fn() })])),
}));

const asset = (kind: string, id = 1) => ({ id, kind, originalName: kind === 'final_image' ? 'photo.jpg' : 'video.mp4',
  webViewUrl: 'https://drive.google.com/file/d/test/view', mimeType: kind === 'final_image' ? 'image/jpeg' : 'video/mp4',
  sizeBytes: 5, contentId: 41 });
const item = (kinds: string[] = []): SocialMediaContentItem => ({
  id: 41, title: 'Photo carousel', idea: 'Photos of the evening', status: 'in_production',
  onVideoCaptions: 'An evening in Krakow', platformCaption: 'Join us', hashtags: ['krakow'],
  targetPlatforms: ['instagram', 'tiktok'], scheduledAt: '2026-11-30',
  assets: kinds.map((kind, i) => asset(kind, i + 1)),
  driveProjectUrl: 'https://drive.google.com/drive/folders/test', platformLinks: {},
  createdBy: 7, producedBy: 7, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z',
} as SocialMediaContentItem);

beforeEach(() => {
  jest.clearAllMocks(); mockCanUpdate = true; mockItems = [item()];
  mockReady.mockResolvedValue({ ...mockItems[0], status: 'ready' });
  mockUpload.mockImplementation(async ({ assetType }: { assetType: string }) => {
    mockItems = [{ ...mockItems[0], assets: [...mockItems[0].assets, asset(assetType, mockItems[0].assets.length + 1)] } as SocialMediaContentItem];
    return mockItems[0];
  });
  window.matchMedia = jest.fn().mockImplementation(query => ({ matches: false, media: query,
    addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() }));
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});


const openPublish = async () => {
  mockItems = [{ ...item(), status: 'ready', title: 'Replacement post' }, {
    ...item(), id: 40, title: 'Withdrawn video', status: 'archived', publishedBy: 7,
    publishedTaskLogId: 71, publishedAt: '2026-12-19T17:00:00.000Z',
  }];
  mockPublish.mockResolvedValue({ item: mockItems[0], taskCompletion: { taskLogId: 71 } });
  render(<MemoryRouter><MantineProvider><SocialMediaContentBoard /></MantineProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Publish', exact: true }));
  return screen.findByRole('dialog', { name: 'Publish content' });
};

it('records a withdrawn-post replacement only after selecting the original and giving a reason', async () => {
  const dialog = await openPublish();
  fireEvent.click(within(dialog).getByRole('textbox', { name: 'Replace a withdrawn post (optional)' }));
  fireEvent.click(await screen.findByRole('option', { name: /Withdrawn video/ }));
  expect(within(dialog).getByRole('button', { name: 'Publish Replacement' })).toBeDisabled();
  fireEvent.change(within(dialog).getByRole('textbox', { name: /Why was the previous post taken down/ }), {
    target: { value: 'Removed at manager request because of unsuitable clips.' },
  });
  fireEvent.change(within(dialog).getByRole('textbox', { name: /Instagram link/ }), { target: { value: 'https://instagram.com/p/new' } });
  fireEvent.change(within(dialog).getByRole('textbox', { name: /TikTok link/ }), { target: { value: 'https://tiktok.com/@test/video/2' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Publish Replacement' }));
  await waitFor(() => expect(mockPublish).toHaveBeenCalledWith(expect.objectContaining({ id: 41,
    replacement: { contentId: 40, expectedPublishedAt: '2026-12-19T17:00:00.000Z',
      reason: 'Removed at manager request because of unsuitable clips.' },
  })));
});

it('keeps ordinary publication separate from replacement', async () => {
  const dialog = await openPublish();
  expect(within(dialog).queryByRole('textbox', { name: /Why was the previous/ })).not.toBeInTheDocument();
  fireEvent.change(within(dialog).getByRole('textbox', { name: /Instagram link/ }), { target: { value: 'https://instagram.com/p/new' } });
  fireEvent.change(within(dialog).getByRole('textbox', { name: /TikTok link/ }), { target: { value: 'https://tiktok.com/@test/video/2' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Publish', exact: true }));
  await waitFor(() => expect(mockPublish).toHaveBeenCalled());
  expect(mockPublish.mock.calls[0][0]).not.toHaveProperty('replacement');
});
