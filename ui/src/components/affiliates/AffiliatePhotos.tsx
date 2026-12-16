import { useEffect, useId, useRef, useState } from "react";
import { ActionIcon, Alert, Badge, Button, Card, CopyButton, Group, Loader, Modal, Select, SimpleGrid, Stack, Text, Title, Tooltip, UnstyledButton } from "@mantine/core";
import { IconCheck, IconChevronLeft, IconChevronRight, IconCode, IconDownload, IconLink, IconPhoto, IconSearch, IconZoomIn } from "@tabler/icons-react";
import PhotoEmbed, { type EmbedScope } from "./PhotoEmbed";
import { photoDescription } from "./photoDescriptions";
import { fetchAffiliateLinkChoices, type AffiliateLinkChoices } from "../../api/affiliates";
import { listPhotos, type AffiliatePhoto } from "../../api/affiliatePhotos";
import { partnerApi } from "../../api/partners";
import { downloadGallery } from "./photoFiles";
import styles from "./AffiliatePhotos.module.css";

type GalleryProps = EmbedScope & { destination: string; label: string; onPreviewChange?: (open: boolean) => void };
const loading = <Group justify="center" py="xl" role="status"><Loader size="sm"/><Text c="dimmed">Loading photos…</Text></Group>;

function Gallery({ label, destination, partnerId, userId, viewAsAffiliate, draftLink, onPreviewChange }: GalleryProps) {
  const galleryId = useId();
  const [photos, setPhotos] = useState<AffiliatePhoto[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);
  const [embedding, setEmbedding] = useState(false);
  const [size, setSize] = useState({ id: "", width: 0, height: 0 });
  const [progress, setProgress] = useState<{ index?: number; done: number } | null>(null);
  const active = useRef<AbortController | null>(null);
  const previewOpen = preview !== null;
  useEffect(() => {
    if (!previewOpen || !onPreviewChange) return;
    onPreviewChange(true);
    return () => onPreviewChange(false);
  }, [previewOpen, onPreviewChange]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setPhotos(null);
    listPhotos({ destination, partnerId, userId }, controller.signal).then(result => {
      if (!controller.signal.aborted) setPhotos(result);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Could not load these photos.");
    });
    return () => { controller.abort(); active.current?.abort(); };
  }, [destination, partnerId, userId, retry]);

  if (!photos) return error ? <Alert color="red" ta="center">{error} <Button size="xs" variant="subtle" onClick={() => setRetry(n => n + 1)}>Try again</Button></Alert> : loading;
  if (!photos.length) return <Stack align="center" gap="xs" py="xl">
    <IconPhoto size={32} color="var(--mantine-color-dimmed)"/>
    <Text ta="center" c="dimmed">No photos available for {label}.</Text>
  </Stack>;

  const download = async (index?: number) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setProgress({ index, done: 0 });
    try {
      await downloadGallery({ destination, partnerId, userId }, label, photos, controller.signal,
        done => setProgress({ done }), index);
    } catch {
      if (!controller.signal.aborted) setError(index === undefined
        ? "The ZIP could not be completed. Try again or download individual photos."
        : "Could not download the photo. Please try again.");
    } finally {
      if (!controller.signal.aborted) setProgress(null);
      if (active.current === controller) active.current = null;
    }
  };
  const cancel = () => { active.current?.abort(); active.current = null; setProgress(null); };
  const current = preview !== null ? photos[preview] : null;
  const downloadingAll = progress && progress.index === undefined;
  const feedback = error && <Alert color="red" ta="center" withCloseButton onClose={() => setError("")}>{error}</Alert>;
  const actions = (index: number) => <Group gap={6} wrap="nowrap" justify="center">
    <Button variant="light" size="sm" px="xs" flex={1} leftSection={<IconDownload size={16}/>} loading={progress?.index === index}
      disabled={!!progress} aria-label={`Download photo ${index + 1} as JPG`} onClick={() => void download(index)}>JPG</Button>
    <CopyButton value={photos[index].url}>{({ copied, copy }) =>
      <Tooltip label={copied ? "Copied" : "Copy image URL"}>
        <ActionIcon size={36} variant="light" color={copied ? "teal" : "blue"} aria-label={`Copy image URL for photo ${index + 1}`} onClick={copy}>
          {copied ? <IconCheck size={17}/> : <IconLink size={17}/>}
        </ActionIcon>
      </Tooltip>}
    </CopyButton>
    <Button variant="light" size="sm" px="xs" flex={1} leftSection={<IconCode size={16}/>}
      aria-label={`Embed HTML for photo ${index + 1}`} onClick={() => { setEmbedding(true); setPreview(index); }}>HTML</Button>
  </Group>;
  return <Stack gap="md">
    <Group justify="space-between" className={styles.toolbar}>
      <Group gap="xs" justify="center">
        <Title order={3} size="h4" ta="center" style={{ overflowWrap: "anywhere" }}>{label}</Title>
        <Badge variant="light" tt="none">{photos.length} {photos.length === 1 ? "photo" : "photos"}</Badge>
      </Group>
      {photos.length > 1 && (downloadingAll
        ? <Group justify="center" gap="xs"><Loader size="xs"/><Text size="sm" role="status">Preparing ZIP · {progress.done} / {photos.length}</Text><Button variant="subtle" size="xs" onClick={cancel}>Cancel</Button></Group>
        : <Button leftSection={<IconDownload size={17}/>} disabled={!!progress} onClick={() => void download()}>Download all (.zip)</Button>)}
    </Group>
    {!current && feedback}
    <SimpleGrid cols={{ base: 1, xs: 2, md: 3, xl: 4 }} spacing="md">
      {photos.map((photo, i) => <Card withBorder radius="md" key={photo.id} p="xs">
        <UnstyledButton className={styles.thumbnail} aria-label={`Preview photo ${i + 1} of ${photos.length}`}
          aria-describedby={`${galleryId}-photo-${i}`} mb="xs" onClick={() => { setEmbedding(false); setPreview(i); }}>
          <img id={`${galleryId}-photo-${i}`} alt={photoDescription(photo.url, photo.alt || label)} loading="lazy" referrerPolicy="no-referrer" src={photo.url}/>
          <span><IconZoomIn size={18}/></span>
        </UnstyledButton>
        {actions(i)}
      </Card>)}
    </SimpleGrid>
    <Modal opened={!!current} onClose={() => setPreview(null)} size={embedding ? "lg" : "xl"} centered
      closeButtonProps={{ "aria-label": "Close photo dialog" }}
      title={<Text fw={700}>{embedding ? "Embed photo" : label}</Text>}>
      {current && preview !== null && <Stack>
        <img key={current.id} className={styles.preview} style={embedding ? { maxHeight: "min(20dvh, 185px)" } : undefined}
          alt={photoDescription(current.url, current.alt || label)} referrerPolicy="no-referrer" src={current.url}
          onLoad={event => setSize({ id: current.id, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}/>
        {!embedding && photos.length > 1 && <Group justify="center" gap="md">
          <ActionIcon size="lg" variant="light" aria-label="Previous photo" onClick={() => setPreview((preview + photos.length - 1) % photos.length)}><IconChevronLeft/></ActionIcon>
          <Text size="sm" aria-live="polite">{preview + 1} of {photos.length}</Text>
          <ActionIcon size="lg" variant="light" aria-label="Next photo" onClick={() => setPreview((preview + 1) % photos.length)}><IconChevronRight/></ActionIcon>
        </Group>}
        {feedback}
        {embedding ? <PhotoEmbed photo={current} title={label} partnerId={partnerId} userId={userId} viewAsAffiliate={viewAsAffiliate}
          draftLink={draftLink} width={size.id === current.id ? size.width : 0} height={size.id === current.id ? size.height : 0}/>
          : actions(preview)}
      </Stack>}
    </Modal>
  </Stack>;
}

// Remount on scope and destination changes so prior downloads are aborted
// and previously selected photos never appear under another account.
export function PhotoGallery(props: GalleryProps) {
  return <Gallery key={`${props.partnerId}-${props.userId}-${props.viewAsAffiliate}-${props.destination}`} {...props}/>;
}

function photoOptions({ products, pages, sites = [] }: AffiliateLinkChoices) {
  const homes = sites.map(site => ({ label: site.label + " · Homepage", url: new URL("/", site.url).href }));
  return [
    { group: "Products", items: products.map(item => ({ label: item.label, value: "product:" + item.id })) },
    { group: "Other Pages", items: [...homes, ...pages.filter(p => !homes.some(home => home.url === p.url))].map(item => ({
      label: homes.includes(item) ? item.label : item.label + " · " + new URL(item.url).hostname,
      value: "page:" + item.url,
    })) },
  ].filter(group => group.items.length);
}

export default function AffiliatePhotos({ partnerId, userId, viewAsAffiliate }: EmbedScope) {
  const [choices, setChoices] = useState<AffiliateLinkChoices | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setChoices(null);
    const request = partnerId
      ? partnerApi.get<AffiliateLinkChoices>(partnerId, "tracking-links/destinations", { userId })
      : fetchAffiliateLinkChoices();
    request.then(data => { if (active) setChoices(data); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [partnerId, userId, retry]);
  if (failed) return <Alert color="red" ta="center">Could not load products and pages. <Button variant="subtle" onClick={() => setRetry(n => n + 1)}>Try again</Button></Alert>;
  if (!choices) return loading;
  const groups = photoOptions(choices);
  const options = groups.flatMap(group => group.items);
  const current = options.find(item => item.value === selected) ?? options[0];
  return <Card p={{ base: "sm", sm: "lg" }} withBorder radius="lg">
    <Stack gap="lg">
      <Title order={2} size="h3" ta="center">Photos</Title>
      {current ? <>
        <Select searchable allowDeselect={false} leftSection={<IconSearch size={16}/>} label="Product or Page"
          w="100%" maw={600} mx="auto" styles={{ label: { width: "100%", textAlign: "center" }, input: { textAlign: "center" }, option: { overflowWrap: "anywhere" } }}
          data={groups} value={current.value} onChange={setSelected} nothingFoundMessage="No matching products or pages"/>
        <PhotoGallery partnerId={partnerId} userId={userId} viewAsAffiliate={viewAsAffiliate} destination={current.value} label={current.label}/>
      </> : <Text c="dimmed" ta="center">No products or pages available.</Text>}
    </Stack>
  </Card>;
}
