import {
  buildCustomerBankTransferCancellationEmail,
  buildCustomerBankTransferInstructionsEmail,
  buildCustomerStorefrontEmail,
  buildInternalStorefrontEmail,
  deliverStorefrontOrderEmails,
  isStorefrontOrderConfirmationEmailComplete,
} from '../storefrontOrderEmailService';
import { getConfigValue } from '../configService';
import type StorefrontOrder from '../../models/StorefrontOrder';
import type StorefrontOrderItem from '../../models/StorefrontOrderItem';
import sequelize from '../../config/database';
import Booking from '../../models/Booking';
import Product from '../../models/Product';
import { findLockedStorefrontOrderWithItems } from '../storefrontOrderPersistenceService';
import { sendMessage } from '../bookings/gmailClient';
import { customerConfirmationActivities } from '../storefrontConfirmationActivities';

jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/StorefrontOrder.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/StorefrontOrderItem.js', () => ({ __esModule: true, default: {} }));
jest.mock('../bookings/gmailClient.js', () => ({ sendMessage: jest.fn() }));
jest.mock('../storefrontConfirmationActivities.js', () => ({ customerConfirmationActivities: jest.fn(async () => []) }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn() }));
jest.mock('../storefrontOrderPersistenceService.js', () => ({ findLockedStorefrontOrderWithItems: jest.fn() }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { info: jest.fn() } }));

const mockedGetConfigValue = getConfigValue as jest.MockedFunction<typeof getConfigValue>;

const order = {
  publicId: '799dd50e-12d7-4c81-b202-e68186480ed6',
  paymentStatus: 'paid',
  currency: 'PLN',
  subtotal: 200,
  addonTotal: 30,
  discountTotal: 20,
  total: 210,
  customerFirstName: 'Alex',
  customerLastName: 'Smith',
  customerEmail: 'alex@example.com',
  customerPhone: '+48123456789',
  customerCountryCode: 'GB',
  discountCode: 'KRAKOW10',
  items: [
    {
      id: 501,
      productId: 28,
      productName: 'Krawl Through Krakow Pub Crawl',
      quantity: 2,
      experienceDate: '2026-08-15',
      experienceTime: '21:00',
      unitPrice: 100,
      baseTotal: 200,
      addonTotal: 30,
      total: 230,
      addons: [
        { name: 'Cocktails', quantity: 1, total: 10 },
        {
          name: 'T-Shirts',
          quantity: 3,
          total: 20,
          variants: [
            { value: 'S', quantity: 2 },
            { value: 'M', quantity: 1 },
          ],
        },
      ],
      options: { participants: { men: 1, women: 1 } },
    },
  ],
} as unknown as StorefrontOrder;

const bookingIds = new Map([[501, 41001]]);
const pick = {
  name: 'Arts & Crafts <tour>', price: 180, minimum: 8,
  imageUrl: 'https://media.example.com/pick.jpg?size=400&format=jpg',
  href: 'https://example.com/store2/arts-5/?utm_source=email_confirmation&utm_medium=email&utm_campaign=post_booking&utm_content=arts-5',
};
const discount = {
  code: 'NEXT&20', headline: '20 zł off per person', storewide: false, productIds: [5], validTo: '2030-07-12T22:30:00.000Z',
  conditions: 'Minimum cart subtotal 180.50 zł. Add-ons excluded. Valid until 13 Jul 2030, 00:30 Krakow time.',
};
const otherPick = {
  ...pick, name: 'Evening walk', minimum: 1, price: 99, href: pick.href.replace(/arts-5/g, 'evening-walk-7'),
};
const productDetails = new Map([
  [
    28,
    {
      summary: 'Krakow\'s biggest night out, all planned for you.',
      description: 'Start with an unlimited open bar and continue through Krakow\'s best venues.',
      highlights: ['Open bar with unlimited drinks for 1 hour'],
      importantInformation: ['Bring a valid photo ID.'],
      meetingPoint: {
        name: 'Adam Mickiewicz Monument',
        address: 'Rynek Glowny, 31-042 Krakow',
        instructions: 'Search for the pink umbrella!',
        mapUrl: 'https://maps.example.com/meeting-point',
        photoUrl: 'https://media.example.com/meeting-point.jpg',
        photoAlt: 'Statue & pink umbrella',
      },
    },
  ],
]);

describe('storefront paid-order emails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetConfigValue.mockReturnValue({
      title: 'Cancellation policy',
      summary: 'Custom cancellation terms.',
      items: [],
    });
  });

  it('delivers the generated inline barcode through the actual customer notification path', async () => {
    mockedGetConfigValue.mockReturnValue(null);
    const transaction = {};
    (sequelize.transaction as jest.Mock).mockImplementation((callback) => callback(transaction));
    const storedOrder = { ...order, update: jest.fn(), customerEmailSentAt: null } as unknown as StorefrontOrder;
    jest.mocked(findLockedStorefrontOrderWithItems).mockResolvedValue(storedOrder);
    jest.mocked(Booking.findAll).mockResolvedValue([
      { id: 41001, platformBookingId: `${order.publicId}-501` } as Booking,
    ]);
    jest.mocked(Product.findAll).mockResolvedValue([]);

    await deliverStorefrontOrderEmails(order.publicId);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      to: order.customerEmail,
      htmlBody: expect.stringContaining('src="cid:booking-41001@omnilodge"'),
      attachments: [expect.objectContaining({
        contentId: 'booking-41001@omnilodge', contentType: 'image/png', content: expect.any(Buffer),
      })],
    }));
    expect(storedOrder.update).toHaveBeenCalledWith({ customerEmailSentAt: expect.any(Date) }, { transaction });
  });

  it('adds recommendations only to the customer delivery and preserves its barcode', async () => {
    mockedGetConfigValue.mockImplementation(key => key === 'STOREFRONT_NOTIFICATION_EMAIL' ? 'team@example.com' : null);
    const transaction = {};
    (sequelize.transaction as jest.Mock).mockImplementation(callback => callback(transaction));
    const storedOrder = { ...order, status: 'confirmed', orderSource: 'storefront', update: jest.fn() } as unknown as StorefrontOrder;
    jest.mocked(findLockedStorefrontOrderWithItems).mockResolvedValue(storedOrder);
    jest.mocked(Booking.findAll).mockResolvedValue([{ id: 41001, platformBookingId: `${order.publicId}-501` } as Booking]);
    jest.mocked(Product.findAll).mockResolvedValue([]);
    jest.mocked(customerConfirmationActivities).mockResolvedValueOnce([{ ...pick, discount }]);
    await deliverStorefrontOrderEmails(order.publicId);
    expect(customerConfirmationActivities).toHaveBeenCalledWith(storedOrder, transaction);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    const [[customer], [internal]] = jest.mocked(sendMessage).mock.calls;
    expect(customer.to).toBe(order.customerEmail);
    expect(customer.htmlBody).toContain('cid:booking-41001@omnilodge');
    expect(customer.htmlBody).toContain('Arts &amp; Crafts &lt;tour&gt;');
    expect(customer.htmlBody).toContain(pick.href.replace(/&/g, '&amp;'));
    expect(customer.htmlBody).toContain('size=400&amp;format=jpg');
    expect(customer.textBody).toContain(pick.href);
    expect(customer.textBody).toContain('From PLN 180.00 · 8+ guests');
    expect(customer.htmlBody).toContain('NEXT&amp;20');
    expect(customer.textBody).toContain('NEXT&20');
    expect(customer.htmlBody + customer.textBody).not.toMatch(/explore more activities|view all activities|success_page/i);
    expect(internal.to).toBe('team@example.com');
    expect(internal.htmlBody + internal.textBody).not.toMatch(/email_confirmation|OUR LOCAL PICKS|cid:booking-|NEXT|CODE APPLIES/);
  });

  it('marks only eligible cards and preserves the original paid total in HTML and text', async () => {
    const email = await buildCustomerStorefrontEmail(order, bookingIds, productDetails, 'cid', [
      otherPick, { ...pick, discount },
    ]);
    expect(email.htmlBody).toContain('NEXT&amp;20');
    expect(email.htmlBody).not.toContain('NEXT&20');
    expect(email.textBody).toContain('NEXT&20');
    for (const body of [email.htmlBody, email.textBody]) {
      expect(body).toContain('Enter this code in your cart for the marked activities.');
      expect(body).toContain(discount.headline);
      expect(body).toContain(discount.conditions);
      expect(body).toContain('Total paid');
      expect(body).toContain('PLN\u00a0210.00');
      expect(body.indexOf('Total paid')).toBeLessThan(body.indexOf(discount.headline));
      expect(body.match(/CODE APPLIES/g)).toHaveLength(1);
      expect(body.indexOf('CODE APPLIES')).toBeGreaterThan(body.indexOf('Evening walk'));
      expect(body).not.toContain('activities below.');
    }
    expect(email.textBody).toContain('From PLN 180.00 · 8+ guests · CODE APPLIES');
    expect(email.textBody).not.toContain('From PLN 99.00 · CODE APPLIES');
    expect(email.htmlBody.indexOf('CODE APPLIES')).toBeGreaterThan(email.htmlBody.indexOf('arts-5/'));
    expect(email.subject).not.toContain('NEXT');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('shows a single code before all eligible products without redundant per-card markers', async () => {
    const all = { ...discount, code: 'PICKS15', headline: '15% off', conditions: '', productIds: [5, 7], validTo: null };
    const email = await buildCustomerStorefrontEmail(order, bookingIds, productDetails, 'cid', [
      { ...pick, discount: all }, { ...otherPick, discount: all },
    ]);
    for (const body of [email.htmlBody, email.textBody]) {
      expect(body.match(/PICKS15/g)).toHaveLength(1);
      expect(body.match(/15% off/g)).toHaveLength(1);
      expect(body).toContain('Enter this code in your cart for the activities below.');
      expect(body).not.toMatch(/CODE APPLIES|marked activities|Minimum cart subtotal|Add-ons excluded/);
      expect(body.indexOf('PICKS15')).toBeLessThan(body.indexOf('arts-5/'));
      expect(body.match(/utm_source=email_confirmation/g)).toHaveLength(2);
    }
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('identifies an unrestricted offer in both versions without limiting it to the recommendations', async () => {
    const offer = { ...discount, storewide: true, headline: '10% off all activities in our store' };
    const email = await buildCustomerStorefrontEmail(order, bookingIds, productDetails, 'cid', [{ ...pick, discount: offer }]);
    for (const body of [email.htmlBody, email.textBody]) {
      expect(body).toContain(offer.headline);
      expect(body).toContain('Enter this code in your cart.');
      expect(body).not.toMatch(/marked activities|activities below|CODE APPLIES/);
    }
  });

  it('does not advertise a code if the only applicable activity is truncated', async () => {
    const expected = await buildCustomerStorefrontEmail(order, bookingIds, productDetails, 'cid', [otherPick]);
    const actual = await buildCustomerStorefrontEmail(order, bookingIds, productDetails, 'cid', [
      otherPick, { ...pick, imageUrl: pick.imageUrl + 'a'.repeat(90000), discount },
    ]);
    expect(actual.htmlBody).toBe(expected.htmlBody);
    expect(actual.textBody).toBe(expected.textBody);
    expect(actual.htmlBody + actual.textBody).not.toMatch(/NEXT&|CODE APPLIES|ktk-offer|Enter this code/);
    expect(actual.attachments).toEqual(expected.attachments);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('omits oversized recommendations without trimming essentials or adding an empty heading', async () => {
    const original = await buildCustomerStorefrontEmail(order, bookingIds, productDetails);
    const actual = await buildCustomerStorefrontEmail(order, bookingIds, productDetails, 'cid', [
      { ...pick, imageUrl: pick.imageUrl + 'a'.repeat(90000), discount },
    ]);
    expect(actual.htmlBody).toBe(original.htmlBody);
    expect(actual.textBody).toBe(original.textBody);
    expect(actual.attachments).toEqual(original.attachments);
    expect(actual.htmlBody).not.toContain('confirmation-activities');
  });

  it('keeps meeting directions and the policy ahead of the optional cards in both parts', async () => {
    const email = await buildCustomerStorefrontEmail(order, bookingIds, productDetails, 'cid', [pick]);
    for (const body of [email.htmlBody, email.textBody]) {
      expect(body).toContain('Custom cancellation terms.');
      expect(body).toContain('Adam Mickiewicz Monument');
      expect(body.indexOf('OUR LOCAL PICKS')).toBeGreaterThan(body.indexOf('Adam Mickiewicz Monument'));
      expect(body.indexOf('OUR LOCAL PICKS')).toBeGreaterThan(body.indexOf('Custom cancellation terms.'));
      expect(body.match(/utm_source=email_confirmation/g)).toHaveLength(1);
    }
  });

  it('builds a useful customer confirmation in HTML and plain text', async () => {
    const email = await buildCustomerStorefrontEmail(order, bookingIds, productDetails);

    expect(email.subject).toContain('Booking confirmed');
    expect(email.htmlBody).toContain('src="cid:booking-41001@omnilodge"');
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0].contentId).toBe('booking-41001@omnilodge');
    expect(email.attachments[0].content.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(email.htmlBody).toContain('src="https://media.example.com/meeting-point.jpg"');
    expect(email.htmlBody).toContain('alt="Statue &amp; pink umbrella"');
    expect(email.textBody).toContain('Meeting point photo: https://media.example.com/meeting-point.jpg');
    expect(email.htmlBody).toContain('Krawl Through Krakow Pub Crawl');
    expect(email.htmlBody).toContain('Saturday, 15 August 2026');
    expect(email.htmlBody).toContain('Booking reference');
    expect(email.htmlBody).toContain('41001');
    expect(email.textBody).not.toContain(order.publicId);
    expect(email.htmlBody).toContain('1 man · 1 woman');
    expect(email.htmlBody).toContain('Experience (2 ×');
    expect(email.htmlBody).toContain('Cocktails: 1');
    expect(email.htmlBody).toContain('T-Shirts: S × 2 · M × 1');
    expect(email.htmlBody).toContain('Experience total');
    expect(email.htmlBody).toContain('Experiences');
    expect(email.htmlBody).toContain('Add-ons');
    expect(email.htmlBody).toContain('Discount');
    expect(email.textBody).toContain('Total paid');
    expect(email.htmlBody).toContain('Customer details');
    expect(email.htmlBody).toContain('Alex Smith');
    expect(email.htmlBody).toContain('United Kingdom (+44)');
    expect(email.htmlBody).toContain('Cancellation policy');
    expect(email.htmlBody).toContain('Custom cancellation terms.');
    expect(email.htmlBody).not.toContain('24 hours or more before the start time');
    expect(email.htmlBody).toContain('Krakow&#39;s biggest night out');
    expect(email.htmlBody).toContain('Start with an unlimited open bar');
    expect(email.htmlBody).toContain('Open bar with unlimited drinks for 1 hour');
    expect(email.htmlBody).toContain('Bring a valid photo ID.');
    expect(email.htmlBody).toContain('Adam Mickiewicz Monument');
    expect(email.htmlBody).toContain('Search for the pink umbrella!');
    expect(email.htmlBody).toContain('OPEN IN GOOGLE MAPS');
    expect(email.textBody).toContain('MEETING POINT');
    expect(email.textBody).toContain('+48791847981');
    expect(email.textBody).toContain('pubthroughkrakow@gmail.com');
    expect(`${email.subject}${email.htmlBody}${email.textBody}`).not.toMatch(/Ã|Â|â|Ä|Ĺ/);
  });

  it('omits the cancellation policy when none is configured', async () => {
    mockedGetConfigValue.mockReturnValue(null);

    const email = await buildCustomerStorefrontEmail(order);
    expect(email.attachments).toEqual([]);
    expect(email.htmlBody).not.toContain('Booking barcode');

    expect(email.htmlBody).not.toContain('Cancellation policy');
    expect(email.textBody).not.toContain('CANCELLATION POLICY');
  });

  it('builds an operator notification with contact and payment details', () => {
    const email = buildInternalStorefrontEmail(order, bookingIds, productDetails);

    expect(email.subject).toBe('New Order - Saturday, 15 August 2026 | 1 Man · 1 Woman | PLN\u00a0210.00');
    expect(email.htmlBody).toContain('alex@example.com');
    expect(email.htmlBody).toContain('41001');
    expect(email.htmlBody).toContain('1 man · 1 woman');
    expect(email.htmlBody).toContain('T-Shirts: S × 2 · M × 1');
    expect(email.htmlBody).toContain('Experiences');
    expect(email.htmlBody).toContain('Customer details');
    expect(email.htmlBody).toContain('Adam Mickiewicz Monument');
    expect(email.textBody).toContain('+48123456789');
    expect(email.textBody).toContain('KRAKOW10');
  });

  it.each([
    [1, 1, 0, '1 Man'], [2, 2, 0, '2 Men'], [1, 0, 1, '1 Woman'], [2, 0, 2, '2 Women'],
    [3, 2, 1, '2 Men · 1 Woman'], [3, 1, 2, '1 Man · 2 Women'],
    [1, 0, 0, '1 Guest'], [3, 0, 0, '3 Guests'], [3, 1, 0, '1 Man · 2 Unspecified'],
    [2, 4, 0, '2 Guests'],
  ])('formats the operator subject for %s guests (%s men, %s women)', (quantity, men, women, expected) => {
    const subjectOrder = { ...order, items: [{ ...order.items![0], quantity, options: { participants: { men, women } } }] } as StorefrontOrder;
    expect(buildInternalStorefrontEmail(subjectOrder).subject).toBe(
      `New Order - Saturday, 15 August 2026 | ${expected} | PLN\u00a0210.00`,
    );
  });

  it('shows only populated marketing fields directly under the payment introduction and escapes HTML', () => {
    const email = buildInternalStorefrontEmail({
      ...order, attribution: {
        utm_source: 'google', utm_medium: ' cpc ', utm_campaign: '<summer & friends>',
        utm_term: ' pub crawl krakow ', utm_content: '<creative & sitelink>',
      },
    } as StorefrontOrder);
    expect(email.textBody).toContain('Alex Smith completed payment.\nSource: google\nMedium: cpc\nCampaign: <summer & friends>\nTerm: pub crawl krakow\nContent: <creative & sitelink>\nDiscount Code: KRAKOW10');
    expect(email.htmlBody).toContain('&lt;summer &amp; friends&gt;');
    expect(email.htmlBody).not.toContain('<summer & friends>');
    expect(email.htmlBody).toContain('pub crawl krakow');
    expect(email.htmlBody).toContain('&lt;creative &amp; sitelink&gt;');
    expect(email.htmlBody).not.toContain('<creative & sitelink>');
    expect(email.htmlBody).not.toContain('utm_source');
    expect(email.htmlBody).not.toContain('The confirmed experiences and customer details are below.');
    expect(email.textBody.match(/Discount Code:/g)).toHaveLength(1);
  });

  it('omits the marketing section when no UTM or discount values exist', () => {
    const email = buildInternalStorefrontEmail({
      ...order, discountCode: ' ', attribution: { utm_source: '', utm_medium: ' ', utm_campaign: null, utm_term: ' ', utm_content: null },
    } as unknown as StorefrontOrder);
    expect(email.textBody).not.toMatch(/Source:|Medium:|Campaign:|Term:|Content:|Discount Code:/);
    expect(email.htmlBody).not.toContain('table-layout:fixed');
  });

  it.each([
    [{ utm_term: 'pub crawl krakow', utm_content: ' ' }, 'Term: pub crawl krakow', 'Content:'],
    [{ utm_term: null, utm_content: 'booking_button' }, 'Content: booking_button', 'Term:'],
  ])('shows an available new field without requiring the original three tags', (attribution, present, absent) => {
    const email = buildInternalStorefrontEmail({ ...order, discountCode: null, attribution } as StorefrontOrder);
    expect(email.textBody).toContain(present);
    expect(email.textBody).not.toContain(absent);
    expect(email.textBody).not.toMatch(/Source:|Medium:|Campaign:|Discount Code:/);
    expect(email.htmlBody).toContain('table-layout:fixed');
  });

  it('includes term and content in the actual internal delivery without resending the customer email', async () => {
    mockedGetConfigValue.mockImplementation((key) => key === 'STOREFRONT_NOTIFICATION_EMAIL' ? 'operations@example.com' : null);
    const transaction = {};
    (sequelize.transaction as jest.Mock).mockImplementation((callback) => callback(transaction));
    const storedOrder = { ...order, update: jest.fn(), customerEmailSentAt: new Date(), internalEmailSentAt: null,
      attribution: { utm_term: 'pub crawl krakow', utm_content: 'booking_button' } } as unknown as StorefrontOrder;
    jest.mocked(findLockedStorefrontOrderWithItems).mockResolvedValue(storedOrder);
    jest.mocked(Booking.findAll).mockResolvedValue([]);
    jest.mocked(Product.findAll).mockResolvedValue([]);

    await deliverStorefrontOrderEmails(order.publicId);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      to: 'operations@example.com',
      textBody: expect.stringContaining('Term: pub crawl krakow\nContent: booking_button'),
      htmlBody: expect.stringContaining('pub crawl krakow'),
    }));
    expect(storedOrder.update).toHaveBeenCalledWith({ internalEmailSentAt: expect.any(Date) }, { transaction });
  });

  it('keeps the customer introduction after the booking-reference barcode', async () => {
    const email = await buildCustomerStorefrontEmail(order, bookingIds, productDetails);
    const barcodeAt = email.htmlBody.indexOf('src="cid:booking-41001@omnilodge"');
    const introAt = email.htmlBody.indexOf('Your payment was successful.');
    expect(barcodeAt).toBeGreaterThan(-1);
    expect(introAt).toBeGreaterThan(barcodeAt);
    expect(email.htmlBody.indexOf('Experience details')).toBeGreaterThan(introAt);
    expect(email.htmlBody).not.toContain('Show this to the team at check-in.');
  });

  it('uses the order reference and shows each OmniLodge ID for multiple experiences', async () => {
    const firstItem = order.items![0];
    const secondItem = {
      ...firstItem,
      id: 502,
      productName: 'Krakow Boat Party',
    } as StorefrontOrderItem;
    const multiOrder = {
      ...order,
      items: [firstItem, secondItem],
    } as StorefrontOrder;
    const email = await buildCustomerStorefrontEmail(multiOrder, new Map([[501, 41001], [502, 41002]]));
    expect(email.attachments.map((attachment) => attachment.contentId)).toEqual([
      'booking-41001@omnilodge', 'booking-41002@omnilodge',
    ]);
    expect(email.htmlBody).toContain('src="cid:booking-41001@omnilodge"');
    expect(email.htmlBody).toContain('src="cid:booking-41002@omnilodge"');

    expect(email.htmlBody).toContain('Order reference');
    expect(email.htmlBody).toContain(order.publicId);
    expect(email.htmlBody).toContain('OmniLodge booking ID');
    expect(email.htmlBody).toContain('41001');
    expect(email.htmlBody).toContain('41002');
  });

  it('escapes customer-controlled values in HTML', async () => {
    const unsafe = {
      ...order,
      customerFirstName: '<img src=x onerror=alert(1)>',
    } as unknown as StorefrontOrder;

    const email = await buildCustomerStorefrontEmail(unsafe, bookingIds);
    expect(email.htmlBody).not.toContain('<img src=x');
    expect(email.htmlBody).toContain('&lt;img src=x');
  });

  it('builds reserved-booking instructions without claiming payment was received', () => {
    const pendingOrder = {
      ...order,
      paymentStatus: 'unpaid',
      paymentMethod: 'bank_transfer',
      paymentReference: 'KTK-BT-000321',
      paymentDueAt: null,
    } as unknown as StorefrontOrder;
    const email = buildCustomerBankTransferInstructionsEmail(
      pendingOrder,
      {
        beneficiary: 'Krawl Through Krakow Sp. z o.o.',
        iban: 'PL00123456789012345678901234',
        bic: 'BANKPLPW',
        bankName: 'Example Bank',
        instructions: 'Use the exact reference.',
      },
      bookingIds,
      productDetails,
    );

    expect(email.subject).toContain('Bank transfer details');
    expect(email.htmlBody).toContain('Awaiting bank transfer');
    expect(email.htmlBody).toContain('KTK-BT-000321');
    expect(email.htmlBody).toContain('PL00123456789012345678901234');
    expect(email.htmlBody).toContain('Krawl Through Krakow Sp. z o.o.');
    expect(email.textBody).toContain('Your final booking confirmation will be sent');
    expect(email.htmlBody).not.toContain('Paid in full');
    expect(email.textBody).not.toContain('Payment received');
    expect(email.textBody).toContain('Reservation expiry: No expiry');
    expect(email.htmlBody).toContain('No expiry');
    expect(email.textBody).not.toContain('Pay by:');
    expect(email.htmlBody).not.toContain('Pay by');
  });

  it('builds a distinct cancellation notice for an unpaid bank-transfer reservation', () => {
    const cancelledOrder = {
      ...order,
      status: 'cancelled',
      paymentStatus: 'unpaid',
      paymentMethod: 'bank_transfer',
      paymentReference: 'KTK-BT-000321',
    } as unknown as StorefrontOrder;

    const email = buildCustomerBankTransferCancellationEmail(
      cancelledOrder,
      bookingIds,
      productDetails,
    );

    expect(email.subject).toContain('Booking cancelled');
    expect(email.htmlBody).toContain('Reservation cancelled');
    expect(email.htmlBody).toContain('41001');
    expect(email.textBody).toContain('no refund is due');
    expect(email.htmlBody).not.toContain('Payment confirmed');
    expect(email.textBody).not.toContain('Total paid');
  });

  it('explains when an unpaid bank-transfer hold expired at its deadline', () => {
    const expiredOrder = {
      ...order,
      status: 'cancelled',
      paymentStatus: 'unpaid',
      paymentMethod: 'bank_transfer',
      metadata: { bankTransferCancellationReason: 'payment_deadline_expired' },
    } as unknown as StorefrontOrder;

    const email = buildCustomerBankTransferCancellationEmail(expiredOrder, bookingIds);

    expect(email.subject).toContain('Booking reservation expired');
    expect(email.htmlBody).toContain('Reservation expired');
    expect(email.textBody).toContain('deadline passed before payment was recorded');
  });

  it('requires the internal confirmation marker only when an internal recipient is configured', () => {
    mockedGetConfigValue.mockReturnValueOnce('bookings@example.com');
    expect(isStorefrontOrderConfirmationEmailComplete({
      ...order,
      customerEmailSentAt: new Date(),
      internalEmailSentAt: null,
    } as StorefrontOrder)).toBe(false);

    mockedGetConfigValue.mockReturnValueOnce('');
    expect(isStorefrontOrderConfirmationEmailComplete({
      ...order,
      customerEmailSentAt: new Date(),
      internalEmailSentAt: null,
    } as StorefrontOrder)).toBe(true);
  });

  it('treats intentionally disabled confirmation recipients as complete', () => {
    mockedGetConfigValue.mockReturnValueOnce('bookings@example.com');
    expect(isStorefrontOrderConfirmationEmailComplete({
      ...order,
      metadata: {
        confirmationNotifications: {
          customerConfirmation: false,
          internalConfirmation: false,
        },
      },
      customerEmailSentAt: null,
      internalEmailSentAt: null,
    } as StorefrontOrder)).toBe(true);
  });

  it('still waits for enabled recipients when only one confirmation channel is disabled', () => {
    mockedGetConfigValue.mockReturnValueOnce('bookings@example.com');
    expect(isStorefrontOrderConfirmationEmailComplete({
      ...order,
      metadata: {
        confirmationNotifications: {
          customerConfirmation: false,
          internalConfirmation: true,
        },
      },
      customerEmailSentAt: null,
      internalEmailSentAt: null,
    } as StorefrontOrder)).toBe(false);

    mockedGetConfigValue.mockReturnValueOnce('bookings@example.com');
    expect(isStorefrontOrderConfirmationEmailComplete({
      ...order,
      metadata: {
        confirmationNotifications: {
          customerConfirmation: false,
          internalConfirmation: true,
        },
      },
      customerEmailSentAt: null,
      internalEmailSentAt: new Date(),
    } as StorefrontOrder)).toBe(true);
  });
});
