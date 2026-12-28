jest.mock('../models/MetaApi.js',()=>({MetaApiState:{}}));
jest.mock('./configService.js',()=>({getConfigValue:jest.fn(),refreshConfigCacheKeys:jest.fn()}));
jest.mock('./metaApiControlService.js',()=>({metaAudit:jest.fn()}));
import {ktkGalleryCachePlan} from './metaApiGalleryCacheService.js';
test('only exact KTK Gallery variants can be refreshed, never a global or storefront cache',()=>{
  for(const environment of ['staging','production']){
    const plan=ktkGalleryCachePlan(environment);expect(plan.files).toHaveLength(16);expect(Object.keys(plan)).toEqual(['files']);
    for(const file of plan.files){const u=new URL(typeof file==='string'?file:file.url);expect(['krawlthroughkrakow.com','www.krawlthroughkrakow.com']).toContain(u.hostname);expect(u.pathname.replace(/\/$/,'')).toBe(environment==='staging'?'/staging/gallery':'/gallery');}
  }
  for(const environment of ['all','https://evil.test','production/../',''])expect(()=>ktkGalleryCachePlan(environment)).toThrow();
});
