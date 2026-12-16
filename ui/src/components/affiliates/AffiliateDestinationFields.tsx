import { useEffect, useMemo, useState } from "react";
import { Button, Combobox, Group, Select, SimpleGrid, Text, Textarea, TextInput, useCombobox } from "@mantine/core";
import { IconCheck, IconChevronDown, IconChevronRight, IconHome, IconPhoto } from "@tabler/icons-react";
import { PhotoGallery } from "./AffiliatePhotos";
import { fetchAffiliateLinkChoices, type AffiliateLinkChoices, type AffiliateLinksResponse } from "../../api/affiliates";
import { partnerApi } from "../../api/partners";
import styles from "../partners/PartnerPortal.module.css";

type Props = {
  partnerId?: number;
  userId: number;
  onPreviewChange: (open: boolean) => void;
  draftLink: string | null;
  sites: AffiliateLinksResponse["destinations"];
  url: string;
  onChange: (url: string) => void;
};

const centered = { input: { textAlign: "center" as const }, label: { width: "100%", textAlign: "center" as const } };
const selectClasses = { input: styles.centeredInput, option: styles.centeredOption };

export const websiteHomepage = (site?: string) => site ? new URL("/", site).href : "";

function siteFor(url: string, sites: Props["sites"]) {
  try {
    const { origin } = new URL(url);
    return sites.find(site => new URL(site.url).origin === origin)?.url ?? null;
  } catch {
    return null; // A URL being typed may be incomplete.
  }
}

function optionsFor(choices: AffiliateLinkChoices | null) {
  return [
    { group: "Products", items: (choices?.products ?? []).map(item => ({ ...item, value: "product:" + item.id })) },
    { group: "Other Pages", items: (choices?.pages ?? []).map(item => ({ ...item, value: "page:" + item.url })) },
  ].filter(group => group.items.length);
}

type DestinationOption = { value: string; label: string; url: string };

function DestinationPicker({ choices, failed, homepageUrl, url, selected, onSelect }: {
  choices: AffiliateLinkChoices | null;
  failed: boolean;
  homepageUrl: string;
  url: string;
  selected: DestinationOption | null;
  onSelect: (item: DestinationOption) => void;
}) {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const store = useCombobox({
    onDropdownClose: () => {
      store.resetSelectedOption();
      setExpanded([]);
      setSearch("");
    },
  });
  const groups = useMemo(() => optionsFor(choices), [choices]);
  const homepage = { value: "homepage", label: "Homepage", url: homepageUrl };
  // Saved links contain just a URL. Prefer Homepage for shared roots and never
  // rewrite a manual destination when the suggestions finish loading.
  const current = selected ?? (homepageUrl && (url === homepageUrl || url + "/" === homepageUrl)
    ? homepage
    : groups.flatMap(group => group.items).find(item => item.url === url));
  const isHomepage = current?.value === homepage.value;
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const showHomepage = homepageUrl && words.every(word => "homepage".includes(word));
  const results = searching ? groups.map(({ group, items }) => ({
    group,
    items: items.filter(item => {
      const text = (item.label + " " + item.url).toLowerCase();
      return words.every(word => text.includes(word));
    }),
  })).filter(group => group.items.length) : groups;

  const submit = (value: string) => {
    if (groups.some(group => group.group === value)) {
      setExpanded(current => current.includes(value) ? current.filter(key => key !== value) : [...current, value]);
      return;
    }
    const option = value === homepage.value ? homepage
      : results.flatMap(group => group.items).find(item => item.value === value);
    if (option) {
      onSelect(option);
      store.closeDropdown();
    }
  };

  return <Combobox store={store} onOptionSubmit={submit} shadow="sm" withinPortal={false}>
    <Combobox.Target withExpandedAttribute>
      <TextInput label="Product or Page" required styles={centered} classNames={{ input: styles.centeredInput }}
        placeholder="Search products or pages"
        value={store.dropdownOpened ? search : current?.label ?? (url ? "Custom URL" : "")}
        error={failed ? "Suggestions unavailable. You can still enter a destination below." : undefined}
        onFocus={() => store.openDropdown()} onClick={() => store.openDropdown()} onBlur={() => store.closeDropdown()}
        onChange={event => {
          store.openDropdown();
          store.resetSelectedOption();
          setSearch(event.currentTarget.value);
        }}
        rightSectionPointerEvents="none" rightSection={<Combobox.Chevron />} />
    </Combobox.Target>
    <Combobox.Dropdown>
      <Combobox.Options aria-label="Products and pages" mah="min(45dvh, 340px)" style={{ overflowY: "auto", overscrollBehavior: "contain", scrollPaddingTop: 42 }}>
        {showHomepage && <Combobox.Option value={homepage.value} className={styles.destinationHeading}
          pos="relative" active={isHomepage} aria-selected={isHomepage} fw={600} mih={42}>
          <IconHome size={17} aria-hidden />{homepage.label}
          {isHomepage && <IconCheck size={17} aria-hidden style={{ insetInlineStart: "auto", insetInlineEnd: 12 }} />}
        </Combobox.Option>}
        {results.map(({ group, items }) => {
          const open = expanded.includes(group);
          const Chevron = open ? IconChevronDown : IconChevronRight;
          const color = group === "Products" ? "blue" : "violet";
          const heading = { className: styles.destinationHeading, bg: color + ".0", c: color + ".9", fw: 600 };
          return <Combobox.Group key={group} role="group" aria-label={group}>
            {searching ? <Text {...heading} size="sm" py="xs">{group}</Text> : (
              <Combobox.Option {...heading} value={group} aria-label={(open ? "Collapse " : "Expand ") + group} mih={42}>
                <Chevron size={17} aria-hidden />{group}
              </Combobox.Option>
            )}
            {(open || searching) && items.map(item =>
              <Combobox.Option key={item.value} value={item.value} active={current?.value === item.value}
                ta="center" style={{ overflowWrap: "anywhere" }}>
                <Text size="sm" fw={500}>{item.label}</Text>
                <Text size="xs" c="dimmed">{item.url.replace(/^https:\/\//, "")}</Text>
              </Combobox.Option>
            )}
          </Combobox.Group>;
        })}
        {!choices && !failed && <Combobox.Empty>Loading products and pages…</Combobox.Empty>}
        {choices && !showHomepage && !results.length && <Combobox.Empty>No matching products or pages</Combobox.Empty>}
      </Combobox.Options>
    </Combobox.Dropdown>
  </Combobox>;
}

export default function AffiliateDestinationFields({ partnerId, userId, sites, url, onChange, onPreviewChange, draftLink }: Props) {
  const [choices, setChoices] = useState<AffiliateLinkChoices | null>(null);
  const [failed, setFailed] = useState(false);
  // Several products share a homepage. Only remember an explicit choice in this editor.
  const [selected, setSelected] = useState<DestinationOption | null>(null);
  const owner = partnerId ? userId : undefined;
  const site = siteFor(url, sites);
  const [lastSite, setLastSite] = useState<string | null>(null);
  const [showPhotos, setShowPhotos] = useState(false);
  const home = websiteHomepage(site ?? lastSite ?? sites[0]?.url);
  const gallery = selected ?? (home && (url === home || url + "/" === home)
    ? { value: "page:" + home, label: "Homepage" }
    : optionsFor(choices).flatMap(group => group.items).find(option => option.url === url));

  useEffect(() => {
    let active = true;
    setChoices(null);
    setFailed(false);
    setSelected(null);
    setShowPhotos(false);
    const request = partnerId
      ? partnerApi.get<AffiliateLinkChoices>(partnerId, "tracking-links/destinations", { userId: owner })
      : fetchAffiliateLinkChoices();
    request.then(result => { if (active) setChoices(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [partnerId, owner]);

  const changeUrl = (value: string) => {
    if (site) setLastSite(site);
    setSelected(null);
    onChange(value);
  };

  return <>
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Select label="Website" styles={centered} classNames={selectClasses} allowDeselect={false}
        data={sites.map(item => ({ value: item.url, label: item.label }))}
        value={site ?? (url ? null : lastSite)} onChange={value => { if (value) changeUrl(websiteHomepage(value)); }} />
      <DestinationPicker choices={choices} failed={failed} selected={selected} url={url}
        homepageUrl={home} onSelect={item => {
          setSelected(item.value === "homepage" ? null : item);
          onChange(item.url);
        }} />
    </SimpleGrid>
    <Textarea label="Destination page" required inputMode="url" autoCapitalize="none" spellCheck={false}
      autosize minRows={1} maxRows={4} maxLength={2048} styles={centered} value={url}
      onChange={event => changeUrl(event.currentTarget.value.replace(/[\r\n]/g, ""))} />
    {gallery && <>
      <Group justify="center">
        <Button size="xs" variant="light" leftSection={<IconPhoto size={16}/>} aria-expanded={showPhotos}
          onClick={() => setShowPhotos(open => !open)}>{showPhotos ? "Hide photos" : "View photos"}</Button>
      </Group>
      {showPhotos && <PhotoGallery destination={gallery.value} label={gallery.label} partnerId={partnerId} userId={owner} onPreviewChange={onPreviewChange} draftLink={draftLink}/>}
    </>}
  </>;
}
