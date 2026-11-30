import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SocialMediaContentItem } from '../api/socialMedia';
import SocialMediaContentBoard from './SocialMediaContentBoard';

let mockItems: SocialMediaContentItem[] = [];
let mockCanUpdate = true;
const mockUpload = jest.fn();
const mockReady = jest.fn();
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
  useCheckSocialMediaProjectFolder: () => ({ isPending: false, mutateAsync: async () => ({
    item: mockItems[0], folderAvailable: true, reset: false,
  }) }),
  ...Object.fromEntries([
    'useCreateSocialMediaContent', 'useUpdateSocialMediaContent', 'useArchiveSocialMediaContent',
    'usePlanSocialMediaContent', 'useStartSocialMediaProduction', 'useCreateSocialMediaProjectFolder',
    'useDeleteSocialMediaAsset', 'usePublishSocialMediaContent', 'useUpdateSocialMediaPublicationLinks',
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

const openFiles = async () => {
  render(<MemoryRouter initialEntries={['/social-media']}><MantineProvider><SocialMediaContentBoard /></MantineProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /Upload files & mark ready/i }));
  return screen.findByRole('dialog', { name: 'Production files' });
};

it('lets an assistant manager select several photos and mark a photo-only post ready without editing files', async () => {
  const dialog = await openFiles();
  expect(within(dialog).getByRole('button', { name: 'Mark ready' })).toBeDisabled();
  expect(within(dialog).getAllByText('Optional')).toHaveLength(2);
  const input = within(dialog).getByLabelText('Choose final photos or videos') as HTMLInputElement;
  expect(input.multiple).toBe(true); expect(input.accept).toContain('video/');
  fireEvent.change(input, { target: { files: [new File(['one'], 'one.jpg', { type: 'image/jpeg' }), new File(['two'], 'two.HEIC')] } });
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
  expect(mockUpload.mock.calls.map(([value]) => value.assetType)).toEqual(['final_image', 'final_image']);
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Mark ready' })).toBeEnabled());
  expect(within(dialog).getByRole('button', { name: 'Add photos or videos' })).toBeEnabled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Mark ready' }));
  await waitFor(() => expect(mockReady).toHaveBeenCalledWith(41));
});

it('accepts a mixed selection and keeps readiness blocked until raw material and project files exist', async () => {
  const dialog = await openFiles();
  const input = within(dialog).getByLabelText('Choose final photos or videos');
  fireEvent.change(input, { target: { files: [new File(['photo'], 'photo.png', { type: 'image/png' }), new File(['video'], 'clip.mp4', { type: 'video/mp4' }), new File(['video2'], 'clip2.mp4', { type: 'video/mp4' })] } });
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(3));
  expect(mockUpload.mock.calls.map(([value]) => value.assetType)).toEqual(['final_image', 'final_video', 'final_video']);
  expect(within(dialog).getAllByText('Required')).toHaveLength(2);
  expect(within(dialog).getByRole('button', { name: 'Mark ready' })).toBeDisabled();
});

it('allows an existing mixed post with editing files to be marked ready', async () => {
  mockItems = [item(['final_image', 'final_video', 'raw_material', 'project_file'])];
  const dialog = await openFiles();
  expect(within(dialog).getByRole('button', { name: 'Mark ready' })).toBeEnabled();
});

it('retains the update-permission gate for production file management', async () => {
  mockCanUpdate = false;
  render(<MemoryRouter><MantineProvider><SocialMediaContentBoard /></MantineProvider></MemoryRouter>);
  expect(screen.queryByRole('button', { name: /Upload files & mark ready/i })).not.toBeInTheDocument();
});
