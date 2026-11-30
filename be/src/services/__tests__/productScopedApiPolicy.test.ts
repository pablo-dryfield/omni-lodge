import { isExclusiveProductScope, productScopedApiRoute } from '../productScopedApiPolicy';

it('permits only the read-only self-service staff free history route for scoped accounts', () => {
  expect(productScopedApiRoute('GET', '/api/session/staff-free-entries')).toEqual({ resource: 'personal', passthrough: true });
  expect(productScopedApiRoute('GET', '/api/session/staff-free-entries/99')).toBeNull();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    expect(productScopedApiRoute(method, '/api/session/staff-free-entries')).toBeNull();
  }
});

it.each([['GET', 'preview'], ['POST', 'amend'], ['POST', 'cancel']])(
  'requires booking update access for reviewed local action %s %s', (method, operation) => {
    expect(productScopedApiRoute(method, `/api/bookings/42/local-actions/${operation}`)).toEqual({
      resource: 'booking-local-action', module: 'booking-management', id: 42, passthrough: true, action: 'update',
    });
    for (const id of ['0', '-1', '1.5', '9007199254740992']) {
      expect(productScopedApiRoute(method, `/api/bookings/${id}/local-actions/${operation}`)).toBeNull();
    }
    expect(productScopedApiRoute(method, `/api/bookings/42/local-actions/${operation}/extra`)).toBeNull();
    for (const other of ['GET', 'POST', 'PATCH', 'DELETE'].filter(value => value !== method)) {
      expect(productScopedApiRoute(other, `/api/bookings/42/local-actions/${operation}`)).toBeNull();
    }
  },
);

it.each(['/api/config', '/api/sql-helper/execute', '/api/reports/query', '/api/roleModulePermissions',
  '/api/finance/accounts', '/api/finance/transactions', '/api/finance/files/1/download', '/api/channelNumbers/summary',
  '/api/db-backups', '/api/userTypes/16/permissions', '/api/users/1/badge/send-to-print', '/api/bookings/emails'])
('denies company-wide endpoint %s even if a menu permission was granted', path => {
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) expect(productScopedApiRoute(method, path)).toBeNull();
});
it('allows only reviewed routes and positive integer identifiers', () => {
  expect(productScopedApiRoute('GET', '/api/bookings/25/details')?.passthrough).toBe(true);
  expect(productScopedApiRoute('PUT', '/api/productPrices/2')).toMatchObject({ module: 'product-price-management', id: 2 });
  expect(productScopedApiRoute('GET', '/api/finance/reports')).toMatchObject({ module: 'finance-reports' });
  for (const path of ['/api/users/0', '/api/users/-1', '/api/users/1/anything', '/api/users/9007199254740992']) expect(productScopedApiRoute('GET', path)).toBeNull();
  expect(productScopedApiRoute('DELETE', '/api/users/25')).toBeNull();
  expect(productScopedApiRoute('POST', '/api/userTypes')).toEqual({ resource: 'userTypes', module: 'user-directory', action: 'create' });
  expect(productScopedApiRoute('PUT', '/api/userTypes/16')).toEqual({ resource: 'userTypes', module: 'user-directory', action: 'update', id: 16 });
  expect(productScopedApiRoute('PUT', '/api/userTypes')).toBeNull();
  expect(productScopedApiRoute('DELETE', '/api/userTypes/16')).toBeNull();
  expect(productScopedApiRoute('PUT', '/api/productTypes/3')).toBeNull();
});
it('permits only POST cancellation with update permission, not unreviewed Direct actions or platforms', () => {
  expect(productScopedApiRoute('POST', '/api/bookings/10627/direct-actions/cancellation')).toEqual({
    resource: 'booking-cancellation', module: 'booking-management', id: 10627, passthrough: true, action: 'update',
  });
  for (const method of ['GET', 'PATCH', 'PUT', 'DELETE']) {
    expect(productScopedApiRoute(method, '/api/bookings/10627/direct-actions/cancellation')).toBeNull();
  }
  for (const suffix of ['confirmation', 'cancellation/extra']) {
    expect(productScopedApiRoute('POST', `/api/bookings/10627/direct-actions/${suffix}`)).toBeNull();
  }
  for (const id of ['0', '-1', '1.5', '9007199254740992', 'other']) {
    expect(productScopedApiRoute('POST', `/api/bookings/${id}/direct-actions/cancellation`)).toBeNull();
  }
  for (const suffix of ['cancel-ecwid', 'cancel-xperience', 'cancel-civitatis']) {
    expect(productScopedApiRoute('POST', `/api/bookings/10627/${suffix}`)).toBeNull();
  }
});
it.each([['GET', 'amend-products'], ['POST', 'direct-actions/amend']])('permits scoped %s %s only through checked amendment controllers', (method, suffix) => {
  expect(productScopedApiRoute(method, `/api/bookings/42/${suffix}`)).toEqual({
    resource: 'booking-amendment', module: 'booking-management', id: 42, passthrough: true, action: 'update',
  });
  for (const id of ['0', '-1', '1.5', '9007199254740992']) expect(productScopedApiRoute(method, `/api/bookings/${id}/${suffix}`)).toBeNull();
  for (const other of ['GET', 'POST', 'PUT', 'DELETE'].filter(value => value !== method)) expect(productScopedApiRoute(other, `/api/bookings/42/${suffix}`)).toBeNull();
});
it.each([
  ['GET', 'partial-refund-preview'], ['POST', 'direct-actions/partial-refund'],
])('allows only reviewed %s %s refund endpoints with update permission', (method, suffix) => {
  expect(productScopedApiRoute(method, `/api/bookings/10649/${suffix}`)).toEqual({
    resource: 'booking-refund', module: 'booking-management', id: 10649, passthrough: true, action: 'update',
  });
  for (const id of ['0', '-1', '1.5', '9007199254740992', 'other']) {
    expect(productScopedApiRoute(method, `/api/bookings/${id}/${suffix}`)).toBeNull();
  }
  expect(productScopedApiRoute(method, `/api/bookings/10649/${suffix}/extra`)).toBeNull();
  for (const other of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter(value => value !== method)) {
    expect(productScopedApiRoute(other, `/api/bookings/10649/${suffix}`)).toBeNull();
  }
});
it('does not treat global, unassigned, or partly shared roles as exclusively delegated', () => {
  expect(isExclusiveProductScope([], [3])).toBe(false);
  expect(isExclusiveProductScope([1, 3], [3])).toBe(false);
  expect(isExclusiveProductScope([3], [3])).toBe(true);
});
it('allows only the two reviewed self-profile onboarding writes, never generic completion or administration', () => {
  for (const suffix of ['profile-fields', 'prompted']) {
    expect(productScopedApiRoute('POST', `/api/required-actions/actions/42/${suffix}`))
      .toEqual({ resource: 'profile-requirement', id: 42, passthrough: true });
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
      expect(productScopedApiRoute(method, `/api/required-actions/actions/42/${suffix}`)).toBeNull();
    }
    for (const id of ['0', '-1', '1.5', '9007199254740992', 'other']) {
      expect(productScopedApiRoute('POST', `/api/required-actions/actions/${id}/${suffix}`)).toBeNull();
    }
  }
  for (const path of ['/api/required-actions/actions', '/api/required-actions/actions/42/status',
    '/api/required-actions/actions/42/complete', '/api/required-actions/actions/42/profile-fields/extra']) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) expect(productScopedApiRoute(method, path)).toBeNull();
  }
});
it('allows booking-bound email tools, but not bulk ingestion, backfills or global galleries', () => {
  expect(productScopedApiRoute('GET', '/api/bookings/emails/mailbox')).toMatchObject({ resource: 'booking-email', action: 'view' });
  expect(productScopedApiRoute('GET', '/api/bookings/emails/message/preview')).toMatchObject({ action: 'view' });
  expect(productScopedApiRoute('POST', '/api/bookings/emails/send')).toMatchObject({ action: 'create' });
  expect(productScopedApiRoute('POST', '/api/bookings/emails/message/reprocess')).toMatchObject({ action: 'update' });
  expect(productScopedApiRoute('PATCH', '/api/email-templates/4')).toMatchObject({ action: 'update' });
  for (const path of ['/api/bookings/emails/reprocess', '/api/bookings/emails/backfill', '/api/bookings/emails/template-gallery']) {
    expect(productScopedApiRoute('POST', path)).toBeNull();
    expect(productScopedApiRoute('GET', path)).toBeNull();
  }
});


it('allows scoped counter comparison only through the reviewed controller and valid manual endpoint', () => {
  expect(productScopedApiRoute('GET', '/api/bookings/counter-reconciliation')).toMatchObject({ module: 'booking-management', action: 'view', passthrough: true });
  expect(productScopedApiRoute('POST', '/api/bookings/counter-reconciliation/1030')).toMatchObject({ action: 'update', passthrough: true });
  expect(productScopedApiRoute('POST', '/api/bookings/counter-reconciliation/bulk')).toMatchObject({ action: 'update', passthrough: true });
  expect(productScopedApiRoute('GET', '/api/bookings/counter-reconciliation/bulk')).toBeNull();
  expect(productScopedApiRoute('DELETE', '/api/bookings/counter-reconciliation/bulk')).toBeNull();
  for (const id of ['0','-1','1.2','9007199254740992']) expect(productScopedApiRoute('POST', `/api/bookings/counter-reconciliation/${id}`)).toBeNull();
  expect(productScopedApiRoute('DELETE', '/api/bookings/counter-reconciliation/1030')).toBeNull();
});
