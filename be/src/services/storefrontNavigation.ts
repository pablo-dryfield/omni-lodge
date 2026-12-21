import { validSlug, type CacheProduct } from './storefrontCacheRefreshProtocol.js';

// Public KTK content inventory, 20 December 2026. A slug-shaped string alone
// is not proof of a public page. Never accept arbitrary paths from the browser.
const pages = new Set([
  '/', '/2020-krakow-nightlife-guide/', '/about-us/', '/about-us/how-to-join/',
  '/all-you-need-to-know-about-visiting-auschwitz/', '/author/dpbowman/', '/author/dpbowman/page/2/',
  '/author/dpbowman/page/3/', '/author/dpbowman/page/4/', '/author/dpbowman/page/5/',
  '/author/dpbowman/page/6/', '/author/dpbowman/page/7/', '/author/dpbowman/page/8/',
  '/author/dpbowman/page/9/', '/author/jessie/', '/author/pubthroughkrakow/',
  '/author/pubthroughkrakow/page/2/', '/author/thirsty/', '/bachelor-party-organisers-krakow/',
  '/best-drinking-games/', '/best-hotels-in-krakow-2019-2020/', '/best-places-to-eat/',
  '/best-pub-crawls-in-europe/', '/blog/', '/budapest-or-krakow-nightlife/', '/category/drinking-games/',
  '/category/hen-do/', '/category/krakow-guides/', '/category/krakow-guides/page/2/',
  '/category/krakow-guides/page/3/', '/category/krakow-nightlife/', '/category/krakow-nightlife/page/2/',
  '/category/party-tips/', '/category/party-tips/page/2/', '/category/stag-do/', '/category/uncategorized/',
  '/category/uncategorized/page/2/', '/category/uncategorized/page/3/', '/category/uncategorized/page/4/',
  '/category/uncategorized/page/5/', '/contact/', '/escape-rooms-for-a-stag-do-in-krakow/', '/faqs/',
  '/gallery/', '/go-karting-krakow/', '/hen-do-ideas-abroad/', '/hostel-etiquette-tips/',
  '/hostel-hangover-cure/', '/irish-bars-krakow/', '/is-krakow-safe-for-stag/', '/jazz-bars-in-krakow/',
  '/karaoke-bars-in-krakow/', '/krakow-bars-jewish-quarter/', '/krakow-budget-activities/',
  '/krakow-food-truck-parks/', '/krakow-free-activities-2/', '/krakow-go-karting/', '/krakow-hen-do/',
  '/krakow-hen-party-reviews/', '/krakow-live-music/', '/krakow-milkbars/', '/krakow-money-saving-tips/',
  '/krakow-new-years-eve/', '/krakow-nightclubs/', '/krakow-nightlife/', '/krakow-safety-guide/',
  '/krakow-shooting-range/', '/krakow-shot-bar/', '/krakow-stag-activities/', '/krakow-stag-do/',
  '/krakow-team-building-activities/', '/krakow-techno-clubs-2/', '/krakow-techno-clubs/',
  '/krakow-weather-guide/', '/krakow-wine-bars/', '/krakow-winter-activities/',
  '/krawl-through-krakow-winter-newsletter/', '/life-professional-drunk/', '/meeting-point/',
  '/new-years-eve-in-krakow/', '/new-years-eve/', '/other-tours/', '/otherbarcrawls/', '/party-krakow/',
  '/privacy-policy/', '/pub-crawl-drinking-games/', '/pub-crawl-jobs/',
  '/six-reasons-you-need-to-party-with-the-krawl-through-krakow/', '/spa-hotels-krakow/',
  '/spooktacular-krakow-unveil-the-mysteries-of-halloween/', '/sports-bar-krakow/', '/stag-do-costume/',
  '/stag-pranks/', '/stages-of-drunkenness/', '/stagshens/', '/store/', '/store2/',
  '/student-trips-poland/', '/survive-pub-crawl/', '/tag/drinking-games/', '/tag/krakow-food/',
  '/tag/krakow-nightlife/', '/tag/krakow-party/', '/tag/krakow/', '/tag/krawl-through-krakow/',
  '/tag/party-ideas/', '/tag/pub-crawl/', '/tag/tips/', '/tag/to-do-list/', '/tag/why-choose-us/',
  '/terms-and-conditions/', '/testimonials/', '/the-ultimate-guide-to-dating-in-nightlife-krakow/',
  '/the-ultimate-guide-to-the-best-bars-and-clubs-in-krakow/', '/tour-service-disclaimer/',
  '/travel-krakow-your-comprehensive-city-guide/', '/weekend-in-krakow/', '/welcome-to-alcohol/',
  '/wheres-the-cheap-places-to-drink-in-krakow/',
]);

// Cold start only. Once the normal catalogue worker has a validated snapshot,
// replace the whole list so new products appear and retired routes disappear.
let products = new Set([
  '/store2/airport-transfer-42/', '/store2/beauty-the-beast-stag-45/', '/store2/boat-party-41/',
  '/store2/bottomless-brunch-29/', '/store2/brewery-tour-40/', '/store2/bubble-football-43/',
  '/store2/cycle-tour-50/', '/store2/dwarf-arrest-38/', '/store2/food-tour-krakow-48/',
  '/store2/go-karting-30/', '/store2/halloween-pub-crawl-51/', '/store2/kazimierz-pub-crawl-33/',
  '/store2/kidnapping-stag-prank-39/',
  '/store2/krakow-late-night-bites-polish-street-food-and-drinks-tour-49/',
  '/store2/life-drawing-session-37/', '/store2/morning-wake-up-47/', '/store2/nye-pub-crawl-32/',
  '/store2/paintball-35/', '/store2/party-bus-46/', '/store2/polish-vodka-tasting-44/',
  '/store2/private-pub-crawl-31/', '/store2/pub-crawl-28/', '/store2/shooting-range-34/',
  '/store2/strip-club-36/',
]);

export function refreshNavigationProducts(snapshot: readonly Pick<CacheProduct, 'id' | 'slug'>[]): void {
  // Never publish a partial replacement or interrupt cache delivery on bad input.
  if (!Array.isArray(snapshot) || snapshot.length > 500) return;
  const paths = new Set<string>();
  const seen = new Set<number>();
  for (const item of snapshot) {
    if (!item || typeof item !== 'object') return;
    const { id, slug } = item;
    if (!Number.isSafeInteger(id) || id < 1 || seen.has(id) || typeof slug !== 'string' || !validSlug(slug, id)) return;
    seen.add(id);
    paths.add('/store2/' + slug + '/');
  }
  products = paths;
}

const placements = new Set([
  'Header', 'Mobile menu', 'Footer', 'Page content', 'Floating booking button', 'Storefront', 'Breadcrumbs',
]);
const labels = new Set([
  'about us', 'book now!', 'blog', 'contact', "faq's", 'gallery', 'group tours', 'hen do activities',
  'how to join!', 'instagram', 'krakow nightlife', 'meeting point', 'new years eve', 'other tours',
  'pub crawl drinking games', 'pub crawl jobs', 'stag do activities', 'stags & hens', 'store', 'student trips',
  'testimonials', 'home', 'homepage', 'krawl through krakow', 'book now', 'book nye', 'book your spot',
  'how to join', 'faqs', 'faq', "new year's eve", 'all experiences', 'view experience', 'view details',
  'learn more', 'read more', 'find out more', 'back to store', 'menu', 'open menu', 'close menu',
  'pub crawl', 'nye pub crawl', 'more', 'back to all experiences', 'back to experiences', 'book',
]);

function route(value: unknown, staging: boolean): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  let path = value.split(/[?#]/, 1)[0];
  if (!path.startsWith('/')) return null;
  if (!path.endsWith('/')) path += '/';
  if (staging !== path.startsWith('/staging/')) return null;
  const canonical = staging ? path.slice('/staging'.length) : path;
  return pages.has(canonical) || products.has(canonical) ? path : null;
}

function publicLabel(value: unknown, placement: string, action: string, destination?: string): string {
  if (action === 'open_menu') return 'Open menu';
  if (action === 'close_menu') return 'Close menu';
  if (typeof value === 'string' && value.length <= 120) {
    const label = value.trim();
    const lower = label.toLowerCase().replaceAll('’', "'");
    // A public title may match an already validated route slug. Never retain
    // unrecognised free text, field values, tracking URLs or contact details.
    const slug = destination?.split('/').at(-2)?.replace(/-\d+$/, '').replaceAll('-', ' ');
    if (lower && (labels.has(lower) || lower === slug)) return label;
  }
  return placement + (action === 'link' ? ' link' : ' submenu');
}

export function sanitizeNavigationDetails(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { action, environment, placement, pagePath: source, destination: target, buttonLabel } =
    value as Record<string, unknown>;
  if (environment !== 'staging' && environment !== 'production') return null;
  if (typeof placement !== 'string' || !placements.has(placement)) return null;
  const staging = environment === 'staging';
  const pagePath = route(source, staging);
  // Home uses its existing homepage_button_clicked event, including menu controls.
  if (!pagePath || pagePath === '/' || pagePath === '/staging/') return null;

  if (action === 'link') {
    if (typeof target !== 'string') return null;
    const path = target === '#book' ? pagePath : route(target, staging);
    const fragment = target.indexOf('#');
    const book = fragment >= 0 && target.slice(fragment) === '#book';
    if (!path || (path === pagePath && !book)) return null;
    return {
      action, environment, placement, pagePath, destination: path + (book ? '#book' : ''),
      buttonLabel: publicLabel(buttonLabel, placement, action, path),
    };
  }
  if (action !== 'open_menu' && action !== 'close_menu' && action !== 'toggle_submenu') return null;
  if (target !== undefined || (placement !== 'Header' && placement !== 'Mobile menu')) return null;
  return { action, environment, placement, pagePath, buttonLabel: publicLabel(buttonLabel, placement, action) };
}
