import cron from 'node-cron';
import {retainMetaOperationHistory} from '../services/metaApiControlService.js';
import {cleanMetaOAuthStates} from '../services/metaApiConnectionService.js';
import {retainMetaWebhooks} from '../services/metaApiWebhookService.js';
import logger from '../utils/logger.js';
import {runMetaMaintenance} from '../services/metaApiMaintenanceService.js';
import {retainReviewState} from '../services/metaReviewBindingService.js';
let started=false,running=false;
export function startMetaApiJob(){
  if(started||process.env.DISABLE_BACKGROUND_JOBS==='true')return;started=true;
  cron.schedule('23 * * * *',async()=>{if(running)return;running=true;try{await retainMetaOperationHistory();await cleanMetaOAuthStates();await retainMetaWebhooks();await retainReviewState();}catch{logger.error('[meta-api] History retention failed.');}finally{running=false;}});
  cron.schedule('*/5 * * * *',async()=>{try{await runMetaMaintenance();}catch{logger.error('[meta-api] Connection maintenance failed.');}});
}
