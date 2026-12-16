import { useEffect, useMemo, useState } from "react";
import { Combobox, Select, SimpleGrid, Text, Textarea, TextInput, useCombobox } from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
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
  return [
    { group: "Products", items: (choices?.products ?? []).map(item => ({ ...item, value: "product:" + item.id })) },
    { group: "Other Pages", items: (choices?.pages ?? []).map(item => ({ ...item, value: "page:" + item.url })) },
  ].filter(group => group.items.length);
}

type DestinationOption = { value: string; label: string; url: string };

function DestinationPicker({ choices, failed, selected, onSelect }: {
  choices: AffiliateLinkChoices | null;
  failed: boolean;
  selected: DestinationOption | null;
  onSelect: (item: DestinationOption | null) => void;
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
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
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
    const option = results.flatMap(group => group.items).find(item => item.value === value);
    if (option) {
      onSelect(option);
      store.closeDropdown();
    }
  };

  return <Combobox store={store} onOptionSubmit={submit} shadow="sm">
    <Combobox.Target withExpandedAttribute>
      <TextInput label="Product or Page (Optional)" styles={centered} classNames={{ input: styles.centeredInput }}
        placeholder={!choices && !failed ? "Loading…" : store.dropdownOpened ? "Search products or pages" : "None"}
        disabled={!groups.length} value={store.dropdownOpened ? search : selected?.label ?? ""}
        error={failed ? "Suggestions unavailable. You can still enter a destination below." : undefined}
        onFocus={() => store.openDropdown()} onClick={() => store.openDropdown()} onBlur={() => store.closeDropdown()}
        onChange={event => {
          store.openDropdown();
          store.resetSelectedOption();
          setSearch(event.currentTarget.value);
        }}
        rightSectionPointerEvents={selected ? "all" : "none"}
        rightSection={selected
          ? <Combobox.ClearButton aria-label="Clear product or page" aria-hidden={false} tabIndex={0}
              onClear={() => { onSelect(null); store.closeDropdown(); }} />
          : <Combobox.Chevron />} />
    </Combobox.Target>
    <Combobox.Dropdown>
      <Combobox.Options aria-label="Products and pages" mah="min(45dvh, 340px)" style={{ overflowY: "auto", overscrollBehavior: "contain", scrollPaddingTop: 42 }}>
        {results.map(({ group, items }) => {
          const open = expanded.includes(group);
          const Chevron = open ? IconChevronDown : IconChevronRight;
          const color = group === "Products" ? "blue" : "violet";
          const heading = { className: styles.destinationHeading, bg: color + ".0", c: color + ".9", fw: 600 };
          return <Combobox.Group key={group} aria-label={group}>
            {searching ? <Text {...heading} size="sm" py="xs">{group}</Text> : (
              <Combobox.Option {...heading} value={group} aria-label={(open ? "Collapse " : "Expand ") + group} mih={42}>
                <Chevron size={17} aria-hidden />{group}
              </Combobox.Option>
            )}
            {(open || searching) && items.map(item =>
              <Combobox.Option key={item.value} value={item.value} active={selected?.value === item.value}
                ta="center" style={{ overflowWrap: "anywhere" }}>
                <Text size="sm" fw={500}>{item.label}</Text>
                <Text size="xs" c="dimmed">{item.url.replace(/^https:\/\//, "")}</Text>
              </Combobox.Option>
            )}
          </Combobox.Group>;
        })}
        {!results.length && <Combobox.Empty>No matching products or pages</Combobox.Empty>}
      </Combobox.Options>
    </Combobox.Dropdown>
  </Combobox>;
}

export default function AffiliateDestinationFields({ partnerId, userId, sites, url, onChange }: Props) {
  const [choices, setChoices] = useState<AffiliateLinkChoices | null>(null);
  const [failed, setFailed] = useState(false);
  // Several products share a homepage. Only remember an explicit choice in this editor.
  const [selected, setSelected] = useState<DestinationOption | null>(null);
  const owner = partnerId ? userId : undefined;
  const site = siteFor(url, sites);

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
      <DestinationPicker choices={choices} failed={failed} selected={selected} onSelect={item => {
        setSelected(item);
        const next = item?.url ?? site;
        if (next) onChange(next);
      }} />
    </SimpleGrid>
    <Textarea label="Destination page" required inputMode="url" autoCapitalize="none" spellCheck={false}
      autosize minRows={1} maxRows={4} maxLength={2048} styles={centered} value={url}
      onChange={event => changeUrl(event.currentTarget.value.replace(/[\r\n]/g, ""))} />
  </>;
}
