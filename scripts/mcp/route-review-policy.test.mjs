import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isWebhookTransport,isLedgerRefreshReport,registeredRouteRisk} from './route-review-policy.mjs';

test('authenticated webhook history/configuration remain eligible staff operations while provider callbacks remain transport',()=>{
  const management={inheritedGuards:['authMiddleware','requireRoles(["admin","owner"])'],handlers:['run(inline:json,listMetaWebhooks)']};
  for(const path of ['/api/meta-api/webhooks','/api/meta-api/webhooks/:id','/api/partners/:partnerId/webhook','/api/integrations/whatsapp/admin/webhook-subscription/repair'])assert.equal(isWebhookTransport({...management,resolvedPaths:[path]}),false);
  for(const handler of ['verifyMetaWebhookChallenge','receiveMetaWebhook','verifyWebhookSignature'])assert.equal(isWebhookTransport({resolvedPaths:['/api/meta-api/webhook'],inheritedGuards:['cookieParser()'],handlers:[handler]}),true);
  assert.equal(isWebhookTransport({resolvedPaths:['/api/webhooks/settings'],handlers:['authorizeModuleAction("integrations","update")']}),false);
  assert.equal(isWebhookTransport({resolvedPaths:['/api/meta-api/resources'],inheritedGuards:[],handlers:[]}),false);
});

test('staff and venue payout report refreshes are financial mutations despite their GET method',()=>{
  for(const path of ['/api/reports/getCommissionByDateRange','/api/reports/staffPayouts/bootstrap','/api/nightReports/metrics/venue-summary'])assert.equal(isLedgerRefreshReport({method:'GET',resolvedPaths:[path]}),true);
  for(const path of ['/api/reports/staffPayouts/calculation-preview','/api/reports/staffPayouts/receipts/history','/api/reports/staffPayouts/receipts/:id','/api/venueNumbers/summary-snapshot'])assert.equal(isLedgerRefreshReport({method:'GET',resolvedPaths:[path]}),false);
});

test('coverage never understates a declared registered mutation risk and preserves pure previews',()=>{
  assert.equal(registeredRouteRisk('write',['high-impact']),'high-impact');
  assert.equal(registeredRouteRisk('high-impact',['write']),'high-impact');
  assert.equal(registeredRouteRisk('write',['high-impact','destructive']),'destructive');
  assert.equal(registeredRouteRisk('destructive',['high-impact']),'destructive');
  assert.equal(registeredRouteRisk('write',['read']),'read');
  assert.equal(registeredRouteRisk('restricted',[]),'restricted');
});
