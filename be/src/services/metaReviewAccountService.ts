import bcrypt from 'bcryptjs';
import {UniqueConstraintError} from 'sequelize';
import sequelize from '../config/database.js';
import User from '../models/User.js';
import UserType from '../models/UserType.js';
import AuditLog from '../models/AuditLog.js';
import {MetaApiError} from './metaApiPolicy.js';
import {readMetaReviewConfig} from '../config/metaReviewConfig.js';
import {assertReviewOpen} from './metaReviewPolicy.js';

/** A reviewer is not a staff signup: no staff profile, welcome message,
 * onboarding task or customer permissions are created. Called by owners only. */
export async function createMetaReviewerAccount(input:unknown,actorId:number){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['username','password'].includes(k)))throw new MetaApiError(400,'Provide a reviewer username and password only.');
  const {username,password}=input as Record<string,unknown>;
  if(typeof username!=='string'||!/^meta-review-[a-z0-9-]{4,30}$/.test(username)||typeof password!=='string'||! /^[\x21-\x7e]{20,64}$/.test(password))throw new MetaApiError(400,'Use a meta-review- username and a strong 20–64 character password.');
  const config=await readMetaReviewConfig();assertReviewOpen(config);
  const role=await UserType.findOne({where:{slug:'meta-reviewer',status:true},attributes:['id']});
  if(!role)throw new MetaApiError(409,'The restricted reviewer role is unavailable.');
  const hash=await bcrypt.hash(password,12);
  try{return await sequelize.transaction(async transaction=>{
    const user=await User.create({username,email:`${username}@review.invalid`,firstName:'Meta',lastName:'Reviewer',password:hash,userTypeId:role.id,roleKey:'guide',status:true,approved:true,approvedAt:new Date(),approvedBy:actorId,createdBy:actorId,updatedBy:actorId,badgeRequired:false},{transaction});
    await AuditLog.create({actorId,action:'meta-review.account-created',entity:'user',entityId:String(user.id),metaJson:{role:'meta-reviewer',expiresAt:config.expiresAt}},{transaction});
    return {id:user.id,username:user.username,role:'meta-reviewer',expiresAt:config.expiresAt};
  });}catch(e){if(e instanceof UniqueConstraintError)throw new MetaApiError(409,'That reviewer username already exists.');throw e;}
}
