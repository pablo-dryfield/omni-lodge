import type {CompetitorOverview} from '../api/competitors';
import {competitorLanguageLabel,competitorListingLanguage} from './competitorListingLanguage';

export const competitorPlatformSources=(data:CompetitorOverview,platformId:number,language='all')=>data.sources.filter(s=>
  s.platformId===platformId&&data.config.competitors.some(c=>c.id===s.competitorId&&c.enabled)
  &&(language==='all'||competitorListingLanguage(s.url)===language));

export function competitorChartSeries(data:CompetitorOverview,platformId:number,language='all'){
  const sources=competitorPlatformSources(data,platformId,language);
  const multiple=sources.some(s=>sources.filter(other=>other.competitorId===s.competitorId).length>1);
  return sources.map((s,index)=>({sourceKey:s.key,key:multiple?s.key:s.competitorId,colorIndex:multiple?index:data.config.competitors.filter(c=>c.enabled).findIndex(c=>c.id===s.competitorId),
    name:[data.config.competitors.find(c=>c.id===s.competitorId)?.name,multiple?competitorLanguageLabel(s.url):''].filter(Boolean).join(' · ')}));
}

export function competitorPlatformCoverage(data:CompetitorOverview,platformId:number,language='all'){
  const crawls=data.config.competitors.filter(c=>c.enabled),sources=competitorPlatformSources(data,platformId,language);
  const source=(id:string)=>sources.filter(s=>s.competitorId===id);
  return {total:crawls.length,
    current:crawls.filter(c=>{const enabled=source(c.id).filter(s=>s.enabled);return enabled.length>0&&enabled.every(s=>s.latest?.date===data.today);}).length,
    missing:crawls.filter(c=>!source(c.id).length).map(c=>c.name),
    failed:crawls.filter(c=>source(c.id).some(s=>s.enabled&&s.check?.status==='failed')).map(c=>c.name)};
}

export function competitorChartData(data:CompetitorOverview,platformId:number,metric:string,language='all'){
  const series=competitorChartSeries(data,platformId,language),byDate=new Map<string,Record<string,string|number|null>>();
  for(let d=new Date(data.start+'T12:00:00Z');d.toISOString().slice(0,10)<=data.today;d.setUTCDate(d.getUTCDate()+1)){
    const date=d.toISOString().slice(0,10);byDate.set(date,{date,...Object.fromEntries(series.map(s=>[s.key,null]))});
  }
  for(const row of data.snapshots){const source=series.find(s=>s.sourceKey===row.sourceKey),point=byDate.get(row.date);
    if(source&&point)point[source.key]=metric==='rating'?(row.rating===null?null:row.rating*5/row.ratingMax):row.reviewCount;
  }
  return [...byDate.values()];
}
