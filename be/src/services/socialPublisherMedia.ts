import {createHash} from 'node:crypto';
import {createReadStream,createWriteStream,promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Transform,type Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import sharp from 'sharp';
import HttpError from '../errors/HttpError.js';
import {getDriveClient} from './googleDrive.js';
import {readSocialPublisherConfig} from '../config/socialPublisherConfig.js';
import type {PublisherAsset,PublisherPlatform} from './socialPublisherPolicy.js';
export type PublisherFileSnapshot={assetId:number;kind:'final_image'|'final_video';name:string;sourceFile:string;sourceVersion:string;sourceHash:string;sha256:string;bytes:number;mime:string;width?:number;height?:number};
let inFlight=0;
export async function materializePublisherFile(asset:PublisherAsset,expected?:PublisherFileSnapshot,platform:PublisherPlatform='instagram'){
  const config=await readSocialPublisherConfig();
  if(inFlight>=config.concurrency)throw new HttpError(429,'Final file processing is busy. Please try again shortly.');
  if(!['final_image','final_video'].includes(asset.kind))throw new HttpError(403,'Only approved final images or videos can be read.');
  inFlight++;
  let directory:string|undefined,disposed=false;
  const dispose=async()=>{
    if(disposed)return;disposed=true;
    try{if(directory){const parent=path.resolve(os.tmpdir()),target=path.resolve(directory);if(path.dirname(target)!==parent||!path.basename(target).startsWith('omni-publisher-'))throw new Error('Invalid temporary media cleanup path');await fs.rm(target,{recursive:true,force:true});}}
    finally{inFlight--;}
  };
  try{
    directory=await fs.mkdtemp(path.join(os.tmpdir(),'omni-publisher-'));
    const drive=await getDriveClient();
    const metadata=async()=> (await drive.files.get({fileId:asset.driveFileId,fields:'id,mimeType,size,version,md5Checksum,trashed',supportsAllDrives:true},{timeout:config.timeoutMs})).data;
    const before=await metadata();
    const size=Number(before.size),version=String(before.version??'');
    if(before.trashed||!Number.isSafeInteger(size)||size<=0||size>config.maxBytes||size!==Number(asset.sizeBytes)||!version)throw new HttpError(409,'The final file changed or exceeds the configured limit. Upload and approve it again.');
    if(expected&&(expected.sourceFile!==asset.driveFileId||expected.sourceVersion!==version))throw new HttpError(409,'The approved final file changed. A new approval is required.');
    const input=path.join(directory,'source'),sourceHash=createHash('sha256');let received=0;
    const response=await drive.files.get({fileId:asset.driveFileId,alt:'media',supportsAllDrives:true},{responseType:'stream',timeout:config.timeoutMs});
    const bounded=new Transform({transform(chunk:Buffer,_encoding,callback){received+=chunk.length;if(received>config.maxBytes){callback(new HttpError(413,'The final file exceeds the configured size limit.'));return;}sourceHash.update(chunk);callback(null,chunk);}});
    await pipeline(response.data as unknown as Readable,bounded,createWriteStream(input,{flags:'wx',mode:0o600}),{signal:AbortSignal.timeout(config.timeoutMs)});
    const after=await metadata();
    if(received!==size||String(after.version)!==version||after.trashed||after.md5Checksum!==before.md5Checksum)throw new HttpError(409,'The final file changed during validation. Approve it again.');
    const sourceDigest=sourceHash.digest('hex');
    if(expected&&expected.sourceHash!==sourceDigest)throw new HttpError(409,'The final file no longer matches its approved snapshot.');
    let output=input,mime='video/mp4',width:number|undefined,height:number|undefined;
    if(asset.kind==='final_image'){
      const handle=await fs.open(input,'r');const head=Buffer.alloc(32);try{await handle.read(head,0,32,0);}finally{await handle.close();}
      const raster=head.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))||head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
        ||/^GIF8[79]a$/.test(head.subarray(0,6).toString('ascii'))||head.subarray(0,2).toString('ascii')==='BM'
        ||head.subarray(0,4).equals(Buffer.from([0x49,0x49,0x2a,0]))||head.subarray(0,4).equals(Buffer.from([0x4d,0x4d,0,0x2a]))
        ||head.subarray(0,4).toString('ascii')==='RIFF'&&head.subarray(8,12).toString('ascii')==='WEBP'
        ||head.subarray(4,8).toString('ascii')==='ftyp'&&/^(avif|avis|heic|heix|hevc|hevx|mif1|msf1)$/.test(head.subarray(8,12).toString('ascii'));
      if(!raster)throw new HttpError(400,'Choose a supported raster photo. Vector images, documents and HTML cannot be published as photos.');
      output=path.join(directory,'final.jpg');
      const image=sharp(input,{limitInputPixels:40000000,animated:false}),m=await image.metadata();
      const rotated=Boolean(m.orientation&&m.orientation>=5&&m.orientation<=8),w=rotated?m.height:m.width,h=rotated?m.width:m.height;
      if(!w||!h||w<320||h<1||platform==='instagram'&&(w/h<0.8||w/h>1.91))throw new HttpError(400,'Choose an image at least 320 pixels wide, with an aspect ratio between 4:5 and 1.91:1.');
      const out=await image.rotate().resize({width:Math.min(w,1440),withoutEnlargement:true}).jpeg({quality:92,mozjpeg:true}).toFile(output);
      if(out.size>8*1024**2)throw new HttpError(413,'The prepared Instagram image exceeds 8 MiB.');
      mime='image/jpeg';width=out.width;height=out.height;
    }else{
      const handle=await fs.open(input,'r');const head=Buffer.alloc(12);try{await handle.read(head,0,12,0);}finally{await handle.close();}
      if(head.subarray(4,8).toString('ascii')!=='ftyp'||before.mimeType!=='video/mp4')throw new HttpError(400,'Choose an MP4 final video. Meta checks the video encoding before publication.');
    }
    const hash=createHash('sha256');for await(const chunk of createReadStream(output))hash.update(chunk);
    const bytes=(await fs.stat(output)).size,sha256=hash.digest('hex');
    if(expected&&(sha256!==expected.sha256||bytes!==expected.bytes||mime!==expected.mime))throw new HttpError(409,'The rendered final file changed. A new approval is required.');
    const snapshot:PublisherFileSnapshot={assetId:asset.id,kind:asset.kind as 'final_image'|'final_video',name:asset.originalName,sourceFile:asset.driveFileId,sourceVersion:version,sourceHash:sourceDigest,sha256,bytes,mime,...(width?{width,height}:{})};
    return {path:output,snapshot,dispose};
  }catch(error){await dispose();if(error instanceof HttpError)throw error;throw new HttpError(400,'Unable to validate this final file. Use a readable raster photo or an MP4 video, and check its Drive access.');}
}
