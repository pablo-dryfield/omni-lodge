import { isAppShellNavigation } from './serviceWorkerNavigation';

describe('service worker app-shell navigation', () => {
  it.each([
    '/api',
    '/api/',
    '/api/meta-api/oauth/callback',
    '/api/google/oauth2callback',
    '/api/health/ready',
    '/api/public/social-feeds/ktk',
  ])('leaves the server responsible for %s', (pathname) => {
    expect(isAppShellNavigation('navigate', pathname)).toBe(false);
  });

  it('does not turn a Meta authorization callback into the application shell', () => {
    const callback = new URL(
      'https://omni-lodge.com/api/meta-api/oauth/callback?code=synthetic-code&state=synthetic-state',
    );
    expect(isAppShellNavigation('navigate', callback.pathname)).toBe(false);
  });

  it.each(['/', '/bookings', '/social-media', '/assistant-manager-tasks', '/apiary'])(
    'retains offline application navigation for %s',
    (pathname) => {
      expect(isAppShellNavigation('navigate', pathname)).toBe(true);
    },
  );

  it.each(['/_internal', '/static/js/main.js', '/manifest.json'])(
    'retains the existing exclusions for %s',
    (pathname) => {
      expect(isAppShellNavigation('navigate', pathname)).toBe(false);
    },
  );

  it.each(['cors', 'same-origin', 'no-cors'])(
    'does not serve application HTML for %s requests',
    (mode) => {
      expect(isAppShellNavigation(mode, '/bookings')).toBe(false);
    },
  );
});
