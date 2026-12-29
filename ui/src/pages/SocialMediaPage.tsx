import {lazy,Suspense} from 'react';
import {Center,Loader,Stack,Tabs} from '@mantine/core';
import {IconApi,IconBrandInstagram,IconLayoutKanban,IconCalendarTime} from '@tabler/icons-react';
import {useSearchParams} from 'react-router-dom';
import {PageAccessGuard} from '../components/access/PageAccessGuard';
import {useModuleAccess} from '../hooks/useModuleAccess';
import {useAppSelector} from '../store/hooks';
const Planner=lazy(()=>import('./SocialMediaContentBoard'));
const Publishing=lazy(()=>import('./SocialPublishingPage'));
const Gallery=lazy(()=>import('./SocialGalleryPage'));
const Meta=lazy(()=>import('./MetaApiControlPage'));
export default function SocialMediaPage(){
  const [params,setParams]=useSearchParams();const gallery=useModuleAccess('social-gallery'),meta=useModuleAccess('meta-api-control'),content=useModuleAccess('social-media-content');
  const role=useAppSelector(s=>s.session.roleSlug);const isAdmin=['admin','administrator','owner'].includes(role??'');
  const section=params.get('section')??'planner';const active=section==='publishing'&&content.canView?'publishing':section==='gallery'&&gallery.canView?'gallery':section==='meta'&&meta.canView&&isAdmin?'meta':'planner';
  return <PageAccessGuard pageSlug="social-media"><Stack><Tabs value={active} onChange={value=>setParams(p=>{p.set('section',value??'planner');return p;})}>
    <Tabs.List justify="center"><Tabs.Tab value="planner" leftSection={<IconLayoutKanban size={18}/>}>Planner</Tabs.Tab>
      {content.canView&&<Tabs.Tab value="publishing" leftSection={<IconCalendarTime size={18}/>}>Publishing</Tabs.Tab>}
      {gallery.canView&&<Tabs.Tab value="gallery" leftSection={<IconBrandInstagram size={18}/>}>Instagram Gallery</Tabs.Tab>}
      {meta.canView&&isAdmin&&<Tabs.Tab value="meta" leftSection={<IconApi size={18}/>}>Meta Controls</Tabs.Tab>}</Tabs.List>
  </Tabs><Suspense fallback={<Center p="xl"><Loader/></Center>}>{active==='publishing'?<Publishing/>:active==='gallery'?<Gallery/>:active==='meta'?<Meta/>:<Planner/>}</Suspense></Stack></PageAccessGuard>;
}
