import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import MetaReplyComposer from './MetaReplyComposer';
import MetaAttachments from './MetaAttachments';
import {metaInboxApi,type MetaConversation,type MetaReply,type MetaStatus} from '../../api/metaInbox';
jest.mock('../../api/metaInbox',()=>({metaInboxApi:{result:jest.fn(),prepare:jest.fn(),send:jest.fn(),review:jest.fn(),upload:jest.fn(),attachment:jest.fn()}}));
jest.mock('../../api/messageCenter',()=>({messageError:(e:Error)=>e.message}));
const api=metaInboxApi as jest.Mocked<typeof metaInboxApi>;
const conversation:MetaConversation={id:'00000000-0000-4000-8000-000000000001',channel:'instagram',account:'meta:instagram:123',address:'555',name:'Synthetic guest',subject:null,bookingIds:[],lastMessageAt:new Date().toISOString(),lastInboundAt:new Date().toISOString(),lastOutboundAt:null,optedInAt:null,optedOutAt:null,unread:true};
const status:MetaStatus={enabled:true,humanAgent:false,uploadMb:25,channels:[{channel:'instagram',configured:true,valid:null,checkedAt:null}]};
const saved=(patch:Partial<MetaReply>={}):MetaReply=>({id:'saved-reply',conversationId:conversation.id,status:'prepared',draft:{text:'A checked reply',humanAgent:false,replyTo:null},providerId:null,digest:'immutable-digest',canConfirm:true,...patch});
const show=(props:Partial<React.ComponentProps<typeof MetaReplyComposer>>={})=>render(<MantineProvider><MetaReplyComposer conversation={conversation} status={status} onClose={jest.fn()} onSent={jest.fn()} {...props}/></MantineProvider>);
beforeEach(()=>{
  jest.clearAllMocks();sessionStorage.clear();
  Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn()}))});
  global.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
  let id=0;Object.defineProperty(window,'crypto',{configurable:true,value:{randomUUID:()=>`00000000-0000-4000-8000-${String(++id).padStart(12,'0')}`}});
  URL.createObjectURL=jest.fn().mockReturnValue('blob:synthetic');URL.revokeObjectURL=jest.fn();
});
afterEach(()=>jest.useRealTimers());
it('requires a separate immutable preview and explicit send confirmation',async()=>{
  api.prepare.mockResolvedValue(saved());api.send.mockResolvedValue(saved({status:'sent'}));show();
  fireEvent.change(screen.getByLabelText('Message'),{target:{value:'A checked reply'}});fireEvent.click(screen.getByRole('button',{name:'Preview Reply'}));
  await screen.findByRole('button',{name:'Confirm & Send'});expect(api.send).not.toHaveBeenCalled();
  expect(api.prepare).toHaveBeenCalledWith(expect.objectContaining({conversationId:conversation.id,text:'A checked reply'}));
  fireEvent.click(screen.getByRole('button',{name:'Confirm & Send'}));await screen.findByRole('button',{name:'New Reply'});
  expect(api.send).toHaveBeenCalledTimes(1);expect(api.send).toHaveBeenCalledWith('saved-reply','immutable-digest');
  fireEvent.click(screen.getByRole('button',{name:'New Reply'}));expect(screen.getByLabelText('Message')).toHaveValue('');
});
it('restores a pending attempt using read-only status polling, never another send',async()=>{
  jest.useFakeTimers();api.result.mockResolvedValue(saved({status:'sending'}));sessionStorage.setItem('omni-meta-reply:'+conversation.id,'saved-reply');show();
  expect(await screen.findByRole('button',{name:'Refresh Status'})).toBeInTheDocument();
  await act(async()=>{jest.advanceTimersByTime(5000);});expect(api.result).toHaveBeenCalledTimes(2);expect(api.send).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();
});
it('keeps an uncertain result blocked until an administrator records a review',async()=>{
  api.result.mockResolvedValue(saved({status:'unknown',canReview:false}));show({attemptId:'saved-reply'});
  await screen.findByText(/outcome is unconfirmed/);expect(screen.queryByRole('button',{name:'Confirm & Send'})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'Edit Reply'})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'Reconcile'})).not.toBeInTheDocument();expect(api.send).not.toHaveBeenCalled();
});
it('rejects a restored attempt for a different conversation before displaying a send button',async()=>{
  api.result.mockResolvedValue(saved({conversationId:'another-conversation'}));show({attemptId:'saved-reply'});
  await screen.findByText('The saved reply belongs to a different conversation.');expect(screen.queryByRole('button',{name:'Confirm & Send'})).not.toBeInTheDocument();
});
it('blocks a closed reply window and invalidates a preview when it is edited',async()=>{
  const {unmount}=show({conversation:{...conversation,lastInboundAt:'2000-01-01T00:00:00Z'}});fireEvent.change(screen.getByLabelText('Message'),{target:{value:'Old window'}});expect(screen.getByRole('button',{name:'Preview Reply'})).toBeDisabled();unmount();
  api.prepare.mockResolvedValue(saved());show();fireEvent.change(screen.getByLabelText('Message'),{target:{value:'A checked reply'}});fireEvent.click(screen.getByRole('button',{name:'Preview Reply'}));await screen.findByRole('button',{name:'Edit Reply'});
  fireEvent.click(screen.getByRole('button',{name:'Edit Reply'}));fireEvent.change(screen.getByLabelText('Message'),{target:{value:'Changed reply'}});expect(screen.queryByRole('button',{name:'Confirm & Send'})).not.toBeInTheDocument();expect(sessionStorage.getItem('omni-meta-reply:'+conversation.id)).toBeNull();
});
it('downloads a protected attachment only after a click and releases its preview URL',async()=>{
  api.attachment.mockResolvedValue(new Blob(['synthetic'],{type:'image/png'}));
  const {unmount}=render(<MantineProvider><MetaAttachments attachments={[{type:'image',name:'Guest photo',available:true}]} conversation={conversation.id} providerId="provider-1" onError={jest.fn()}/></MantineProvider>);
  expect(api.attachment).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Guest photo'}));
  await waitFor(()=>expect(URL.createObjectURL).toHaveBeenCalledTimes(1));expect(api.attachment).toHaveBeenCalledWith(conversation.id,'provider-1',0);unmount();expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
});
