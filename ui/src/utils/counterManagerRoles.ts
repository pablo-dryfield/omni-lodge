export function isCounterAdministratorRole(value:string|null|undefined):boolean {
  return ['admin','administrator','owner'].includes(String(value??'').trim().toLowerCase());
}
export function isCounterManagerRole(value:string|null|undefined):boolean {
  const slug=String(value??'').trim().toLowerCase().replace(/[\s_]+/g,'-');
  return isCounterAdministratorRole(slug)||['manager','assistant-manager','assistantmanager','assist-manager'].includes(slug);
}
