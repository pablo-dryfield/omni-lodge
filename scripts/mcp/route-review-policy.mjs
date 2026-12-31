/** Provider signature checks are transport authentication, not staff authority.
 * Known application user guards keep authenticated webhook-management/history
 * surfaces in the eligible business inventory. This classification grants no access. */
export function isWebhookTransport(route) {
  const paths = (route.resolvedPaths ?? []).join(' ');
  const guards = [...(route.inheritedGuards ?? []), ...(route.handlers ?? [])].join(' ');
  return /webhook/i.test(paths) && !/\b(?:authMiddleware|requireRoles|authorizeModuleAction)\b/.test(guards);
}

/** These native GET reports persist/reconcile financial ledger authority. They
 * cannot be registered as reads merely because their HTTP verb is GET. */
export function isLedgerRefreshReport(route) {
  return route.method === 'GET' && (route.resolvedPaths ?? []).some(path =>
    ['/api/reports/getCommissionByDateRange','/api/reports/staffPayouts/bootstrap','/api/nightReports/metrics/venue-summary'].includes(path));
}

/** A registered high-impact/destructive adapter must not be reported below its
 * declared risk. Pure preview contracts can identify a POST as a business read. */
export function registeredRouteRisk(nativeRisk, bindingRisks) {
  if (!bindingRisks.length) return nativeRisk;
  if (bindingRisks.every(risk => risk === 'read')) return 'read';
  const rank = {read: 0, write: 1, 'high-impact': 2, destructive: 3};
  return [nativeRisk, ...bindingRisks].reduce((highest, risk) => (rank[risk] ?? -1) > (rank[highest] ?? -1) ? risk : highest);
}
