import {render,screen,fireEvent,waitFor,act} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import BookingCommunications from './BookingCommunications';
import ConversationPanel from './ConversationPanel';
import TaskWhatsApp from '../assistantManagerTasks/TaskWhatsApp';
import {messageApi} from '../../api/messageCenter';
import {useModuleAccess} from '../../hooks/useModuleAccess';
jest.mock('../../hooks/useModuleAccess');
jest.mock('./Composer',()=>({__esModule:true,default:()=>null}));
jest.mock('../../api/messageCenter',()=>({messageApi:{bookingContact:jest.fn(),bookingConversations:jest.fn(),bookingDeliveries:jest.fn(),detail:jest.fn(),read:jest.fn(),taskContext:jest.fn(),refreshBookingEmail:jest.fn(),importPreview:jest.fn()},messageError:(e:Error)=>e.message}));
const view=(ui:React.ReactNode)=>render(<MantineProvider><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}>{ui}</QueryClientProvider></MantineProvider>);
beforeAll(()=>{window.matchMedia=query=>({matches:false,media:query,onchange:null,addListener:()=>{},removeListener:()=>{},addEventListener:()=>{},removeEventListener:()=>{},dispatchEvent:()=>true});global.ResizeObserver=class{observe(){} unobserve(){} disconnect(){}};});
beforeEach(()=>{
 jest.clearAllMocks();(useModuleAccess as jest.Mock).mockReturnValue({ready:true,canView:true,canCreate:false,canUpdate:false});
 (messageApi.bookingConversations as jest.Mock).mockResolvedValue({rows:[],imports:[],hasMore:false,contact:{phone:'+48123456789',email:'guest@example.test'},mailboxes:[]});
 (messageApi.bookingDeliveries as jest.Mock).mockResolvedValue({rows:[],hasMore:false});
 (messageApi.bookingContact as jest.Mock).mockResolvedValue({contact:{email:'guest@example.test',phone:null},mailboxes:[]});
 (messageApi.read as jest.Mock).mockResolvedValue({});
});
it('shows the actual WhatsApp message, number and failed attempt without Gmail or any sending controls',async()=>{
 (messageApi.bookingConversations as jest.Mock).mockResolvedValue({rows:[{id:'chat',channel:'whatsapp',address:'+48123456789'}],imports:[],hasMore:false,contact:{phone:'+48123456789'}});
 (messageApi.detail as jest.Mock).mockResolvedValue({id:'chat',channel:'whatsapp',address:'+48123456789',messages:[{id:'m',providerId:'wamid.test',at:'2026-12-19T12:00:00Z',direction:'outbound',text:'Hi Alex, thanks for joining us!',status:'failed',error:'Meta delivery failed (131026)'}]});
 (messageApi.bookingDeliveries as jest.Mock).mockResolvedValue({rows:[{id:'d',name:'Customer feedback',address:'+48123456789',at:'2026-12-19T12:00:00Z',status:'failed',error:'Recipient unreachable',draft:{text:'Saved submitted draft'}}]});
 view(<BookingCommunications bookingId={42001} channel="whatsapp" readOnly/>);
 expect(await screen.findByText('Hi Alex, thanks for joining us!')).toBeInTheDocument();
 expect(screen.getAllByText('+48123456789').length).toBeGreaterThan(0);
 expect(screen.getByText('Meta delivery failed (131026)')).toBeInTheDocument();
 await waitFor(()=>expect(screen.getByText('Recipient unreachable')).toBeVisible());
 expect(messageApi.detail).toHaveBeenCalledWith('chat',false);
 expect(messageApi.refreshBookingEmail).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'Reply'})).not.toBeInTheDocument();
});
it('retains the email preview while a Gmail refresh never finishes',async()=>{
 (messageApi.bookingContact as jest.Mock).mockResolvedValue({contact:{email:'guest@example.test',phone:null},mailboxes:['primary']});
 (messageApi.bookingConversations as jest.Mock).mockResolvedValue({rows:[],imports:[{id:'77',subject:'Booking BR-12345',at:'2026-12-19T12:00:00Z'}],hasMore:false,contact:{email:'guest@example.test'},mailboxes:['primary']});
 (messageApi.refreshBookingEmail as jest.Mock).mockImplementation(()=>new Promise(()=>{}));
 (messageApi.importPreview as jest.Mock).mockResolvedValue({message:{id:'import:77',providerId:'abc',at:'2026-12-19T12:00:00Z',direction:'inbound',text:'Retained email body',html:'<h1>Saved email preview</h1>',processing:{id:77,ingestionStatus:'failed',failureReason:'Parser could not read date',events:[]}}});
 view(<BookingCommunications bookingId={12} channel="email"/>);
 expect(await screen.findByTitle('Email import:77')).toBeInTheDocument();
 expect(screen.getByText('Parser could not read date')).toBeInTheDocument();
 await waitFor(()=>expect(messageApi.refreshBookingEmail).toHaveBeenCalledWith(12,'primary',undefined));
});
it('resolves existing task sources on the server even when old task metadata has no booking ID',async()=>{
 (messageApi.taskContext as jest.Mock).mockResolvedValue({bookingId:42001,conversationId:null});
 view(<TaskWhatsApp taskLogId={4101}/>);
 await waitFor(()=>expect(messageApi.bookingConversations).toHaveBeenCalledWith(42001,0,'whatsapp',expect.any(AbortSignal)));
 expect(messageApi.taskContext).toHaveBeenCalledWith(4101);
});
it('does not request customer communications without permission',async()=>{
 (useModuleAccess as jest.Mock).mockReturnValue({ready:true,canView:false});
 view(<TaskWhatsApp taskLogId={4101}/>);
 expect(screen.getByText(/Message Center access is required/)).toBeInTheDocument();expect(messageApi.taskContext).not.toHaveBeenCalled();
});

it('loads additional provider mail with its cursor rather than silently stopping at the first page',async()=>{
 (messageApi.bookingContact as jest.Mock).mockResolvedValue({contact:{email:'guest@example.test',phone:null},mailboxes:['primary']});
 (messageApi.bookingConversations as jest.Mock).mockResolvedValue({rows:[],imports:[],hasMore:false,contact:{email:'guest@example.test'},mailboxes:['primary']});
 (messageApi.refreshBookingEmail as jest.Mock).mockResolvedValueOnce({nextCursor:'page-2',warnings:[]}).mockResolvedValueOnce({nextCursor:null,warnings:[]});
 view(<BookingCommunications bookingId={12} channel="email"/>);
 fireEvent.click(await screen.findByRole('button',{name:'More matching primary mail'}));
 await waitFor(()=>expect(messageApi.refreshBookingEmail).toHaveBeenLastCalledWith(12,'primary','page-2'));
});

it('searches Gmail before a slow stored lookup finishes, then shows the saved preview once',async()=>{
 (messageApi.bookingContact as jest.Mock).mockResolvedValue({contact:{email:'guest@example.test',phone:null},mailboxes:['primary','backup']});
 let finish:(value:unknown)=>void=()=>undefined;
 (messageApi.bookingConversations as jest.Mock).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 (messageApi.refreshBookingEmail as jest.Mock).mockImplementation(()=>new Promise(()=>{}));
 (messageApi.importPreview as jest.Mock).mockResolvedValue({message:{id:'import:77',providerId:'abc',at:'2026-12-19T12:00:00Z',direction:'inbound',text:'Saved unique email'}});
 view(<BookingCommunications bookingId={12} channel="email"/>);
 await waitFor(()=>expect(messageApi.refreshBookingEmail).toHaveBeenCalledWith(12,'primary',undefined));
 expect(messageApi.refreshBookingEmail).toHaveBeenCalledWith(12,'backup',undefined);
 const email={id:'77',messageId:'abc',subject:'Booking BR-12345',at:'2026-12-19T12:00:00Z'};
 act(()=>finish({rows:[],imports:[email,email],hasMore:false,contact:{email:'guest@example.test'},mailboxes:['primary','backup']}));
 expect(await screen.findByText('Saved unique email')).toBeInTheDocument();
 expect(screen.getAllByText('Saved unique email')).toHaveLength(1);
});

it('shows a newer saved email reply after the initial live refresh has completed',async()=>{
 const email=(text:string)=>({id:'email-chat',channel:'email',address:'guest@example.test',messages:[{id:'m',providerId:'abc',at:'2026-12-19T12:00:00Z',direction:'inbound',text}]});
 (messageApi.detail as jest.Mock).mockImplementation((_id:string,refresh:boolean)=>Promise.resolve(email(refresh?'Full email body':'Saved snippet')));
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 render(<MantineProvider><QueryClientProvider client={client}><ConversationPanel id="email-chat" readOnly/></QueryClientProvider></MantineProvider>);
 expect(await screen.findByText('Full email body')).toBeInTheDocument();
 act(()=>{client.setQueryData(['mc-detail','email-chat'],email('New customer reply'),{updatedAt:Date.now()+1000});});
 expect(await screen.findByText('New customer reply')).toBeInTheDocument();
 expect(screen.queryByText('Full email body')).not.toBeInTheDocument();
});

it('removes an import copy after opening its Gmail thread archives the same message',async()=>{
 let archived=false;
 const chat={id:'dedup-chat',channel:'email',subject:'Gmail conversation',address:'guest@example.test',lastMessageAt:'2026-12-19T13:00:00Z'};
 (messageApi.bookingConversations as jest.Mock).mockImplementation(()=>Promise.resolve({rows:[chat],imports:archived?[]:[{id:'77',messageId:'abc',subject:'Older imported email',at:'2026-12-19T12:00:00Z'}],hasMore:false,contact:{email:'guest@example.test'},mailboxes:[]}));
 (messageApi.detail as jest.Mock).mockImplementation((_id:string,refresh:boolean)=>{
  if(refresh)archived=true;
  return Promise.resolve({...chat,messages:[{id:'m',providerId:'abc',at:'2026-12-19T12:00:00Z',direction:'inbound',text:refresh?'Live Gmail body':'Saved Gmail snippet'}]});
 });
 view(<BookingCommunications bookingId={12} channel="email" readOnly/>);
 expect(await screen.findByText('Live Gmail body')).toBeInTheDocument();
 await waitFor(()=>expect(screen.queryByRole('button',{name:'Older imported email'})).not.toBeInTheDocument());
 expect((messageApi.bookingConversations as jest.Mock).mock.calls.length).toBeGreaterThan(1);
});
