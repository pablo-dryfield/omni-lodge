import {canAutoRenewMetaToken,metaHealthIssue} from './metaApiHealthPolicy.js';
const now=Date.parse('2026-12-28T12:00:00Z');
const health={valid:true,authorizedAt:'2026-12-01T12:00:00Z',expiresAt:'2027-01-02T12:00:00Z'};
test('only unexpired supported long-lived tokens older than a day renew in the configured window',()=>{
  expect(canAutoRenewMetaToken('threads',health,now,7)).toBe(true);
  for(const kind of ['user','page','system'])expect(canAutoRenewMetaToken(kind,health,now,7)).toBe(false);
  for(const change of [{expiresAt:'2026-12-27'},{expiresAt:'2027-02-26'},{authorizedAt:'2026-12-28T03:00:00Z'},{authorizedAt:undefined},{valid:false},{errorCode:'renewal_uncertain'}])expect(canAutoRenewMetaToken('threads',{...health,...change},now,7)).toBe(false);
});
test('data access needs reauthorization and uncertain renewals cannot be hidden by a successful profile read',()=>{
  expect(metaHealthIssue({...health,dataAccessExpiresAt:'2026-12-30'},now,14)).toBe('data_access_expiring');
  expect(metaHealthIssue({...health,errorCode:'renewal_uncertain'},now,14)).toBe('renewal_uncertain');
  expect(metaHealthIssue({...health,expiresAt:'2026-12-27'},now,14)).toBe('expired');
  expect(metaHealthIssue({...health,expiresAt:'2027-02-26'},now,14)).toBeNull();
});
