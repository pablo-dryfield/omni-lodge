import {configureStore} from '@reduxjs/toolkit';
import reducer,{loadCatalog} from './catalogSlice';
import axios from '../utils/axiosInstance';
jest.mock('../utils/axiosInstance',()=>({__esModule:true,default:{get:jest.fn()}}));

test('counter manager choices include administrator aliases and owners alongside ordinary managers',async()=>{
  const roles=['admin','administrator','owner','manager','assistant-manager','pub-crawl-guide','partner'];
  (axios.get as jest.Mock).mockResolvedValue({data:{users:roles.map((userTypeSlug,index)=>({id:index+1,firstName:'Synthetic',lastName:String(index+1),userTypeSlug})),products:[],channels:[],addons:[],shiftRoles:[{id:10,slug:'manager',name:'Manager'}],shiftRoleAssignments:[{userId:4,roleIds:[10]}]}});
  const store=configureStore({reducer:{catalog:reducer}});
  await store.dispatch(loadCatalog()).unwrap();
  expect(store.getState().catalog.managers.map(manager=>manager.id)).toEqual([1,2,3,4,5]);
  expect(store.getState().catalog.shiftRoleAssignments).toEqual([{userId:4,roleIds:[10]}]);
  expect(store.getState().catalog.staff.map(staff=>staff.id)).toEqual([5,6]);
});
