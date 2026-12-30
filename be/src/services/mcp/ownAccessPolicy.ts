export function mcpOwnAccessRoute(method:string,url:string):boolean{
  const path=url.split('?')[0].replace(/\/+$/,'');
  const uuid='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
  if(method==='GET'&&path==='/api/mcp/manage/connections')return true;
  if(method==='DELETE'&&new RegExp(`^/api/mcp/manage/connections/${uuid}$`).test(path))return true;
  return ['GET','POST'].includes(method)&&new RegExp(`^/api/mcp/manage/(?:authorization|actions)/${uuid}$`).test(path);
}
