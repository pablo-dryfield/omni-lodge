import { useEffect, useState } from "react";
import { Alert, Button, Checkbox, CopyButton, Select, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { IconCheck, IconCode } from "@tabler/icons-react";
import { fetchAffiliateLinks, type AffiliateLinksResponse } from "../../api/affiliates";
import { partnerApi } from "../../api/partners";
import type { AffiliatePhoto, PhotoScope } from "../../api/affiliatePhotos";
import { photoHtml } from "./photoHtml";
import { photoDescription } from "./photoDescriptions";

export type EmbedScope = PhotoScope & {
  viewAsAffiliate?: number | null;
  // Undefined when browsing Photos, null when the editor has no valid link yet.
  draftLink?: string | null;
};

type Props = EmbedScope & { photo: AffiliatePhoto; title: string; width: number; height: number };
type Link = { value: string; label: string; url: string };

export default function PhotoEmbed({ photo, title, width, height, partnerId, userId, viewAsAffiliate, draftLink }: Props) {
  const [alt, setAlt] = useState(() => photoDescription(photo.url, photo.alt || title));
  const [caption, setCaption] = useState(() => {
    // Homepage and NYE page galleries use the product's original description.
    const crawl = /\bpub crawl\b/i;
    if (crawl.test(title) || crawl.test(photo.alt)) return "Krakow Pub Crawl";
    return title === "Homepage" || alt === title ? "" : title.split(" · ")[0];
  });
  const [includeDraft, setIncludeDraft] = useState(true);
  const [links, setLinks] = useState<Link[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const inEditor = draftLink !== undefined;

  useEffect(() => {
    if (inEditor) return;
    let active = true;
    const request = partnerId
      ? partnerApi.get<AffiliateLinksResponse>(partnerId, "tracking-links", { userId })
      : fetchAffiliateLinks(viewAsAffiliate);
    request.then(data => {
      if (!active) return;
      setLinks(data.links.flatMap(link => {
        if (!link.url || !link.managedLink || (userId && link.userId !== userId)) return [];
        const name = [data.canManageAll && link.ownerName, link.label || link.utmCampaign, new URL(link.url).hostname]
          .filter(Boolean).join(" · ");
        return [{ value: link.id, label: name, url: link.url }];
      }));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [inEditor, partnerId, userId, viewAsAffiliate]);

  const href = inEditor ? (includeDraft ? draftLink ?? undefined : undefined) : links?.find(link => link.value === selected)?.url;
  const html = photoHtml({ src: photo.url, alt, caption, href, width, height });

  return <Stack gap="sm">
    {inEditor ? (draftLink
      ? <Checkbox label="Use this tracking link" checked={includeDraft} onChange={event => setIncludeDraft(event.currentTarget.checked)}
          description={includeDraft ? "Save the tracking link before publishing this HTML." : undefined}/>
      : <Text size="sm" c="dimmed">Image only. Complete the tracking fields and check availability to make it clickable.</Text>)
      : failed ? <Alert color="orange">Saved links could not load. The image is still available without a link.</Alert>
      : <Select label="Tracking link" placeholder={links ? "Image only" : "Loading links…"} searchable clearable
          clearButtonProps={{ "aria-label": "Remove tracking link" }}
          disabled={!links?.length} value={selected} onChange={setSelected} data={links ?? []}
          nothingFoundMessage="No matching links" comboboxProps={{ withinPortal: false }}/>}
    {href && <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>{href}</Text>}
    <Textarea label="Alt text" required autosize minRows={2} maxRows={4} value={alt} onChange={event => setAlt(event.currentTarget.value)}
      description={href ? "Describe the photo and the link destination." : "Describe what is visible in the photo."}/>
    <TextInput label="Caption (optional)" placeholder="Visible description below the photo" value={caption}
      onChange={event => setCaption(event.currentTarget.value)}/>
    <Textarea label="HTML" readOnly value={html} rows={3} onFocus={event => event.currentTarget.select()}
      styles={{ input: { fontFamily: "monospace", fontSize: "0.8rem" } }}/>
    <CopyButton key={html} value={html}>{({ copied, copy }) =>
      <Button fullWidth onClick={copy} disabled={!html} leftSection={copied ? <IconCheck size={17}/> : <IconCode size={17}/>}>
        {copied ? "Copied" : "Copy HTML"}
      </Button>}
    </CopyButton>
  </Stack>;
}
