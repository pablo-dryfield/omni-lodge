import type {MetaApiConfig} from '../config/metaApiConfig.js';
import type {MetaApiRequest} from './metaApiPolicy.js';
import {metaCredential,type MetaTransportResult} from './metaApiTransport.js';

/** Streamable HTTP supports either JSON or SSE. Stop at our response, even if the SSE connection stays open. */
export async function readMetaMcpResponse(response:Response,id:number):Promise<Record<string,any>>{
  const reader=response.body?.getReader();if(!reader)throw new Error('Empty MCP response');
  const sse=response.headers.get('content-type')?.includes('text/event-stream');const decoder=new TextDecoder();let text='',total=0;
  try{
    for(;;){
      const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>4*1024*1024)throw new Error('MCP response too large');text+=decoder.decode(part.value,{stream:true});
      if(sse){
        const events=text.split(/\r?\n\r?\n/);text=events.pop()??'';
        for(const event of events){const data=event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
          if(!data)continue;const value=JSON.parse(data);if(value.id===id)return value;}
      }
    }
    if(sse)throw new Error('MCP response incomplete');const data=JSON.parse(text);if(data.id!==id)throw new Error('MCP response mismatch');return data;
  }finally{await reader.cancel().catch(()=>undefined);}
}
export async function performMetaMcpRequest(c:MetaApiConfig,r:MetaApiRequest,fetchImpl:typeof fetch=fetch):Promise<MetaTransportResult>{
  const token=metaCredential(c,r.credential);let session:string|null=null;let submitted=false;
  const call=async(method:string,params:unknown,id?:number)=>{
    const response=await fetchImpl(c.mcpEndpoint,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream',
      'MCP-Protocol-Version':'2025-03-26',...(session?{'MCP-Session-Id':session}:{})},body:JSON.stringify({jsonrpc:'2.0',method,params,...(id===undefined?{}:{id})}),redirect:'error',signal:AbortSignal.timeout(c.timeoutMs??30000)});
    if(!response.ok)throw new Error('MCP provider rejected');
    if(response.headers.get('MCP-Session-Id'))session=response.headers.get('MCP-Session-Id');
    if(id===undefined){await response.body?.cancel();return {};}
    return readMetaMcpResponse(response,id);
  };
  try{
    const initialized=await call('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'OmniLodge',version:'1.0'}},1);
    if(initialized.error)throw new Error('MCP initialization rejected');await call('notifications/initialized',{});
    let result:Record<string,any>;
    if(r.method==='GET')result=await call('tools/list',{...(r.query.cursor?{cursor:r.query.cursor}:{})},2);
    else {submitted=true;result=await call('tools/call',{name:r.body.name,arguments:r.body.arguments??{}},2);}
    const failed=Boolean(result.error||result.result?.isError);
    return {httpStatus:200,data:result.result??result,errorCode:failed?'mcp_tool_error':null,message:failed?'The Meta MCP tool reported an error. Inspect its saved result.':null,uncertain:submitted&&failed};
  }catch{return {httpStatus:null,data:null,errorCode:'mcp_transport',message:submitted?'The MCP tool outcome is uncertain. Check Meta before preparing another call.':'The official Meta MCP connection did not complete.',uncertain:submitted};}
}
