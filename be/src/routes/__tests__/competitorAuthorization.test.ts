import express from 'express';
import request from 'supertest';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
jest.mock('../../middleware/authMiddleware.js',()=>({__esModule:true,default:(req:AuthenticatedRequest,res:express.Response,next:()=>void)=>{
  const role=req.header('x-role');if(!role){res.sendStatus(401);return;}
  req.authContext={id:42,userTypeId:1,roleSlug:role};
  req.permissionCache=new Map([['competitor-reviews',new Set((req.header('x-actions')??'view').split(','))]]);next();
}}));
jest.mock('../../models/RoleModulePermission.js',()=>({__esModule:true,default:{findAll:jest.fn()}}));
jest.mock('../../models/Module.js',()=>({__esModule:true,default:{}}));
jest.mock('../../models/Action.js',()=>({__esModule:true,default:{}}));
jest.mock('../../services/competitorReviewService.js',()=>({competitorOverview:jest.fn(async()=>({sources:[]})),queueCompetitorChecks:jest.fn(()=>true),recordCompetitorObservation:jest.fn(async()=>{}),validateCompetitorPlatforms:jest.fn(async(v:unknown)=>v)}));
jest.mock('../../services/configService.js',()=>({updateConfigValue:jest.fn(async()=>({}))}));
import routes from '../competitorRoutes.js';
import { competitorOverview, queueCompetitorChecks, recordCompetitorObservation } from '../../services/competitorReviewService.js';
import { updateConfigValue } from '../../services/configService.js';
const app=express();app.use(express.json());app.use('/competitors',routes);
beforeEach(()=>jest.clearAllMocks());
it('denies anonymous, ordinary and assistant-manager access before querying or fetching',async()=>{
  await request(app).get('/competitors').expect(401);
  for(const role of ['guide','assistant-manager','food-tour-owner'])await request(app).get('/competitors').set('x-role',role).expect(403);
  expect(competitorOverview).not.toHaveBeenCalled();expect(queueCompetitorChecks).not.toHaveBeenCalled();
});
it('lets a manager view and check but not configure or enter observations',async()=>{
  await request(app).get('/competitors?days=30').set('x-role','manager').expect(200);
  await request(app).post('/competitors/check').set('x-role','manager').expect(202);
  await request(app).put('/competitors/configuration').set('x-role','manager').set('x-actions','view,update').send({}).expect(403);
  await request(app).post('/competitors/observations').set('x-role','manager').set('x-actions','view,create').send({}).expect(403);
  expect(recordCompetitorObservation).not.toHaveBeenCalled();expect(updateConfigValue).not.toHaveBeenCalled();
});
it('validates single-source retries and forwards only the chosen source',async()=>{
  await request(app).post('/competitors/check').set('x-role','manager').send({sourceKey:'invalid'}).expect(400);
  expect(queueCompetitorChecks).not.toHaveBeenCalled();
  const key='a'.repeat(64);
  await request(app).post('/competitors/check').set('x-role','manager').send({sourceKey:key}).expect(202);
  expect(queueCompetitorChecks).toHaveBeenCalledWith(42,false,key);
});
it('requires module permissions even for owners and records the authenticated actor and reason',async()=>{
  await request(app).put('/competitors/configuration').set('x-role','owner').send({}).expect(403);
  await request(app).put('/competitors/configuration').set('x-role','owner').set('x-actions','view,update').send({config:{enabled:true},reason:'Change check cadence',actorId:999}).expect(200);
  expect(updateConfigValue).toHaveBeenCalledWith(expect.objectContaining({actorId:42,reason:'Change check cadence'}));
  await request(app).get('/competitors?days=1000000').set('x-role','owner').expect(400);
});
