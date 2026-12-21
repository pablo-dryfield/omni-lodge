import StorefrontJourneyEvent from '../../models/StorefrontJourneyEvent';
import StorefrontJourneyVisit from '../../models/StorefrontJourneyVisit';
import { Op } from 'sequelize';
import {
  ingestClientJourneyEvents,
  normalizeClientJourneyEvents,
  purgeExpiredStorefrontJourneyDetails,
} from '../storefrontJourneyService';

jest.mock('../../models/StorefrontJourneyEvent.js', () => ({
  __esModule: true,
  default: { bulkCreate: jest.fn(), findAll: jest.fn(), destroy: jest.fn() },
}));
jest.mock('../../models/StorefrontJourneyVisit.js', () => ({
  __esModule: true,
  default: { findOrCreate: jest.fn(), findOne: jest.fn(), create: jest.fn(), findAll: jest.fn() },
}));

const eventModel = StorefrontJourneyEvent as unknown as { bulkCreate: jest.Mock; destroy: jest.Mock };
const visitModel = StorefrontJourneyVisit as unknown as { findOrCreate: jest.Mock };

const context = {
  browserId: '85cf256c-3147-4f6e-a276-b364c7b9bdb4',
  pageId: '9f1cb043-59d8-4dca-9a46-c03706f50ab7',
  claritySampled: false,
};

describe('storefront journey service', () => {
  it('accepts ten bounded video events without raw labels, URLs or contact fields', () => {
    const details = { videoId: 'ktk-highlights-v1', placement: 'home_cover', durationMs: 57408,
      quality: '1080p', positionMs: 42000, watchedMs: 15000, environment: 'production' };
    const normalize = (type: string, extra: Record<string, unknown> = {}) => normalizeClientJourneyEvents([{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2', visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'video_' + type, details: { ...details, ...extra, email: 'private@example.com', url: '/private' },
    }], context);
    for (const type of ['impression', 'click', 'start', 'pause', 'resume', 'complete', 'exit', 'replay', 'error']) {
      expect(normalize(type)[0].details).toEqual(details);
    }
    expect(normalize('progress', { milestone: 25 })[0].details).toEqual({ ...details, milestone: 25 });
    expect(normalize('progress', { milestone: 90 })).toEqual([]);
    expect(normalize('exit', { reason: 'pagehide', videoId: context.pageId, productId: 33,
      placement: 'product_booking', quality: 'original', durationMs: 50000 })).toHaveLength(1);
    for (const bad of [{ videoId: 'raw name' }, { watchedMs: 99000 }, { positionMs: -1 }, { reason: 'private' },
      { placement: 'pub_gallery', productId: 32 }, { productId: 28 }, { quality: 'custom' }, { environment: 'other' }]) {
      expect(normalize('exit', bad)).toEqual([]);
    }
  });
  beforeEach(() => jest.clearAllMocks());

  it('keeps neighbouring homepage, booking and checkout events unchanged in mixed navigation batches', () => {
    const now = new Date('2026-12-20T13:00:00Z');
    const event = (sequence: number, type: string, details: object) => ({
      eventId: sequence + '19a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd', sequence, type, details,
    });
    const legacy = [
      event(1, 'homepage_button_clicked', { buttonLabel: 'Home', destination: 'https://other.invalid/?private=1' }),
      event(4, 'add_to_cart', { productName: 'Pub Crawl' }),
      event(5, 'checkout_opened', {}),
    ];
    const navigation = { action: 'link', environment: 'production', pagePath: '/gallery/',
      placement: 'Header', buttonLabel: 'Store', destination: '/store2/' };
    const mixed = normalizeClientJourneyEvents([
      legacy[0], event(2, 'navigation_clicked', navigation),
      event(3, 'navigation_clicked', { ...navigation, destination: '/store2/cart/' }), ...legacy.slice(1),
    ], context, now);
    expect(mixed.map(item => item.sequence)).toEqual([1, 2, 4, 5]);
    expect(mixed.filter(item => item.type !== 'navigation_clicked')).toEqual(normalizeClientJourneyEvents(legacy, context, now));
  });

  it('stores only safe navigation details on a qualifying cart without changing visit or event identity', async () => {
    visitModel.findOrCreate.mockResolvedValueOnce([{ id: 41, ongoingCartId: 73 }, true]);
    eventModel.bulkCreate.mockResolvedValueOnce([]);
    const event = {
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2', visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'navigation_clicked', sequence: 10, occurredAt: new Date().toISOString(),
      details: {
        environment: 'production', action: 'link', buttonLabel: 'BOOK NOW!', placement: 'Floating booking button',
        pagePath: '/about-us/how-to-join/?private=hidden', destination: '/store2/pub-crawl-28/?id=private#book',
        email: 'redacted@example.invalid', referrer: '/untrusted-path/', tracking: { secret: true },
      },
    };
    const rejected = {
      ...event, eventId: '419a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      details: { ...event.details, destination: 'https://other.invalid/private/' },
    };
    const result = await ingestClientJourneyEvents({ id: 73 } as never, [rejected, event], context);
    expect(result.acceptedEventIds).toEqual([event.eventId]);
    expect(eventModel.bulkCreate).toHaveBeenCalledWith([expect.objectContaining({
      ongoingCartId: 73, visitId: 41, pageId: context.pageId, source: 'client', sequence: 10,
      publicId: event.eventId, type: 'navigation_clicked', details: {
        pagePath: '/about-us/how-to-join/', destination: '/store2/pub-crawl-28/#book',
        buttonLabel: 'BOOK NOW!', placement: 'Floating booking button', environment: 'production', action: 'link',
      },
    })], { ignoreDuplicates: true });
  });

  it('accepts native recording references and drops arbitrary URLs and contact data', () => {
    const result = normalizeClientJourneyEvents([{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2', visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'clarity_recording_linked', details: {
        projectId: 'z9d5iuilvn', userId: 'abc123', sessionId: 'def456', environment: 'production',
        url: 'https://evil.example/', email: 'private@example.com', pageNum: 1,
      },
    }], context);
    expect(result).toHaveLength(1);
    expect(result[0].details).toEqual({ projectId: 'z9d5iuilvn', userId: 'abc123', sessionId: 'def456', environment: 'production' });
  });

  it.each([
    { environment: 'staging' }, { sessionId: '../escape' }, { userId: 'private@example.com' },
    { projectId: '' }, { sessionId: ['array'] }, { userId: 'a'.repeat(65) },
  ])('rejects unsafe or nonproduction recording metadata: %j', (invalid) => {
    expect(normalizeClientJourneyEvents([{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2', visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'clarity_recording_linked', details: {
        projectId: 'z9d5iuilvn', userId: 'abc123', sessionId: 'def456', environment: 'production', ...invalid,
      },
    }], context)).toEqual([]);
  });

  it('accepts homepage activity in the existing visit and strips URL parameters and unapproved details', () => {
    const result = normalizeClientJourneyEvents(['homepage_viewed', 'homepage_button_clicked'].map((type, index) => ({
      eventId: index ? '319a56f6-57ab-4d40-8cdd-2d9949f30ab2' : '85cf256c-3147-4f6e-a276-b364c7b9bdb4',
      visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      pageId: context.pageId,
      type,
      occurredAt: '2026-10-08T12:00:00Z',
      sequence: index + 1,
      details: {
        pagePath: '/', environment: 'production', campaign: 'halloween',
        buttonId: 'hero-halloween', buttonLabel: 'Book Halloween', placement: 'Hero: Halloweekend',
        destination: '/store2/halloween-pub-crawl-51/?email=private@example.com&utm_source=example#book',
        arbitraryField: 'not-retained', email: 'private@example.com',
      },
    })), context, new Date('2026-10-08T12:00:00Z'));
    expect(result).toHaveLength(2);
    expect(result.map(item => item.sequence)).toEqual([1, 2]);
    expect(result[1]).toMatchObject({
      type: 'homepage_button_clicked', pageId: context.pageId,
      details: { buttonId: 'hero-halloween', buttonLabel: 'Book Halloween', destination: '/store2/halloween-pub-crawl-51/#book' },
    });
    expect(JSON.stringify(result)).not.toContain('private@example.com');
    expect(JSON.stringify(result)).not.toContain('utm_source');
    expect(JSON.stringify(result)).not.toContain('not-retained');
  });

  it('does not retain unsafe homepage destinations or arbitrary page paths', () => {
    const result = normalizeClientJourneyEvents([{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2', visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'homepage_button_clicked', details: { destination: 'javascript:alert(1)', pagePath: '/private-token/' },
    }], context);
    expect(result[0].details).toEqual({});
  });

  it('accepts known activity and removes contact values from details', () => {
    const now = new Date('2026-08-28T12:00:00Z');
    const result = normalizeClientJourneyEvents([{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'contact_information_valid',
      occurredAt: '2026-08-28T11:59:00Z',
      sequence: 7,
      details: {
        fullName: 'Private Person',
        email: 'private@example.com',
        phone: '500100200',
        validFields: 4,
      },
    }], context, now);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      type: 'contact_information_valid',
      sequence: 7,
      details: { validFields: 4 },
    });
    expect(JSON.stringify(result)).not.toContain('private@example.com');
    expect(JSON.stringify(result)).not.toContain('Private Person');
  });

  it('rejects unknown event types and malformed identifiers', () => {
    expect(normalizeClientJourneyEvents([
      {
        eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2',
        visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
        type: 'keystroke_recorded',
      },
      {
        eventId: 'not-a-uuid',
        visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
        type: 'cart_opened',
      },
    ], context)).toEqual([]);
  });

  it('accepts payment completion without retaining sensitive field details', () => {
    const result = normalizeClientJourneyEvents([{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'payment_details_completed',
      occurredAt: '2026-08-28T11:59:00Z',
      sequence: 12,
      details: {
        orderPublicId: 'order-reference',
        cardNumber: 'not-retained',
        expiry: 'not-retained',
        cvc: 'not-retained',
      },
    }], context, new Date('2026-08-28T12:00:00Z'));

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      type: 'payment_details_completed',
      details: { orderPublicId: 'order-reference' },
    });
    expect(JSON.stringify(result)).not.toContain('not-retained');
  });

  it('preserves cart item snapshots and nested add-on variants without contact details', () => {
    const result = normalizeClientJourneyEvents([{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      type: 'cart_item_updated',
      occurredAt: '2026-08-28T11:59:00Z',
      sequence: 13,
      details: {
        cartItemId: '28-1787920000000',
        cartItemNumber: 2,
        productName: 'Pub Crawl',
        previousItem: {
          quantity: 4,
          participants: { men: 4, women: 0 },
          addons: [],
        },
        newItem: {
          quantity: 4,
          participants: { men: 4, women: 0 },
          addons: [{
            addonId: 2,
            name: 'T-Shirts',
            quantity: 3,
            variants: [
              { value: 'S', quantity: 1 },
              { value: 'M', quantity: 2 },
            ],
          }],
          customer: {
            fullName: 'Private Person',
            email: 'private@example.com',
            phone: '+48123456789',
          },
        },
      },
    }], context, new Date('2026-08-28T12:00:00Z'));

    expect(result).toHaveLength(1);
    expect(result[0].details).toMatchObject({
      cartItemId: '28-1787920000000',
      cartItemNumber: 2,
      newItem: {
        addons: [{
          name: 'T-Shirts',
          variants: [
            { value: 'S', quantity: 1 },
            { value: 'M', quantity: 2 },
          ],
        }],
      },
    });
    expect(JSON.stringify(result)).not.toContain('Private Person');
    expect(JSON.stringify(result)).not.toContain('private@example.com');
    expect(JSON.stringify(result)).not.toContain('+48123456789');
  });

  it('stores a qualified visit and acknowledges the accepted event identifiers', async () => {
    const update = jest.fn();
    visitModel.findOrCreate.mockResolvedValue([{
      id: 41,
      ongoingCartId: 73,
      browserInstanceId: context.browserId,
      lastPageId: context.pageId,
      lastActivityAt: new Date('2026-08-28T11:50:00Z'),
      claritySampled: false,
      claritySessionId: null,
      update,
    }, false]);
    eventModel.bulkCreate.mockResolvedValue([]);

    const result = await ingestClientJourneyEvents({ id: 73 } as never, [{
      eventId: '319a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      pageId: context.pageId,
      type: 'add_to_cart',
      occurredAt: new Date().toISOString(),
      sequence: 11,
      details: { productName: 'Pub Crawl' },
    }, {
      eventId: '419a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      visitId: 'c3c7d60f-b420-4925-892f-00484ce786cd',
      pageId: '519a56f6-57ab-4d40-8cdd-2d9949f30ab2',
      type: 'homepage_button_clicked',
      occurredAt: new Date().toISOString(),
      sequence: 10,
      details: { buttonLabel: 'Book Halloween', placement: 'Hero: Halloweekend' },
    }], context);

    expect(result.acceptedEventIds).toEqual(['319a56f6-57ab-4d40-8cdd-2d9949f30ab2', '419a56f6-57ab-4d40-8cdd-2d9949f30ab2']);
    expect(eventModel.bulkCreate).toHaveBeenCalledWith([
      expect.objectContaining({
        ongoingCartId: 73,
        visitId: 41,
        type: 'add_to_cart',
        source: 'client',
      }),
      expect.objectContaining({
        ongoingCartId: 73,
        visitId: 41,
        pageId: '519a56f6-57ab-4d40-8cdd-2d9949f30ab2',
        type: 'homepage_button_clicked',
        sequence: 10,
        details: { buttonLabel: 'Book Halloween', placement: 'Hero: Halloweekend' },
        source: 'client',
      }),
    ], { ignoreDuplicates: true });
  });

  it('expires only low-value client detail events after the configured retention period', async () => {
    eventModel.destroy.mockResolvedValue(12);
    const now = new Date('2026-08-28T12:00:00Z');

    await expect(purgeExpiredStorefrontJourneyDetails(90, now)).resolves.toBe(12);

    const where = eventModel.destroy.mock.calls[0][0].where;
    expect(where.source).toBe('client');
    expect(where.type[Op.notIn]).not.toContain('navigation_clicked');
    expect(where.type[Op.notIn]).toEqual(expect.arrayContaining([
      'payment_details_completed',
      'payment_attempted',
      'payment_error',
      'payment_authentication_cancelled',
      'recovery_email_opened',
    ]));
    expect(where.occurredAt[Op.lt]).toEqual(new Date('2026-05-30T12:00:00Z'));
  });
});
