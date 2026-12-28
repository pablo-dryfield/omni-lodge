import cron,{type ScheduledTask} from 'node-cron';
import {runGallerySync} from '../services/socialGallerySyncService.js';
import logger from '../utils/logger.js';
let task:ScheduledTask|null=null;let running=false;
export async function runSocialGalleryTick(force=false,actorId:number|null=null):Promise<void>{
  if(running||!force&&process.env.DISABLE_BACKGROUND_JOBS==='true')return;
  running=true;try{await runGallerySync({force,actorId});}catch{logger.error('[social-gallery] Synchronization failed; inspect gallery status.');}finally{running=false;}
}
/** An explicit authenticated manual read is allowed with automatic jobs paused. */
export const kickSocialGallerySync=(actorId:number|null):void=>{setImmediate(()=>{void runSocialGalleryTick(true,actorId);});};
export const startSocialGalleryJob=():void=>{
  if(task||process.env.DISABLE_BACKGROUND_JOBS==='true')return;
  task=cron.schedule('* * * * *',()=>{void runSocialGalleryTick();},{timezone:'UTC'});
};
