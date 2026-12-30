import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import axios from '../utils/axiosInstance';
import {useAppSelector} from '../store/hooks';
import McpConnections from './McpConnections';
import McpActionReview from './McpActionReview';
jest.mock('../utils/axiosInstance',()=>({get:jest.fn(),post:jest.fn(),delete:jest.fn()}));
jest.mock('../store/hooks',()=>({useAppSelector:jest.fn(()=>1)}));
const api=axios as jest.Mocked<typeof axios>;
const operation='12345678-1234-4234-8234-123456789abc';
function show(path:string){return render(<MantineProvider><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><MemoryRouter initialEntries={[path]}><Routes><Route path="/mcp/connect" element={<McpConnections/>}/><Route path="/mcp/actions/:id" element={<McpActionReview/>}/></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);}
beforeEach(()=>{
  jest.resetAllMocks();
  (useAppSelector as jest.Mock).mockReturnValue(1);
  Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,onchange:null,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()}))});
  global.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
});
it('does not disconnect a connection until its separate confirmation',async()=>{
  api.get.mockResolvedValue({data:{enabled:true,serverUrl:'https://example.invalid/api/mcp',connections:[{id:operation,clientName:'Test connection',scopes:['app:read'],createdAt:'2026-12-30T12:00:00Z',expiresAt:'2099-12-31T12:00:00Z',revokedAt:null}]}});
  api.delete.mockResolvedValue({data:{revoked:true}});show('/mcp/connect');
  fireEvent.click(await screen.findByRole('button',{name:'Disconnect',exact:true}));expect(api.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}));expect(api.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Disconnect',exact:true}));fireEvent.click(screen.getByRole('button',{name:'Confirm Disconnect'}));
  await waitFor(()=>expect(api.delete).toHaveBeenCalledWith(`/mcp/manage/connections/${operation}`));
});
it('loads consent without automatically approving an account connection',async()=>{
  api.get.mockResolvedValue({data:{clientName:'Test client',scopes:['app:read','offline_access'],companyId:operation,expiresAt:'2099-12-31T12:00:00Z'}});
  show('/mcp/connect?request='+operation);expect(await screen.findByText('Test client')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith('/mcp/manage/authorization/'+operation);expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'Decline'})).toBeInTheDocument();expect(screen.getByText('Read permitted data')).toBeInTheDocument();
});
it('approves only the displayed preview hash and never executes the business action',async()=>{
  const preview={id:operation,capability:'synthetic.change',status:'prepared',expiresAt:'2099-12-31T12:00:00Z',previewHash:'a'.repeat(64),summary:'Review synthetic change',before:{value:1},change:{note:'<img src=x onerror=alert(1)>'},effects:['This is a synthetic action.'],errorReference:null};
  api.get.mockResolvedValueOnce({data:preview}).mockResolvedValue({data:{...preview,status:'approved'}});api.post.mockResolvedValue({data:{status:'approved'}});
  show('/mcp/actions/'+operation);fireEvent.click(await screen.findByRole('button',{name:'Approve This Exact Action'}));
  await waitFor(()=>expect(api.post).toHaveBeenCalledWith('/mcp/manage/actions/'+operation,{allow:true,previewHash:preview.previewHash}));
  expect(await screen.findByText(/Return to ChatGPT to execute this operation/)).toBeInTheDocument();expect(api.post).toHaveBeenCalledTimes(1);expect(screen.queryByRole('img',{hidden:true})).not.toBeInTheDocument();
});
it('does not offer approval or execution for an uncertain previous attempt',async()=>{
  api.get.mockResolvedValue({data:{id:operation,capability:'synthetic.change',status:'unknown',expiresAt:'2026-12-30T12:00:00Z',previewHash:'a'.repeat(64),summary:'Review interrupted action',before:{},change:{},effects:[],errorReference:'synthetic-reference'}});
  show('/mcp/actions/'+operation);expect(await screen.findByText(/Do not repeat this action/)).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Approve This Exact Action'})).not.toBeInTheDocument();expect(api.post).not.toHaveBeenCalled();
});
it('shows the actual saved email in an isolated preview without sending or auto-approving it',async()=>{
  api.get.mockResolvedValue({data:{id:operation,capability:'messages.send_saved_email',status:'prepared',expiresAt:'2099-12-31T12:00:00Z',previewHash:'b'.repeat(64),summary:'Queue saved email for booking #7',before:{},change:{recipient:'guest@example.test',account:'primary',bookingId:7,subject:'Your meeting point',textBody:'Meet at the confirmed point',htmlBody:'<html><body><script>window.parent.alert(1)</script><img src="https://tracker.invalid/private"><p>Meet at the confirmed point</p></body></html>',reason:'Requested reminder'},effects:[],errorReference:null}});
  show('/mcp/actions/'+operation);
  const frame=await screen.findByTitle('Reviewed Email Preview');
  expect(frame).toHaveAttribute('sandbox','');expect(frame).toHaveAttribute('referrerpolicy','no-referrer');
  expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");expect(frame.getAttribute('srcdoc')).toContain('img-src data:');
  expect(screen.getByText('guest@example.test')).toBeInTheDocument();expect(screen.getByText('Your meeting point')).toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalled();expect(screen.queryByRole('img',{hidden:true})).not.toBeInTheDocument();
});
