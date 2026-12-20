import {useEffect,useMemo,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {useSearchParams} from 'react-router-dom';
import {Alert,Anchor,Avatar,Badge,Button,Group,Loader,Pagination,Paper,Select,SimpleGrid,Stack,Text,TextInput,Title} from '@mantine/core';
import {IconExternalLink,IconRefresh,IconSearch,IconStarFilled} from '@tabler/icons-react';
import dayjs from 'dayjs';
import axios from '../../utils/axiosInstance';
import {competitorLanguageOptions} from '../../utils/competitorListingLanguage';
import ReviewArchivePanel from './ReviewArchivePanel';

type PublicReview={id:string;name:string;date:string;rating:number;ratingMax:number;originalLanguage:string;originalComment:string|null;variants:Record<string,{comment:string|null;url:string}>};
type CivitatisData={provider:'civitatis';observedAt:string;partial:boolean;sources:Array<{url:string;language:string;reviewCount:number;rating:number;ratingMax:number}>;reviews:PublicReview[]};
type FreeTourData={provider:'freetour';mode:'tripadvisor';observedAt:string;sourceUrl:string;tripadvisorUrl:string;displayedExternalCount:number|null};
const languageName=(value:string)=>competitorLanguageOptions.find(l=>l.value===value)?.label??value;
const errorMessage=(error:unknown)=>{const e=error as {response?:{data?:{error?:string}};message?:string};return e.response?.data?.error??e.message??'Reviews could not be loaded.';};

export default function PublicActivityReviews({provider}:{provider:'civitatis'|'freetour'}){
  const [params,setParams]=useSearchParams();
  const query=useQuery({queryKey:['own-public-reviews',provider],queryFn:async()=>(await axios.get<CivitatisData|FreeTourData>(`/reviews/public/${provider}`)).data,retry:false,staleTime:60000});
  const [search,setSearch]=useState(''),[sort,setSort]=useState('newest'),[minimum,setMinimum]=useState('0'),[page,setPage]=useState(1);
  const requested=params.get('reviewLanguage');
  const language=requested&&competitorLanguageOptions.some(l=>l.value===requested)?requested:'original';
  const data=query.data;
  const filtered=useMemo(()=>{
    if(data?.provider!=='civitatis')return [];
    const text=search.trim().toLocaleLowerCase();
    return data.reviews.filter(r=>r.rating>=Number(minimum)&&(!text||[r.name,r.originalComment,...Object.values(r.variants).map(v=>v.comment)].some(v=>v?.toLocaleLowerCase().includes(text))))
      .sort((a,b)=>sort==='oldest'?a.date.localeCompare(b.date):sort==='highest'?b.rating-a.rating||b.date.localeCompare(a.date):sort==='lowest'?a.rating-b.rating||b.date.localeCompare(a.date):b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
  },[data,search,sort,minimum]);
  useEffect(()=>setPage(1),[provider,search,sort,minimum,language]);
  const name=provider==='civitatis'?'Civitatis':'FreeTour';
  return <Stack gap="md" align="stretch">
    <Paper withBorder radius="lg" p="lg"><Stack align="center" gap="sm"><Title order={3}>{name} Reviews</Title>
      <Button variant="light" leftSection={<IconRefresh size={16}/>} loading={query.isFetching} onClick={()=>void query.refetch()}>Refresh</Button>
      {data&&<Text size="xs" c="dimmed">Checked {new Date(data.observedAt).toLocaleString('en-GB',{timeZone:'Europe/Warsaw'})} · Europe/Warsaw</Text>}
    </Stack></Paper>
    {query.isLoading&&<Group justify="center" p="lg"><Loader/><Text>Loading {name} reviews…</Text></Group>}
    {query.isError&&<Alert color="red" title={`Unable to refresh ${name} reviews`}>{errorMessage(query.error)}</Alert>}
    {data?.provider==='freetour'&&<>
      <Alert color="blue" title="Tripadvisor reviews linked by FreeTour">
        This FreeTour listing currently displays Tripadvisor reviews{data.displayedExternalCount!==null?` (${data.displayedExternalCount.toLocaleString()} on its page)`:''}. The existing Tripadvisor archive is shown below; no duplicate reviews or staff credit are created.
        <Group justify="center" mt="sm"><Anchor href={data.sourceUrl} target="_blank" rel="noopener noreferrer">Open FreeTour listing</Anchor><Anchor href={data.tripadvisorUrl} target="_blank" rel="noopener noreferrer">Open Tripadvisor listing</Anchor><Button variant="light" onClick={()=>setParams(p=>{const n=new URLSearchParams(p);n.set('tab','tripadvisor');return n;})}>Open Tripadvisor Reviews</Button></Group>
      </Alert>
      <ReviewArchivePanel platform="tripadvisor" canManage={false} autoSync={false}/>
    </>}
    {data?.provider==='civitatis'&&<>
      {data.partial&&<Alert color="blue" title="Public review preview">These are the verified reviews available on the public listing pages. This preview does not establish a complete review history and does not change the review archive, deletions or staff credit.</Alert>}
      <Paper withBorder radius="lg" p="md"><SimpleGrid cols={{base:1,sm:2,lg:4}}>
        <TextInput label="Search" leftSection={<IconSearch size={16}/>} value={search} onChange={e=>setSearch(e.currentTarget.value)} placeholder="Name or review text"/>
        <Select label="Display Language" value={language} data={[{value:'original',label:'Original'},...competitorLanguageOptions]} onChange={v=>setParams(p=>{const n=new URLSearchParams(p);if(v&&v!=='original')n.set('reviewLanguage',v);else n.delete('reviewLanguage');return n;})}/>
        <Select label="Rating" value={minimum} onChange={v=>setMinimum(v??'0')} data={[{value:'0',label:'All Ratings'},...['5','4','3','2','1'].map(v=>({value:v,label:`${v}+ / 5`}))]}/>
        <Select label="Sort" value={sort} onChange={v=>setSort(v??'newest')} data={[{value:'newest',label:'Newest First'},{value:'oldest',label:'Oldest First'},{value:'highest',label:'Highest Rating'},{value:'lowest',label:'Lowest Rating'}]}/>
      </SimpleGrid></Paper>
      <SimpleGrid cols={{base:1,sm:2,lg:3}}>{filtered.slice((page-1)*12,page*12).map(review=>{
        const selected=language==='original'?null:review.variants[language];
        const comment=selected?.comment??review.originalComment;
        const shownLanguage=selected?.comment?language:review.originalLanguage;
        const source=selected?.url??Object.values(review.variants)[0]?.url;
        return <Paper key={review.id} withBorder radius="lg" p="md" data-testid={`civitatis-review-${review.id}`}><Stack align="center" gap="sm">
          <Avatar radius="xl">{review.name.slice(0,2).toLocaleUpperCase()}</Avatar><Title order={4} ta="center">{review.name}</Title>
          <Group justify="center"><Badge color="yellow" leftSection={<IconStarFilled size={12}/>}>{review.rating} / {review.ratingMax}</Badge><Badge variant="light">{languageName(shownLanguage)}</Badge></Group>
          <Text size="sm" c="dimmed">{dayjs(review.date).format('D MMM YYYY')}</Text>
          <Text ta="center" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{comment??'Rating without a comment'}</Text>
          {source&&<Anchor href={source} target="_blank" rel="noopener noreferrer" size="sm"><Group gap={5}>View Listing<IconExternalLink size={14}/></Group></Anchor>}
          <Text size="xs" c="dimmed">Review #{review.id}</Text>
        </Stack></Paper>;
      })}</SimpleGrid>
      {!filtered.length&&<Text ta="center" c="dimmed" p="xl">No Reviews Found</Text>}
      <Group justify="center"><Text size="sm" c="dimmed">{filtered.length.toLocaleString()} reviews</Text>{filtered.length>12&&<Pagination value={page} onChange={setPage} total={Math.ceil(filtered.length/12)}/>}</Group>
    </>}
  </Stack>;
}
