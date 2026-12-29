import {Readable} from 'node:stream';
import {promises as fs} from 'node:fs';
import sharp from 'sharp';
import {materializePublisherFile} from './socialPublisherMedia.js';
import {getDriveClient} from './googleDrive.js';
jest.mock('./googleDrive.js',()=>({getDriveClient:jest.fn()}));
jest.mock('../config/socialPublisherConfig.js',()=>({readSocialPublisherConfig:async()=>({concurrency:2,maxBytes:1024*1024,timeoutMs:10000})}));
let bytes:Buffer,version='1',metadataReads=0,changeAfterDownload=false;
beforeEach(async()=>{
  bytes=await sharp({create:{width:400,height:400,channels:3,background:'#d8307a'}}).png().toBuffer();version='1';metadataReads=0;changeAfterDownload=false;
  (getDriveClient as jest.Mock).mockResolvedValue({files:{get:async(options:any)=>options.alt==='media'?{data:Readable.from([bytes])}:{data:{size:String(bytes.length),version:changeAfterDownload&&++metadataReads>1?'2':version,mimeType:'image/png',md5Checksum:'fixture'}}}});
});
const asset=()=>({id:1,kind:'final_image',originalName:'Approved.png',mimeType:'image/png',sizeBytes:bytes.length,driveFileId:'private-synthetic-file',updatedAt:new Date()});
test('real raster preparation strips metadata, produces JPEG and validates exact replay',async()=>{
  const first=await materializePublisherFile(asset());
  try{
    expect(first.snapshot.mime).toBe('image/jpeg');expect(first.snapshot.width).toBe(400);expect((await fs.readFile(first.path)).subarray(0,3)).toEqual(Buffer.from([0xff,0xd8,0xff]));
    const second=await materializePublisherFile(asset(),first.snapshot);await second.dispose();
    const oldPath=first.path;await first.dispose();await first.dispose();await expect(fs.stat(oldPath)).rejects.toThrow();
  }finally{await first.dispose();}
});
test('changed Drive versions/content and non-image bytes cannot reuse approval',async()=>{
  const first=await materializePublisherFile(asset());await first.dispose();version='2';await expect(materializePublisherFile(asset(),first.snapshot)).rejects.toThrow(/changed/);
  version='1';bytes=await sharp({create:{width:400,height:400,channels:3,background:'#111111'}}).png().toBuffer();await expect(materializePublisherFile(asset(),first.snapshot)).rejects.toThrow(/snapshot/);
  bytes=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');await expect(materializePublisherFile(asset())).rejects.toThrow(/raster/);
});
test('racing source mutation and raw files are refused; aspect rules stay platform-specific',async()=>{
  changeAfterDownload=true;await expect(materializePublisherFile(asset())).rejects.toThrow(/during/);changeAfterDownload=false;
  await expect(materializePublisherFile({...asset(),kind:'raw_material'})).rejects.toThrow(/Only approved/);
  bytes=await sharp({create:{width:1000,height:200,channels:3,background:'#111111'}}).png().toBuffer();await expect(materializePublisherFile(asset())).rejects.toThrow(/aspect ratio/);
  const facebook=await materializePublisherFile(asset(),undefined,'facebook');await facebook.dispose();
});
