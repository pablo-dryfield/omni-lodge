import {EventEmitter} from 'node:events';
jest.mock('node:dns/promises',()=>({lookup:jest.fn(async()=>[{address:'8.8.8.8',family:4}])}));
jest.mock('node:https',()=>({request:jest.fn()}));
import {request} from 'node:https';
import {fetchCompetitorListing,robotsPolicyForResponse} from '../competitorReviewFetch.js';
const site='https://www.example.com/';
const requestMock=request as jest.Mock;
type Reply={status:number;body:string;location?:string};
let replies:Reply[];
beforeEach(()=>{
  jest.clearAllMocks();replies=[];
  requestMock.mockImplementation((_url:URL,_options:unknown,callback:(res:EventEmitter)=>void)=>{
    const req=new EventEmitter() as EventEmitter&{end:()=>void;destroy:(error:Error)=>void};
    req.end=()=>queueMicrotask(()=>{
      const reply=replies.shift();if(!reply){req.emit('error',Error('Unexpected request'));return;}
      const res=Object.assign(new EventEmitter(),{statusCode:reply.status,headers:{location:reply.location}});
      callback(res);res.emit('data',Buffer.from(reply.body));res.emit('end');
    });
    req.destroy=error=>{req.emit('error',error);};return req;
  });
});
it('treats unavailable 4xx robots files according to RFC 9309 but preserves rate limits and server failures',()=>{
  for(const status of [401,403,404,410])expect(robotsPolicyForResponse(status,'unavailable')).toBeNull();
  expect(robotsPolicyForResponse(200,'User-agent: *\nDisallow: /')).toContain('Disallow');
  expect(()=>robotsPolicyForResponse(429,'')).toThrow('rate-limited');
  expect(()=>robotsPolicyForResponse(503,'')).toThrow('HTTP 503');
});
it('can read a public listing when only its robots file returns 403',async()=>{
  replies=[{status:403,body:'Forbidden'},{status:200,body:'public listing'}];
  expect(await fetchCompetitorListing(site+'tour',site,1000)).toBe('public listing');
  expect(requestMock.mock.calls.map(c=>c[0].pathname)).toEqual(['/robots.txt','/tour']);
});
it('stops on a blocked listing without retries, alternate user agents or credentials',async()=>{
  replies=[{status:403,body:''},{status:403,body:'blocked listing'}];
  await expect(fetchCompetitorListing(site+'tour',site,1000)).rejects.toThrow('platform returned HTTP 403');
  expect(requestMock).toHaveBeenCalledTimes(2);
  expect(requestMock.mock.calls[0][1].headers).toEqual(requestMock.mock.calls[1][1].headers);
});
it('honours an explicit Disallow and does not request the listing',async()=>{
  replies=[{status:200,body:'User-agent: *\nDisallow: /tour'}];
  await expect(fetchCompetitorListing(site+'tour',site,1000)).rejects.toThrow('robots policy');
  expect(requestMock).toHaveBeenCalledTimes(1);
});
it('does not request listings when robots is rate-limited or unreachable',async()=>{
  for(const status of [429,503]){
    requestMock.mockClear();replies=[{status,body:''}];
    await expect(fetchCompetitorListing(site+'tour',site,1000)).rejects.toThrow('HTTP '+status);
    expect(requestMock).toHaveBeenCalledTimes(1);
  }
});
it('follows a safe robots redirect and applies the returned policy to the original listing',async()=>{
  replies=[{status:301,body:'',location:'/robots-public.txt'},{status:200,body:'User-agent: *\nDisallow: /tour'}];
  await expect(fetchCompetitorListing(site+'tour',site,1000)).rejects.toThrow('robots policy');
  expect(requestMock.mock.calls.map(c=>c[0].pathname)).toEqual(['/robots.txt','/robots-public.txt']);
});
