import {Op,QueryTypes,type Transaction} from 'sequelize';
import {randomUUID} from 'node:crypto';
import sequelize from '../config/database.js';
import {META_TOKEN_KINDS,readMetaApiConfig,type MetaTokenKind} from '../config/metaApiConfig.js';
import {MetaApiState} from '../models/MetaApi.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import UserType from '../models/UserType.js';
import {getConfigValue} from './configService.js';
import {checkMetaCredential,renewMetaCredential} from './metaApiConnectionService.js';
import {canAutoRenewMetaToken,metaHealthIssue,type MetaConnectionHealth} from './metaApiHealthPolicy.js';

const day=86400000;
async function notifyAdministrators(kind:string,issue:string,transaction:Transaction){
  const users=await User.findAll({attributes:['id'],where:{status:true,approved:true},include:[{model:UserType,as:'role',attributes:[],required:true,where:{status:true,slug:{[Op.in]:['admin','administrator','owner']}}}],transaction});
  if(users.length)await Notification.bulkCreate(users.map(user=>({userId:user.id,channel:'in_app',templateKey:'meta_connection_health',sentAt:new Date(),payloadJson:{title:`Meta ${kind} connection needs attention`,body:`${issue.replaceAll('_',' ')}. Open Meta Connections to check or reconnect this account.`,url:'/social-media?section=meta&metaTab=connections'}})),{transaction});
}
/** One cluster-wide run. No customer messages, public actions, spend, or transport retries. */
export async function runMetaMaintenance(options:{force?:boolean;now?:number;fetchImpl?:typeof fetch;notify?:typeof notifyAdministrators}={}){
  const now=options.now??Date.now();const c=await readMetaApiConfig();
  if(!options.force&&getConfigValue('META_API_HEALTH_CHECKS_ENABLED')!==true)return {status:'disabled'};
  const owner=randomUUID();
  const lease=await sequelize.query<{id:string}>(`INSERT INTO meta_api_state (id,data,created_at,updated_at) VALUES ('maintenance:lease',CAST(:data AS jsonb),NOW(),NOW())
    ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW() WHERE COALESCE((meta_api_state.data->>'until')::numeric,0) < :now RETURNING id`,
    {type:QueryTypes.SELECT,replacements:{data:JSON.stringify({owner,until:now+30*60000}),now}});
  if(!lease.length)return {status:'busy'};
  try{
    const previous=await MetaApiState.findByPk('maintenance:health');
    const interval=Number(getConfigValue('META_API_HEALTH_INTERVAL_MINUTES'))||60;
    if(!options.force&&now-Date.parse(String(previous?.data.attemptedAt??''))<interval*60000)return {status:'not_due'};
    // Persist the attempt outside the advisory-lock transaction so a crash is not a tight retry loop.
    await MetaApiState.upsert({id:'maintenance:health',data:{...previous?.data,attemptedAt:new Date(now).toISOString()}});
    const results:Record<string,{issue:string|null;renewed:boolean}>={};
    for(const kind of META_TOKEN_KINDS){
      if(!c.tokens[kind])continue;
      let health:MetaConnectionHealth=await checkMetaCredential(kind,null,{fetchImpl:options.fetchImpl});
      let renewed=false;
      const renewal=await MetaApiState.findByPk(`renewal:${kind}`);
      const uncertain=['running','uncertain'].includes(String(renewal?.data.status));
      if(uncertain)health={...health,errorCode:'renewal_uncertain'};
      if(!uncertain&&getConfigValue('META_API_AUTO_RENEW_ENABLED')===true&&canAutoRenewMetaToken(kind,health,now,Number(getConfigValue('META_API_RENEW_BEFORE_DAYS'))||7)
        &&now-Date.parse(String(renewal?.data.attemptedAt??'1970-01-01'))>=day){
        try{await renewMetaCredential(kind as MetaTokenKind,null,{fetchImpl:options.fetchImpl});renewed=true;health=await checkMetaCredential(kind,null,{fetchImpl:options.fetchImpl});}
        catch{const latest=await MetaApiState.findByPk(`renewal:${kind}`);health={...health,errorCode:latest?.data.status==='uncertain'?'renewal_uncertain':'renewal_failed'};}
      }
      const issue=health.errorCode==='renewal_failed'?'renewal_failed':metaHealthIssue(health,now,Number(getConfigValue('META_API_EXPIRY_WARNING_DAYS'))||14);
      results[kind]={issue,renewed};
      await sequelize.transaction(async transaction=>{
      const alertId=`health-alert:${kind}`;const alert=await MetaApiState.findByPk(alertId,{transaction});
      if(issue&&getConfigValue('META_API_HEALTH_ALERTS_ENABLED')===true&&(alert?.data.issue!==issue||now-Date.parse(String(alert?.data.at??'1970-01-01'))>=day)){
        await (options.notify??notifyAdministrators)(kind,issue,transaction);
        await MetaApiState.upsert({id:alertId,data:{issue,at:new Date(now).toISOString()}},{transaction});
      }else if(!issue&&alert)await alert.destroy({transaction});
      });
    }
    const data={attemptedAt:new Date(now).toISOString(),completedAt:new Date().toISOString(),results};
    await MetaApiState.upsert({id:'maintenance:health',data});return {status:'complete',...data};
  }finally{
    await sequelize.query("UPDATE meta_api_state SET data=jsonb_set(data,'{until}','0'),updated_at=NOW() WHERE id='maintenance:lease' AND data->>'owner' = :owner",{replacements:{owner}});
  }
}
