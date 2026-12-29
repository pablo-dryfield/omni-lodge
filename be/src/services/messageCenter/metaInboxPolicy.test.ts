import {normalizeMetaInboxEntry,metaReplyWindow,metaMessageId,metaMediaUrl,metaSocialUrl,nextMetaDeliveryStatus,messageContainsBookingReference} from './metaInboxPolicy.js';
const now=Date.parse('2026-12-29T12:00:00Z');
const entry=(patch:Record<string,unknown>={})=>({id:'100',time:now,messaging:[{sender:{id:'200'},recipient:{id:'100'},timestamp:now,message:{mid:'provider-1',text:'My booking is BR-123456'},...patch}]});

describe('Meta inbox trust boundaries and reply policy',()=>{
  it('accepts a genuine direct message only for its configured receiver',()=>{
    expect(normalizeMetaInboxEntry('messenger','100',entry(),now)).toEqual([expect.objectContaining({kind:'message',contactId:'200',providerId:'provider-1',direction:'inbound'})]);
    expect(normalizeMetaInboxEntry('messenger','999',entry(),now)).toEqual([]);
    expect(normalizeMetaInboxEntry('messenger','100',entry({recipient:{id:'300'}}),now)).toEqual([]);
  });
  it('does not trust an echo flag unless the business actually sent the message',()=>{
    const wrong=entry({sender:{id:'300'},recipient:{id:'200'},message:{mid:'echo-1',is_echo:true,text:'fake'}});
    expect(normalizeMetaInboxEntry('messenger','100',wrong,now)).toEqual([]);
    const actual=entry({sender:{id:'100'},recipient:{id:'200'},message:{mid:'echo-2',is_echo:true,text:'sent'}});
    expect(normalizeMetaInboxEntry('messenger','100',actual,now)[0]).toMatchObject({kind:'message',direction:'outbound',contactId:'200'});
  });
  it('keeps Instagram seen receipts separate from messages that open a reply window',()=>{
    const e=entry({message:undefined,read:{mid:'history-id'}});
    expect(normalizeMetaInboxEntry('instagram','100',e,now)).toEqual([expect.objectContaining({kind:'receipt',status:'read',ids:['history-id'],watermark:null})]);
    expect(()=>metaReplyWindow('2026-12-27T12:00:00Z',false,true,now)).toThrow('standard reply window');
  });
  it('retains individual delivery IDs and the provider watermark without inventing a message',()=>{
    const e=entry({message:undefined,delivery:{mids:['a','b'],watermark:now}});
    expect(normalizeMetaInboxEntry('messenger','100',e,now)[0]).toMatchObject({kind:'receipt',status:'delivered',ids:['a','b'],watermark:now});
  });
  it('records deletions independently and rejects impossible timestamps',()=>{
    expect(normalizeMetaInboxEntry('instagram','100',entry({message:{mid:'deleted-1',is_deleted:true}}),now)[0]).toMatchObject({kind:'revoke',providerId:'deleted-1'});
    expect(normalizeMetaInboxEntry('instagram','100',entry({timestamp:now+600000}),now)).toEqual([]);
    expect(normalizeMetaInboxEntry('instagram','100',entry({timestamp:'not-a-date'}),now)).toEqual([]);
  });
  it.each(['https://127.0.0.1/a','https://169.254.169.254/a','http://scontent.fbcdn.net/a','https://scontent.fbcdn.net.evil.test/a','https://x@lookaside.fbsbx.com/a','https://scontent.fbcdn.net:8443/a','javascript:alert(1)'])(
    'does not fetch an untrusted attachment URL: %s',url=>expect(metaMediaUrl(url)).toBeNull());
  it('separates provider media from official social links',()=>{
    expect(metaMediaUrl('https://scontent.cdninstagram.com/a.jpg?signature=test')).toContain('cdninstagram.com');
    expect(metaMediaUrl('https://www.instagram.com/p/Example/')).toBeNull();
    expect(metaSocialUrl('https://www.instagram.com/p/Example/')).toContain('instagram.com');
    expect(metaSocialUrl('https://www.instagram.com.evil.test/p/Example/')).toBeNull();
  });
  it('accepts long opaque provider IDs without accepting path traversal',()=>{
    expect(metaMessageId('a'.repeat(200))).toHaveLength(200);
    expect(metaMessageId('a'.repeat(257))).toBeNull();
    expect(metaMessageId('../secret')).toBeNull();expect(metaMessageId('..')).toBeNull();
  });
  it('never regresses a read or delivered acknowledgement to a lower status',()=>{
    expect(nextMetaDeliveryStatus('read','sent')).toBe('read');
    expect(nextMetaDeliveryStatus('delivered','failed')).toBe('delivered');
    expect(nextMetaDeliveryStatus('sent','read')).toBe('read');
  });
  it('uses the 24-hour boundary and allows only an opted-in manual support extension',()=>{
    expect(metaReplyWindow(new Date(now-86399000),false,false,now).humanAgent).toBe(false);
    expect(()=>metaReplyWindow(new Date(now-86400000),false,false,now)).toThrow('closed');
    expect(()=>metaReplyWindow(new Date(now-86400000),true,false,now)).toThrow('closed');
    expect(metaReplyWindow(new Date(now-86400000),true,true,now).humanAgent).toBe(true);
    expect(()=>metaReplyWindow(new Date(now-7*86400000),true,true,now)).toThrow('closed');
    expect(()=>metaReplyWindow(null,true,true,now)).toThrow('customer message');
    expect(()=>metaReplyWindow(new Date(now+600000),false,false,now)).toThrow('customer message');
  });
  it('requires a whole booking reference, not a name or substring',()=>{
    expect(messageContainsBookingReference('My booking is BR-123456.','BR-123456')).toBe(true);
    expect(messageContainsBookingReference('My booking is XBR-123456Y','BR-123456')).toBe(false);
    expect(messageContainsBookingReference('My booking is BR-123456','BR-12345')).toBe(false);
    expect(messageContainsBookingReference('Booking #1234, thanks','#1234')).toBe(true);
    expect(messageContainsBookingReference('Reference BR-12.345','BR-12.345')).toBe(true);
    expect(messageContainsBookingReference('Reference BR-12X345','BR-12.345')).toBe(false);
  });
});
