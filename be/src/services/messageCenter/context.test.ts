jest.mock('./store.js',()=>({rows:jest.fn(),publicConversation:(v:unknown)=>v}));
jest.mock('../bookings/gmailClient.js',()=>({getGmailClient:jest.fn(),hasBackupGmailAccount:()=>true}));
jest.mock('./email.js',()=>({syncEmailThread:jest.fn(),emailReadOptions:async()=>({timeout:10000,retry:false})}));
jest.mock('./policy.js',()=>({...jest.requireActual('./policy.js'),contactKey:(_c:string,v:string)=>v}));
import {rows} from './store';
import {getGmailClient} from '../bookings/gmailClient';
import {syncEmailThread} from './email';
import {bookingConversations,bookingEmailSearch,refreshBookingEmail,bookingMailboxContact} from './context';
beforeEach(()=>jest.resetAllMocks());
it('reads WhatsApp directly without Gmail or an email import query, even with legacy refresh=1',async()=>{
 (rows as jest.Mock).mockResolvedValueOnce([{email:'guest@example.test',phone:'+48123456789',reference:'GYG123456'}]).mockResolvedValueOnce([]);
 const result=await bookingConversations(12,true,0,'whatsapp');
 expect(getGmailClient).not.toHaveBeenCalled();expect(syncEmailThread).not.toHaveBeenCalled();
 expect(rows).toHaveBeenCalledTimes(2);expect(result.imports).toEqual([]);expect(result.contact.phone).toBe('+48123456789');
 expect((rows as jest.Mock).mock.calls[1][1].channel).toBe('whatsapp');
});
it('keeps reference-only imports and pages independently from cached conversations',async()=>{
 (rows as jest.Mock).mockResolvedValueOnce([{email:null,phone:null,reference:'BR-1234567890',lastMessage:'abc'}])
  .mockResolvedValueOnce([{conversations:[],imports:Array.from({length:26},(_,id)=>({id:String(id)}))}]);
 const result=await bookingConversations(12,false,25,'email');
 expect(result.imports).toHaveLength(25);expect(result.hasMore).toBe(true);
 expect((rows as jest.Mock).mock.calls[1][1]).toMatchObject({offset:25,lastMessage:'abc',refPattern:'(^|[^[:alnum:]])BR-1234567890([^[:alnum:]]|$)'});
 expect(getGmailClient).not.toHaveBeenCalled();
});
it('provides configured mailboxes independently from expensive archive matching',async()=>{
 (rows as jest.Mock).mockResolvedValueOnce([{email:'guest@example.test',phone:null}]);
 expect(await bookingMailboxContact(12)).toEqual({contact:{email:'guest@example.test',phone:null},mailboxes:['primary','backup']});
 expect(rows).toHaveBeenCalledTimes(1);expect(getGmailClient).not.toHaveBeenCalled();
});
it('refreshes retained links even when Gmail search fails, without replaying ingestion',async()=>{
 (rows as jest.Mock).mockResolvedValueOnce([{email:'guest@example.test',reference:'BR-1234',lastMessage:'abc'}])
  .mockResolvedValueOnce([{message_id:'abc',thread_id:'def'}]).mockResolvedValueOnce([]);
 const list=jest.fn().mockRejectedValue(new Error('Gmail unavailable'));
 (getGmailClient as jest.Mock).mockReturnValue({users:{threads:{list}}});
 (syncEmailThread as jest.Mock).mockResolvedValue({id:'saved-chat'});
 const result=await refreshBookingEmail(12,'primary');
 expect(result.warnings[0]).toContain('Gmail unavailable');expect(result.nextCursor).toBeNull();
 expect(syncEmailThread).toHaveBeenCalledWith('primary','def',true);
});
it('searches both customer correspondence and booking references, without shared notification addresses',()=>{
 expect(bookingEmailSearch('guest@example.test','GYG12345')).toBe('in:anywhere {from:guest@example.test to:guest@example.test cc:guest@example.test "GYG12345"}');
 expect(bookingEmailSearch('friends@pubcrawl.pl','GYG12345')).toBe('in:anywhere {"GYG12345"}');
 expect(bookingEmailSearch(null,null)).toBeNull();
});
it('returns the provider cursor and per-thread refresh errors instead of hiding saved messages',async()=>{
 (rows as jest.Mock).mockResolvedValueOnce([{email:'guest@example.test',reference:'BR-1234'}]);
 const list=jest.fn().mockResolvedValue({data:{threads:[{id:'abc'}],nextPageToken:'next-page'}});
 (getGmailClient as jest.Mock).mockReturnValue({users:{threads:{list}}});
 (syncEmailThread as jest.Mock).mockRejectedValue(new Error('Mailbox timed out'));
 const result=await refreshBookingEmail(12,'primary','prior-page');
 expect(list).toHaveBeenCalledWith(expect.objectContaining({pageToken:'prior-page',maxResults:5}),{timeout:10000,retry:false});
 expect(result.nextCursor).toBe('next-page');expect(result.warnings[0]).toContain('Mailbox timed out');
});
