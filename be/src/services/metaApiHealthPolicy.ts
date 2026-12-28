export type MetaConnectionHealth={valid?:boolean|null;expiresAt?:unknown;dataAccessExpiresAt?:unknown;authorizedAt?:unknown;renewedAt?:unknown;checkedAt?:unknown;errorCode?:unknown};
const day=86400000;
export const metaDate=(v:unknown):number=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
export function metaHealthIssue(health:MetaConnectionHealth,now:number,warningDays:number):string|null{
  if(health.errorCode==='renewal_uncertain')return 'renewal_uncertain';
  if(health.valid===false)return 'reconnect_required';
  if([health.expiresAt,health.dataAccessExpiresAt].some(v=>metaDate(v)<=now))return 'expired';
  if(health.valid!==true)return 'check_required';
  if(metaDate(health.dataAccessExpiresAt)<=now+warningDays*day)return 'data_access_expiring';
  if(metaDate(health.expiresAt)<=now+warningDays*day)return 'token_expiring';
  return null;
}
export function canAutoRenewMetaToken(kind:string,health:MetaConnectionHealth,now:number,beforeDays:number):boolean{
  const expiry=metaDate(health.expiresAt),issued=metaDate(health.renewedAt??health.authorizedAt);
  return ['threads','instagram'].includes(kind)&&health.valid===true&&health.errorCode!=='renewal_uncertain'
    &&Number.isFinite(issued)&&now-issued>=day&&expiry>now&&expiry<=now+beforeDays*day;
}
