import {randomUUID} from 'node:crypto';
import HttpError from '../../errors/HttpError.js';
import {createMcpDelegation,type FixedApiRequest} from './delegation.js';
import {mcpSettings} from './settings.js';
import {assertMcpApiRequest,redactMcpResult} from './safety.js';

export type ApiOutcome={status:number;data:unknown};
export class McpUncertainOutcome extends Error{
  readonly reference=randomUUID();
  constructor(){super('The action outcome is uncertain. Check its history before taking another action; do not retry automatically.');this.name='McpUncertainOutcome';}
}
/** Same process API over its bootstrap loopback port. Never accepts a model
 * supplied host, redirects, headers, cookies or bearer credentials. */
export async function callMcpApi(accessToken:string,request:FixedApiRequest):Promise<ApiOutcome>{
  assertMcpApiRequest(request.method,request.path,request.body);
  const settings=await mcpSettings(),port=Number(process.env.PORT??3001);
  if(!Number.isSafeInteger(port)||port<1||port>65535)throw new HttpError(503,'Application API port is not configured.');
  const delegation=await createMcpDelegation(accessToken,request);
  let response:Response,raw:string;
  try{
    response=await fetch(`http://127.0.0.1:${port}${request.path}`,{method:request.method,redirect:'manual',signal:AbortSignal.timeout(settings.timeoutMs),
      headers:{authorization:`Bearer ${delegation}`,'content-type':'application/json','user-agent':'OmniLodge-MCP/1'},
      ...(['GET'].includes(request.method)?{}:{body:JSON.stringify(request.body??{})})});
    if(response.status>=300&&response.status<400)throw new Error('Registered API redirected.');
    const reader=response.body?.getReader(),chunks:Uint8Array[]=[];let size=0;
    if(reader)for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>settings.responseBytes){await reader.cancel();throw new HttpError(413,'Narrow or paginate this response.');}chunks.push(value);}
    raw=Buffer.concat(chunks).toString('utf8');
  }catch(error){if(request.write)throw new McpUncertainOutcome();if(error instanceof HttpError)throw error;throw new HttpError(503,'The application did not respond. Retry this read later.');}
  if(response.status>=500){if(request.write)throw new McpUncertainOutcome();throw new HttpError(503,'The application could not complete this read.');}
  let data:unknown=null;
  if(raw){try{data=JSON.parse(raw);}catch{if(request.write)throw new McpUncertainOutcome();throw new HttpError(502,'This capability needs a registered file or document response adapter.');}}
  return {status:response.status,data:redactMcpResult(data)};
}
