const fileExtensionRegexp = /\/[^/?]+\.[^/]+$/;

export const isAppShellNavigation = (mode: string, pathname: string): boolean => {
  if (mode !== 'navigate') return false;

  // API documents, including OAuth callbacks, must reach the server. Serving
  // index.html here prevents the one-time authorization code from being used.
  if (pathname === '/api' || pathname.startsWith('/api/')) return false;

  return !pathname.startsWith('/_') && !fileExtensionRegexp.test(pathname);
};
