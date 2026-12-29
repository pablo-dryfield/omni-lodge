import {facebookReelPostId,facebookReelStatus,facebookReelPostFromList} from './facebookReelLifecycle.js';

test('the real upload-complete state permits finish while processing has not started',()=>{
  expect(facebookReelStatus({video_status:'upload_complete',uploading_phase:{status:'complete',bytes_transferred:122093},processing_phase:{status:'not_started'},publishing_phase:{status:'not_started'}})).toEqual({uploadReady:true,published:false,failed:false});
});
test('finish acknowledgement and processed video alone do not prove public publication',()=>{
  expect(facebookReelStatus({success:true}).published).toBe(false);
  expect(facebookReelStatus({video_status:'ready',processing_phase:{status:'complete'},publishing_phase:{status:'not_started'}}).published).toBe(false);
  expect(facebookReelStatus({video_status:'processing',publishing_phase:{status:'in_progress'}}).published).toBe(false);
});
test('public completion requires the explicit publishing phase and published status',()=>{
  expect(facebookReelStatus({video_status:'ready',processing_phase:{status:'complete'},publishing_phase:{status:'complete',publish_status:'published'}}).published).toBe(true);
  expect(facebookReelStatus({video_status:'error'}).failed).toBe(true);
  expect(facebookReelStatus({video_status:'processing',publishing_phase:{status:'error'}}).failed).toBe(true);
});
test('post IDs stay on their configured Page',()=>{
  expect(facebookReelPostId('123','456')).toBe('123_456');expect(facebookReelPostId('123','123_456')).toBe('123_456');
  expect(facebookReelPostId('123','999_456')).toBeNull();expect(facebookReelPostId('123','456/path')).toBeNull();
});
test('fallback discovery matches the exact Facebook video link without guessing a post ID',()=>{
  const row={id:'123_456',permalink_url:'https://www.facebook.com/reel/789/'};
  expect(facebookReelPostFromList('123','789',[row])).toBe('123_456');
  for(const other of [{...row,id:'999_456'},{...row,permalink_url:'https://evil.invalid/reel/789/'},{...row,permalink_url:'https://www.facebook.com/reel/7890/'}])expect(facebookReelPostFromList('123','789',[other])).toBeNull();
});
