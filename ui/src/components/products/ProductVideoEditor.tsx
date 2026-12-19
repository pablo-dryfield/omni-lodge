import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Box, Button, FileButton, Group, Image, NativeSelect, Paper, Progress,
  SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { IconPlayerPlay, IconUpload } from '@tabler/icons-react';
import axios from 'axios';
import { getProductVideos, uploadProductVideo, type ProductVideoLibrary, type UploadProgress,
  type VideoAsset } from '../../actions/productVideoActions';
import type { ProductVideo } from '../../types/products/Product';

type Props = {
  productId: number;
  productName: string;
  imageUrl: string | null;
  value?: ProductVideo | null;
  saved?: ProductVideo | null;
  disabled: boolean;
  onPreview: (url: string) => void;
  onChange: (video?: ProductVideo | null) => void;
  onUploadingChange: (busy: boolean) => void;
};

const defaultLabels = { gallery: 'Watch the highlights', booking: 'Watch video' };
const assetLabel = (asset: VideoAsset) => asset.name || (asset.assetId === 'ktk-highlights-v1'
  ? 'Pub crawl highlights' : asset.assetId);
// Before this field became managed, additional JSON could contain arbitrary values.
const editableVideo = (video?: ProductVideo | null): video is ProductVideo =>
  Boolean(video && typeof video.assetId === 'string' && typeof video.visible === 'boolean'
    && [video.gallery, video.booking].every(button => typeof button?.enabled === 'boolean' && typeof button.label === 'string'));
const invalidLabel = (text: string) => text.length > 48 || /[<>\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(text);
export const hasInvalidVideoLabel = (video?: ProductVideo | null) =>
  editableVideo(video) && (invalidLabel(video.gallery.label) || invalidLabel(video.booking.label));

export default function ProductVideoEditor({
  productId, productName, imageUrl, value, saved, disabled, onPreview, onChange, onUploadingChange,
}: Props) {
  const [library, setLibrary] = useState<ProductVideoLibrary>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<UploadProgress>();
  const upload = useRef<AbortController | null>(null);
  const resetFile = useRef<() => void>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setLibrary(undefined);
    getProductVideos(productId, controller.signal).then(result => {
      if (!controller.signal.aborted) setLibrary(result);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Unable to load the video library. Your saved settings are unchanged.');
    });
    return () => controller.abort();
  }, [productId, refresh]);

  useEffect(() => () => {
    if (upload.current) {
      upload.current.abort();
      upload.current = null;
      onUploadingChange(false);
    }
  }, [onUploadingChange]);

  // A missing override inherits the product default. Explicit null always wins.
  const configured = value === undefined ? library?.defaultVideo : value;
  const video = editableVideo(configured) ? configured : null;
  const asset = library?.assets.find(item => item.assetId === video?.assetId);
  const locked = disabled || Boolean(progress);
  const gallery = video?.visible && video.gallery.enabled;
  const booking = video?.visible && video.booking.enabled;

  const selectAsset = (assetId: string) => {
    const settings = video ?? library?.defaultVideo ?? {
      visible: true,
      gallery: { enabled: true, label: defaultLabels.gallery },
      booking: { enabled: true, label: defaultLabels.booking },
    };
    onChange({ ...settings, assetId });
  };

  const uploadFile = async (file: File | null) => {
    if (!file || !library || locked || upload.current) return;
    const controller = new AbortController();
    upload.current = controller;
    setError('');
    setProgress({ stage: 'uploading', percent: 0 });
    onUploadingChange(true);
    try {
      const item = await uploadProductVideo(productId, file, controller.signal, setProgress);
      if (controller.signal.aborted) return;
      setLibrary({ ...library, assets: [item, ...library.assets.filter(a => a.assetId !== item.assetId)] });
      selectAsset(item.assetId);
    } catch (reason) {
      if (!controller.signal.aborted) {
        const message = axios.isAxiosError(reason) ? reason.response?.data?.message : undefined;
        setError(typeof message === 'string' ? message : reason instanceof Error ? reason.message : 'Unable to upload this video.');
      }
    } finally {
      if (upload.current === controller) {
        upload.current = null;
        setProgress(undefined);
        onUploadingChange(false);
        resetFile.current?.();
      }
    }
  };

  const playButton = (position: 'gallery' | 'booking') => (
    <Button size="xs" color="dark" variant="filled" radius="xl" disabled={!asset || locked}
      leftSection={<IconPlayerPlay size={14} />} onClick={() => asset && onPreview(asset.url)}
      styles={{ root: { maxWidth: '100%', height: 'auto', paddingBlock: 8 },
        label: { whiteSpace: 'normal', overflowWrap: 'anywhere' } }}>
      {video?.[position].label.trim() || defaultLabels[position]}
    </Button>
  );

  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <Text fw={700}>Product video</Text>
          <Badge variant="light" color={asset && (gallery || booking) ? 'teal' : 'gray'}>
            {!library ? 'Library' : !video ? 'No video' : !asset ? 'Unavailable'
              : gallery && booking ? 'Two buttons' : gallery ? 'Gallery only' : booking ? 'Booking only' : 'Hidden'}
          </Badge>
        </Group>
        <Text size="sm" c="dimmed">
          Uploaded videos stay in the shared library. Save changes to update this product. Detaching keeps the video and all photos.
        </Text>
        {error && <Alert color="red">{error}</Alert>}
        {configured != null && !video && <Alert color="yellow">Saved video settings are invalid. Detach or replace the video to correct them.</Alert>}
        {!library && !error && <Text role="status" size="sm">Loading videos…</Text>}
        {library && (
          <NativeSelect label="Video library" value={video?.assetId ?? ''} disabled={locked}
            onChange={event => event.currentTarget.value ? selectAsset(event.currentTarget.value) : onChange(null)}>
            <option value="">No video attached</option>
            {video && !asset && <option value={video.assetId} disabled>Saved video unavailable</option>}
            {library.assets.map(item => <option key={item.assetId} value={item.assetId}>{assetLabel(item)}</option>)}
          </NativeSelect>
        )}
        <Group gap="xs">
          {library && (
            <FileButton resetRef={resetFile} onChange={uploadFile} inputProps={{ 'aria-label': 'Product video file' }}
              accept=".mp4,video/mp4" disabled={locked}>
              {props => <Button {...props} variant="light" size="xs" leftSection={<IconUpload size={15} />}>Upload MP4</Button>}
            </FileButton>
          )}
          {(library || error) && <Button variant="default" size="xs" disabled={locked}
            onClick={() => setRefresh(previous => previous + 1)}>Refresh library</Button>}
          {configured != null && <Button variant="subtle" color="red" size="xs" disabled={locked}
            onClick={() => onChange(null)}>Detach from product</Button>}
        </Group>
        {library && <Text size="xs" c="dimmed">MP4 with H.264 video and optional AAC audio, up to 5 minutes and 256 MiB.</Text>}
        {progress && (
          <Stack gap="xs">
            <Progress value={progress.percent} animated={progress.stage === 'processing'} aria-label="Video upload" />
            <Group justify="space-between">
              <Text size="sm" role="status">{progress.stage === 'uploading' ? `Uploading video · ${progress.percent}%`
                : 'Processing video. If you stop waiting, refresh the library later to find it.'}</Text>
              <Button variant="default" size="xs" onClick={() => upload.current?.abort()}>
                {progress.stage === 'uploading' ? 'Cancel upload' : 'Stop waiting'}
              </Button>
            </Group>
          </Stack>
        )}
        {video && (
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Stack gap="sm">
              <Switch label="Show video on storefront" checked={video.visible} disabled={locked}
                onChange={event => onChange({ ...video, visible: event.currentTarget.checked })} />
              {(['gallery', 'booking'] as const).map(position => {
                const button = video[position];
                return <Stack gap={4} key={position}>
                  <Switch label={position === 'gallery' ? 'On the photo gallery' : 'Under the experience name'}
                    disabled={locked || !video.visible} checked={button.enabled}
                    onChange={event => onChange({ ...video, [position]: { ...button, enabled: event.currentTarget.checked } })} />
                  <TextInput label={position === 'gallery' ? 'Gallery button text' : 'Booking button text'}
                    placeholder={defaultLabels[position]} maxLength={48} disabled={locked} value={button.label}
                    error={invalidLabel(button.label) ? 'Use plain text without angle brackets, up to 48 characters.' : undefined}
                    onChange={event => onChange({ ...video, [position]: { ...button, label: event.currentTarget.value } })} />
                </Stack>;
              })}
              {video.visible && !gallery && !booking && <Text size="sm">Select a position to show a video button.</Text>}
            </Stack>
            <Stack gap="xs">
              <Text size="sm" fw={600}>Button preview</Text>
              <Box pos="relative" bg="gray.1" style={{ borderRadius: 8, overflow: 'hidden', minHeight: 120 }}>
                {imageUrl && <Image src={imageUrl} alt="" h={150} fit="cover" />}
                {gallery && <Box pos="absolute" bottom={10} left={10} right={10}>{playButton('gallery')}</Box>}
              </Box>
              <Text fw={700} ta="center" style={{ overflowWrap: 'anywhere' }}>{productName}</Text>
              {booking && <Box ta="center">{playButton('booking')}</Box>}
            </Stack>
          </SimpleGrid>
        )}
        <Group gap="xs">
          {value !== undefined && library?.defaultVideo && <Button variant="subtle" size="xs" disabled={locked}
            onClick={() => onChange(undefined)}>Restore product default</Button>}
          {value !== saved && <Button variant="default" size="xs" disabled={locked}
            onClick={() => onChange(saved)}>Undo video changes</Button>}
        </Group>
      </Stack>
    </Paper>
  );
}
