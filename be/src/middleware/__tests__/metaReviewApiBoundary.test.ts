import {metaReviewerApiAllowed,enforceMetaReviewerApiBoundary} from '../metaReviewApiBoundary.js';
describe('Meta reviewer API boundary',()=>{
  test.each(['/api/bookings','/api/users','/api/session/account','/api/pays','/api/finance','/api/config','/api/meta-api/status','/api/meta-api/oauth/start','/api/meta-api/credentials/page/renew','/api/meta-review/../bookings','/api/meta-review/%2e%2e/bookings','/api/meta-review/status/extra','/api/notifications'])('denies staff and alternative paths %s',path=>expect(metaReviewerApiAllowed('GET',path)).toBe(false));
  test('allows only exact reviewer endpoints and limited session bootstrap',()=>{
    expect(metaReviewerApiAllowed('GET','/api/meta-review/status?x=1')).toBe(true);
    expect(metaReviewerApiAllowed('POST','/api/meta-review/prepare')).toBe(true);
    expect(metaReviewerApiAllowed('POST','/api/meta-review/challenges')).toBe(true);
    expect(metaReviewerApiAllowed('DELETE','/api/meta-review/prepare')).toBe(false);
    expect(metaReviewerApiAllowed('PUT','/api/session')).toBe(false);
    expect(metaReviewerApiAllowed('POST','/api/users/logout')).toBe(true);
  });
  test('does not alter staff sessions but applies independently of menu permissions',()=>{
    const res={setHeader:jest.fn(),status:jest.fn().mockReturnThis(),json:jest.fn()} as any;
    expect(enforceMetaReviewerApiBoundary({authContext:{roleSlug:'admin'},method:'GET',originalUrl:'/api/bookings'} as any,res)).toBe(true);
    expect(enforceMetaReviewerApiBoundary({authContext:{roleSlug:'meta-reviewer'},method:'GET',originalUrl:'/api/bookings'} as any,res)).toBe(false);
    expect(res.status).toHaveBeenCalledWith(403);expect(res.setHeader).toHaveBeenCalledWith('Cache-Control','private, no-store');
  });
});
