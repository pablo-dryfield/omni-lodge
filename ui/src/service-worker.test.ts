import { registerRoute } from 'workbox-routing';
import './service-worker';

jest.mock('workbox-core', () => ({ clientsClaim: jest.fn() }));
jest.mock('workbox-expiration', () => ({ ExpirationPlugin: jest.fn() }));
jest.mock('workbox-precaching', () => ({
  precacheAndRoute: jest.fn(),
  cleanupOutdatedCaches: jest.fn(),
  createHandlerBoundToURL: jest.fn(() => jest.fn()),
}));
jest.mock('workbox-routing', () => ({ registerRoute: jest.fn() }));
jest.mock('workbox-strategies', () => ({ StaleWhileRevalidate: jest.fn() }));

type NavigationMatcher = (input: { request: { mode: string }; url: URL }) => boolean;

describe('registered service worker navigation route', () => {
  const matcher = (registerRoute as jest.Mock).mock.calls[0][0] as NavigationMatcher;

  it('lets an authorization response reach the API instead of cached HTML', () => {
    expect(matcher({
      request: { mode: 'navigate' },
      url: new URL('https://omni-lodge.com/api/meta-api/oauth/callback?code=test&state=test'),
    })).toBe(false);
  });

  it('retains the offline application shell for its destination page', () => {
    expect(matcher({
      request: { mode: 'navigate' },
      url: new URL('https://omni-lodge.com/social-media?section=meta&connection=connected'),
    })).toBe(true);
  });

  it('does not capture an ordinary API fetch', () => {
    expect(matcher({
      request: { mode: 'cors' },
      url: new URL('https://omni-lodge.com/api/meta-api/status'),
    })).toBe(false);
  });
});
