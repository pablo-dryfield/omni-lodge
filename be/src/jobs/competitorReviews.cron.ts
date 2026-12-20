import cron, { type ScheduledTask } from 'node-cron';
import { queueCompetitorChecks } from '../services/competitorReviewService.js';
import logger from '../utils/logger.js';
let task:ScheduledTask|null=null;
export const startCompetitorReviewJob=():void=>{
  task?.stop();
  task=cron.schedule('* * * * *',async()=>{
    if(process.env.DISABLE_BACKGROUND_JOBS==='true')return;
    try{
      queueCompetitorChecks(null,true);
    }catch{logger.error('[competitors] Unable to schedule daily listing checks.');}
  });
};
