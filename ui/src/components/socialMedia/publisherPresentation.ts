import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
dayjs.extend(utc);dayjs.extend(timezone);
export const publicationLabels:Record<string,string>={preview:'Awaiting Approval',approved:'Scheduled',processing:'Processing',published:'Published',failed:'Failed',unknown:'Outcome Unknown',cancelled:'Cancelled',blocked:'Needs Attention',missed:'Missed'};
export const publicationColor=(status:string)=>status==='published'?'teal':['failed','unknown','blocked','missed'].includes(status)?'red':status==='cancelled'?'gray':status==='preview'?'violet':'blue';
export function publicationDate(value:string|null,zone:string){
  if(!value)return '—';
  return new Intl.DateTimeFormat('en-GB',{timeZone:zone,day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}).format(new Date(value));
}
export function publicationSchedule(value:Date|null,zone:string){
  if(!value||!Number.isFinite(value.getTime()))throw new Error('Choose a publication date and time.');
  const wall=dayjs(value).format('YYYY-MM-DD HH:mm:ss'),parsed=dayjs.tz(wall,zone);
  if(parsed.format('YYYY-MM-DD HH:mm:ss')!==wall)throw new Error('This local time does not exist in the selected timezone. Choose another time.');
  return parsed.toISOString();
}
export function publicationPicker(value:string,zone:string){
  const wall=dayjs(value).tz(zone);return new Date(wall.year(),wall.month(),wall.date(),wall.hour(),wall.minute(),wall.second());
}
export function defaultPublicationCaption(caption:string,hashtags:string[]){
  const existing=new Set((caption.match(/#[\p{L}\p{N}_]+/gu)??[]).map(t=>t.toLocaleLowerCase()));
  const extra=[...new Set(hashtags.map(t=>'#'+t.trim().replace(/^#+/,'')))].filter(t=>t.length>1&&!existing.has(t.toLocaleLowerCase()));
  return [caption.trim(),extra.join(' ')].filter(Boolean).join('\n\n');
}
