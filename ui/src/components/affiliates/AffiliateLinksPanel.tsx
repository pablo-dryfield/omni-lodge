import portalStyles from '../partners/PartnerPortal.module.css';
import { useEffect, useMemo, useState } from "react";
import { ActionIcon, Alert, Autocomplete, Badge, Button, Card, CopyButton, Group, Loader, Modal, Select, SimpleGrid, Stack, Text, TextInput, Title, Tooltip } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconCheck, IconCopy, IconExternalLink, IconLink, IconPencil, IconPlus, IconTags } from "@tabler/icons-react";
import AffiliateTable from "./AffiliateTable";
import AffiliateLinksHelp from "./AffiliateLinksHelp";
import { fetchAffiliateLinks, checkAffiliateLink, saveAffiliateLink, type AffiliateLink, type AffiliateLinkAvailability, type AffiliateLinkField, type AffiliateLinkForm, type AffiliateLinksResponse } from "../../api/affiliates";
import { partnerApi, partnerError } from "../../api/partners";

const fields: Array<{ key: AffiliateLinkField; label: string; param: string }> = [
  { key: "utmSource", label: "Source", param: "utm_source" },
  { key: "utmMedium", label: "Medium", param: "utm_medium" },
  { key: "utmCampaign", label: "Campaign", param: "utm_campaign" },
];
const message = partnerError;
const centered = { input: { textAlign: "center" as const }, label: { width: "100%", textAlign: "center" as const } };
const previewUrl = (form: AffiliateLinkForm | null) => {
  if (!form) return "";
  try {
    const url = new URL(form.destinationUrl);
    if (url.protocol !== "https:") return "";
    for (const key of [...url.searchParams.keys()]) if (fields.some(field => field.param === key.toLowerCase())) url.searchParams.delete(key);
    fields.forEach(field => { if (form[field.key].trim()) url.searchParams.set(field.param, form[field.key].trim()); });
    return url.href;
  } catch { return ""; }
};
const copy = (value: string, label = "Copy link") => <CopyButton value={value}>{({ copied, copy: doCopy }) => <Tooltip label={copied ? "Copied" : label}><ActionIcon aria-label={label} color={copied ? "teal" : "blue"} variant="light" onClick={doCopy}>{copied ? <IconCheck size={17} /> : <IconCopy size={17} />}</ActionIcon></Tooltip>}</CopyButton>;

export default function AffiliateLinksPanel({ onSaved, viewAsAffiliate, scopeAffiliateId, partnerId }: { onSaved?: () => void; viewAsAffiliate?: number | null; scopeAffiliateId?: number; partnerId?: number }) {
  const mobile = useMediaQuery("(max-width: 48em)");
  const [data, setData] = useState<AffiliateLinksResponse | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<AffiliateLinkForm | null>(null), [availability, setAvailability] = useState<AffiliateLinkAvailability | null>(null);
  const [checking, setChecking] = useState(false), [saving, setSaving] = useState(false), [formError, setFormError] = useState<string | null>(null), [success, setSuccess] = useState(false);
  const [ownerFilter, setOwnerFilter] = useState("all");
  const readOnly = Boolean(viewAsAffiliate);
  useEffect(() => { let active = true; setLoading(true); setData(null); setError(null); const request = partnerId ? partnerApi.get<AffiliateLinksResponse>(partnerId, 'tracking-links', scopeAffiliateId ? { userId: scopeAffiliateId } : undefined) : fetchAffiliateLinks(viewAsAffiliate, scopeAffiliateId); request.then(value => { if (active) setData(value); }).catch(e => { if (active) setError(message(e)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [viewAsAffiliate, scopeAffiliateId, partnerId]);
  useEffect(() => {
    setAvailability(null); setFormError(null);
    if (!form || readOnly || !fields.every(field => form[field.key].trim()) || !form.userId) { setChecking(false); return; }
    let active = true; const controller = new AbortController(); setChecking(true);
    const timer = window.setTimeout(() => { const request = partnerId ? partnerApi.post<AffiliateLinkAvailability>(partnerId, 'tracking-links/check', form, controller.signal) : checkAffiliateLink(form, controller.signal); request.then(value => { if (active) setAvailability(value); }).catch(e => { if (active && !controller.signal.aborted) setFormError(message(e)); }).finally(() => { if (active) setChecking(false); }); }, 350);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [form, readOnly, partnerId]);
  const preview = useMemo(() => previewUrl(form), [form]);
  const owners = data?.users ?? [];
  const start = (link?: AffiliateLink) => {
    if (!data) return;
    const userId = link?.userId ?? scopeAffiliateId ?? (ownerFilter !== "all" ? Number(ownerFilter) : data.canManageAll ? owners.find(user => user.active)?.id ?? data.currentUserId : data.currentUserId);
    const owner = owners.find(user => user.id === userId);
    setForm({ id: link?.managedLink ? link.id : undefined, version: link?.managedLink ? link.version : undefined,
      userId, label: link?.label ?? "",
      destinationUrl: link?.destinationUrl ?? data.destinations[0]?.url ?? "",
      utmSource: (link?.utmSource ?? "").split(",")[0].trim() || (owner?.fullName ?? "").toLowerCase().replace(/\s+/g,"-"),
      utmMedium: (link?.utmMedium ?? "affiliate").split(",")[0].trim(),
      utmCampaign: (link?.utmCampaign ?? "").split(",")[0].trim() });
    setFormError(null); setSuccess(false);
  };
  const save = async () => {
    if (!form || readOnly) return;
    setSaving(true); setFormError(null);
    try { setData(partnerId ? await partnerApi.post<AffiliateLinksResponse>(partnerId, 'tracking-links', form) : await saveAffiliateLink(form)); setForm(null); setSuccess(true); onSaved?.(); } catch (e) { setFormError(message(e)); } finally { setSaving(false); }
  };
  const visible = (data?.links ?? []).filter(link => (!scopeAffiliateId || link.userId === scopeAffiliateId) && (ownerFilter === "all" || link.userId === Number(ownerFilter)));
  return <Stack gap="md">
    {error && <Alert color="red">{error}</Alert>}{success && <Alert color="teal">Link saved. You can copy it below.</Alert>}
    {loading && !data ? <Group justify="center" py="xl"><Loader/></Group> : data && <>
      {data.canManageAll && !scopeAffiliateId && <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Affiliate / staff" value={ownerFilter} onChange={value => setOwnerFilter(value ?? "all")} searchable data={[{ value: "all", label: "All affiliates and staff" }, ...owners.map(user => ({ value: String(user.id), label: `${user.fullName}${user.active ? "" : " (inactive)"}` }))]} styles={centered}/>}
      <Card withBorder radius="lg" p={{base:"sm",sm:"md"}}><AffiliateTable name="affiliate-links" rows={visible} rowKey={link => link.id} initialSort="name" columnFilters exportable footerExport
        toolbarTitle={<Group gap={mobile ? 4 : "xs"} justify="center" wrap="nowrap"><Title order={3} ta="center">{data.canManageAll && !scopeAffiliateId ? "Affiliate Links" : "My Links"}</Title><AffiliateLinksHelp/></Group>}
        toolbarActions={<Tooltip label="Create link"><ActionIcon size={36} variant="light" aria-label="Create link" onClick={() => start()} disabled={readOnly}><IconPlus size={19}/></ActionIcon></Tooltip>}
        empty="No links match these filters." columns={[
        { key: "name", label: "Link", value: link => [link.label ?? "Existing assignment", ...(link.url ? [new URL(link.url).hostname] : [])].join(" "), exportValue: link => [link.label ?? "Existing assignment", ...(link.url ? [new URL(link.url).hostname] : [])].join("\n"), render: link => <Stack gap={3} align="center"><Text fw={700}>{link.label ?? "Existing assignment"}</Text>{link.url && <Text component="a" href={link.url} target="_blank" rel="noopener noreferrer" size="xs" c="dimmed" lineClamp={1} maw={260}>{new URL(link.url).hostname}</Text>}</Stack> },
        ...(data.canManageAll && !scopeAffiliateId ? [{key:"owner",label:"Affiliate / staff",value:(link: AffiliateLink)=>link.ownerName}] : []),
        ...fields.map(field => ({ key: field.key, label: field.label, value: (link: AffiliateLink) => link[field.key] ?? "Any", render: (link: AffiliateLink) => <Text size="sm" ta="center" style={{ overflowWrap: "anywhere" }}>{link[field.key] ?? "Any"}</Text> })),
      ]} actions={link => <Group gap="xs" justify="center" wrap="nowrap">{link.url && <>{copy(link.url)}<ActionIcon component="a" href={link.url} target="_blank" rel="noopener noreferrer" variant="subtle" aria-label="Open tracking link"><IconExternalLink size={17}/></ActionIcon></>}
        <Tooltip label={link.managedLink ? "Edit link" : "Create a link using these tags"}><ActionIcon variant="light" disabled={readOnly} aria-label={link.managedLink ? "Edit link" : "Use these tags"} onClick={() => start(link)}>{link.managedLink ? <IconPencil size={17}/> : <IconLink size={17}/>}</ActionIcon></Tooltip>

      </Group>}/></Card>
    </>}
    <Modal className={portalStyles.portal} opened={Boolean(form)} onClose={() => !saving && setForm(null)} title={<Group gap="xs"><IconTags size={20}/><Text fw={700}>{form?.id ? "Edit tracking link" : "Create tracking link"}</Text></Group>} centered size="xl" fullScreen={Boolean(mobile)}>
      {form && data && <Stack gap="md">
        {data.canManageAll && !scopeAffiliateId && <Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Affiliate / staff" searchable required disabled={Boolean(form.id)} styles={centered} data={owners.filter(user => user.active || user.id===form.userId).map(user => ({value:String(user.id),label:user.fullName}))} value={String(form.userId)} onChange={value => value && setForm({...form,userId:Number(value)})}/>}
        <SimpleGrid cols={{base:1,sm:2}}><TextInput label="Link name" placeholder="Instagram bio" maxLength={120} required styles={centered} value={form.label} onChange={e=>setForm({...form,label:e.currentTarget.value})}/><Select classNames={{ input: portalStyles.centeredInput, option: portalStyles.centeredOption }} label="Website" styles={centered} data={data.destinations.map(site=>({value:site.url,label:site.label}))} value={data.destinations.find(site=>{try{return new URL(site.url).origin===new URL(form.destinationUrl).origin;}catch{return false;}})?.url??null} onChange={value=>value&&setForm({...form,destinationUrl:value})}/></SimpleGrid>
        <TextInput label="Destination page" required type="url" styles={centered} value={form.destinationUrl} onChange={e=>setForm({...form,destinationUrl:e.currentTarget.value})}/>
        <SimpleGrid cols={{base:1,sm:3}}>{fields.map(field=>{
          const known=data.hints[field.key]?.find(item=>item.value.toLowerCase()===form[field.key].trim().toLowerCase());
          const selectedValue=form[field.key].trim().toLowerCase();
          const owns=(userId:number)=>data.links.some(link=>link.userId===userId&&(link[field.key]??"").split(",").some(value=>value.trim().toLowerCase()===selectedValue));
          const hint=availability?.tags[field.key]??(selectedValue?{value:form[field.key],seenInBookings:known?.seenInBookings??false,assignedToSelf:owns(form.userId),assignedToOther:data.canManageAll?data.links.some(link=>link.userId!==form.userId&&(link[field.key]??"").split(",").some(value=>value.trim().toLowerCase()===selectedValue)):known?.assignedToOther??false}:null);
          return <Stack gap={5} key={field.key}><Autocomplete label={field.label} placeholder={field.key==="utmCampaign"?"instagram-bio":"Type or choose a tag"} required maxLength={field.key==="utmCampaign"?512:255} styles={centered} data={(data.hints[field.key]??[]).map(x=>x.value)} value={form[field.key]} onChange={value=>setForm({...form,[field.key]:value})}/>
            {hint && <Group justify="center" gap={4}><Badge size="xs" color={hint.seenInBookings?"blue":"gray"} variant="light">{hint.seenInBookings?"Seen in bookings":"New tag"}</Badge>{hint.assignedToSelf&&<Badge size="xs" color="teal" variant="light">Assigned to you</Badge>}{hint.assignedToOther&&<Badge size="xs" color="orange" variant="light">Used in other assignments</Badge>}</Group>}
          </Stack>;
        })}</SimpleGrid>
        {checking ? <Group justify="center" gap="xs"><Loader size="xs"/><Text size="sm" c="dimmed">Checking assignments…</Text></Group> : availability && <Alert color={availability.available?"teal":"red"} icon={availability.available?<IconCheck size={18}/>:<IconTags size={18}/>}>{availability.available ? "This tracking combination is available." : "This combination belongs to another affiliate. Choose different tags."}{data.canManageAll&&!availability.available&&<Text size="xs" mt={4}>{availability.conflicts.map(c=>owners.find(user=>user.id===c.userId)?.fullName??`Affiliate ${c.userId}`).join(", ")}</Text>}</Alert>}
        {formError&&<Alert color="red">{formError}</Alert>}
        <Card withBorder radius="md" bg="gray.0"><Stack gap="xs" align="center"><Text size="sm" fw={700}>Your tracking link</Text><Text size="sm" ta="center" style={{overflowWrap:"anywhere"}}>{preview||"Enter a valid destination page to preview your link."}</Text>{preview&&<Group gap="xs">{copy(preview)}<Button component="a" href={preview} target="_blank" rel="noopener noreferrer" variant="subtle" size="xs" leftSection={<IconExternalLink size={14}/>}>Open preview</Button></Group>}</Stack></Card>
        {!form.id&&<Text size="xs" c="dimmed" ta="center">New links apply to bookings received after the link is saved.</Text>}
        <Group justify="center"><Button variant="default" onClick={()=>setForm(null)} disabled={saving}>Cancel</Button><Button leftSection={<IconCheck size={16}/>} loading={saving} disabled={readOnly||checking||!availability?.available||!preview||!form.label.trim()} onClick={()=>void save()}>Save link</Button></Group>
      </Stack>}
    </Modal>
  </Stack>;
}
