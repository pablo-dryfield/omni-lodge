import cron from 'node-cron';
import {processApprovedPublications} from '../services/socialPublisherWorker.js';
import {refreshPublishedInsights} from '../services/socialPublisherInsights.js';
import logger from '../utils/logger.js';
let started=false,running=false;
export function startSocialPublisherJob(){
  if(started||process.env.DISABLE_BACKGROUND_JOBS==='true')return;started=true;
  cron.schedule('* * * * *',()=>{
    if(running)return;running=true;
    void(async()=>{await processApprovedPublications();await refreshPublishedInsights();})()
      .catch(()=>logger.warn('[social-publisher] Background pass failed. Saved approvals and provider outcomes remain available; no uncertain write is retried.'))
      .finally(()=>{running=false;});
  });
}
