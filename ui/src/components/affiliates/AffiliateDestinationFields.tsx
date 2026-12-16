import { useEffect, useMemo, useState } from "react";
import { Select, SimpleGrid, Text, Textarea } from "@mantine/core";
import { fetchAffiliateLinkChoices, type AffiliateLinkChoices, type AffiliateLinksResponse } from "../../api/affiliates";
import { partnerApi } from "../../api/partners";
import styles from "../partners/PartnerPortal.module.css";

type Props = {
  partnerId?: number;
  userId: number;
  sites: AffiliateLinksResponse["destinations"];
  url: string;
  onChange: (url: string) => void;
};

const centered = { input: { textAlign: "center" as const }, label: { width: "100%", textAlign: "center" as const } };
const selectClasses = { input: styles.centeredInput, option: styles.centeredOption };

function siteFor(url: string, sites: Props["sites"]) {
  try {
    const { origin } = new URL(url);
    return sites.find(site => new URL(site.url).origin === origin)?.url ?? null;
  } catch {
    return null; // A URL being typed may be incomplete.
  }
}

function optionsFor(choices: AffiliateLinkChoices | null) {
  const groups = [
    { group: "Products", items: (choices?.products ?? []).map(item => ({ ...item, value: "product:" + item.id })) },
    { group: "Other Pages", items: (choices?.pages ?? []).map(item => ({ ...item, value: "page:" + item.url })) },
  ].filter(group => group.items.length);
  const urls = new Map(groups.flatMap(group => group.items.map(item => [item.value, item.url] as const)));
  return { groups, urls };
}

export default function AffiliateDestinationFields({ partnerId, userId, sites, url, onChange }: Props) {
  const [choices, setChoices] = useState<AffiliateLinkChoices | null>(null);
  const [failed, setFailed] = useState(false);
  // Several products share a homepage. Only remember an explicit choice in this editor.
  const [selected, setSelected] = useState<string | null>(null);
  const owner = partnerId ? userId : undefined;
  const site = siteFor(url, sites);
  const { groups, urls } = useMemo(() => optionsFor(choices), [choices]);

  useEffect(() => {
    let active = true;
    setChoices(null);
    setFailed(false);
    setSelected(null);
    const request = partnerId
      ? partnerApi.get<AffiliateLinkChoices>(partnerId, "tracking-links/destinations", { userId: owner })
      : fetchAffiliateLinkChoices();
    request.then(result => { if (active) setChoices(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [partnerId, owner]);

  const changeUrl = (value: string) => {
    setSelected(null);
    onChange(value);
  };

  return <>
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Select label="Website" styles={centered} classNames={selectClasses} allowDeselect={false}
        data={sites.map(item => ({ value: item.url, label: item.label }))}
        value={site} onChange={value => { if (value) changeUrl(value); }} />
      <Select label="Product or page (optional)" styles={centered} classNames={selectClasses}
        placeholder={!choices && !failed ? "Loading…" : "None"}
        disabled={!groups.length} searchable clearable
        clearButtonProps={{ "aria-label": "Clear product or page", "aria-hidden": false, tabIndex: 0 }}
        error={failed ? "Suggestions unavailable. You can still enter a destination below." : undefined}
        value={selected} data={groups} nothingFoundMessage="No matching products or pages"
        filter={({ search }) => {
          const words = search.toLowerCase().trim().split(/\s+/);
          return groups.map(group => ({
            ...group,
            items: group.items.filter(item => {
              const text = (item.label + " " + item.url).toLowerCase();
              return words.every(word => text.includes(word));
            }),
          })).filter(group => group.items.length);
        }}
        renderOption={({ option }) => <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
          <Text size="sm" fw={500}>{option.label}</Text>
          <Text size="xs" c="dimmed">{urls.get(option.value)?.replace(/^https:\/\//, "")}</Text>
        </div>}
        onChange={key => {
          setSelected(key);
          const next = key ? urls.get(key) : site;
          if (next) onChange(next);
        }} />
    </SimpleGrid>
    <Textarea label="Destination page" required inputMode="url" autoCapitalize="none" spellCheck={false}
      autosize minRows={1} maxRows={4} maxLength={2048} styles={centered} value={url}
      onChange={event => changeUrl(event.currentTarget.value.replace(/[\r\n]/g, ""))} />
  </>;
}
