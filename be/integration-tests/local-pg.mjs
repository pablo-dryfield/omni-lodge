/** Fresh synthetic test databases only. Never defaults to an application DB. */
export function localPgOptions(){
  if(process.env.WORKSPACE_TEST_ADMIN_URL){
    const url=new URL(process.env.WORKSPACE_TEST_ADMIN_URL);
    if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!['postgres:','postgresql:'].includes(url.protocol))throw new Error('Tests require local PostgreSQL.');
    process.env.DB_HOST=url.hostname==='[::1]'?'::1':url.hostname;process.env.DB_PORT=url.port||'5432';process.env.DB_USER=decodeURIComponent(url.username);process.env.DB_PASSWORD=decodeURIComponent(url.password);
  }
  if(!['127.0.0.1','localhost','::1'].includes(process.env.DB_HOST))throw new Error('Tests require explicitly configured local PostgreSQL.');
  return {host:process.env.DB_HOST,port:Number(process.env.DB_PORT||5432),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:'postgres'};
}
