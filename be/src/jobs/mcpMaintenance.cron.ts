import cron from 'node-cron';
import {mcpSettings} from '../services/mcp/settings.js';
import {maintainMcpState} from '../services/mcp/maintenance.js';
import logger from '../utils/logger.js';
let started=false,running=false,lastRun=0;
export function startMcpMaintenanceJob(){
  if(started||process.env.DISABLE_BACKGROUND_JOBS==='true')return;
  started=true;
  cron.schedule('* * * * *',async()=>{
    if(running)return;running=true;
    try{
      const settings=await mcpSettings(false);
      if(Date.now()-lastRun < settings.maintenanceMinutes*60000)return;
      await maintainMcpState();lastRun=Date.now();
    }catch{logger.error('[mcp] Connection maintenance failed; business actions have not been retried.');}
    finally{running=false;}
  },{timezone:'UTC'});
}
