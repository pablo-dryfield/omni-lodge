import { CONFIG_DEFINITION_MAP } from './appConfigRegistry';

describe('application configuration registry', () => {
  it('registers live reliability controls with bounded defaults', () => {
    expect(CONFIG_DEFINITION_MAP.get('PERFORMANCE_DIAGNOSTIC_MAX_GROUPS')).toMatchObject({
      category: 'Performance & reliability', defaultValue: 1000,
      validation: { required: true, integer: true, min: 100, max: 5000 },
    });
    expect(CONFIG_DEFINITION_MAP.get('BACKEND_MEMORY_RESTART_MB')).toMatchObject({
      category: 'Performance & reliability', defaultValue: 1024,
      validation: { required: true, integer: true, min: 512, max: 16384 },
    });
    expect(CONFIG_DEFINITION_MAP.get('BACKEND_MEMORY_RECOVERY_ENABLED')).toMatchObject({ defaultValue: true, valueType: 'boolean' });
  });
  it('registers the Google Ads-only API version with a validated safe default', () => {
    const definition = CONFIG_DEFINITION_MAP.get('GOOGLE_ADS_API_VERSION');
    expect(definition).toMatchObject({
      label: 'Google Ads API version',
      category: 'Google API',
      valueType: 'string',
      defaultValue: 'v26',
      impact: 'medium',
      validation: { required: true, maxLength: 4, pattern: '^v[1-9]\\d{0,2}$' },
    });
    expect(definition?.isSecret).not.toBe(true);
    expect(definition?.isEditable).not.toBe(false);
  });

  it('registers the automatic notification inbox polling control', () => {
    expect(CONFIG_DEFINITION_MAP.get('NOTIFICATION_INBOX_POLLING_ENABLED')).toMatchObject({
      category: 'Notifications',
      valueType: 'boolean',
      defaultValue: true,
    });
    expect(CONFIG_DEFINITION_MAP.get('NOTIFICATION_INBOX_POLLING_ENABLED')?.isSecret).not.toBe(true);
  });

  it('registers the public staff badge campaign destination', () => {
    expect(CONFIG_DEFINITION_MAP.get('BADGE_CAMPAIGN_BASE_URL')).toMatchObject({
      category: 'Badge Printing',
      valueType: 'string',
      defaultValue: 'https://krawlthroughkrakow.com/store2/pub-crawl-28/#book',
      impact: 'medium',
      validation: {
        required: true,
        maxLength: 2048,
        format: 'https-url',
      },
    });
    expect(CONFIG_DEFINITION_MAP.get('BADGE_CAMPAIGN_BASE_URL')?.isSecret).not.toBe(true);
  });

  it('registers configurable bank-transfer accounts and payment deadline', () => {
    expect(CONFIG_DEFINITION_MAP.get('STOREFRONT_BANK_TRANSFER_ACCOUNTS')).toMatchObject({
      category: 'Storefront',
      valueType: 'json',
      defaultValue: '{}',
      impact: 'high',
      validation: { maxLength: 10000 },
    });
    expect(CONFIG_DEFINITION_MAP.get('STOREFRONT_BANK_TRANSFER_DUE_HOURS')).toMatchObject({
      category: 'Storefront',
      isEditable: false,
      valueType: 'number',
      defaultValue: 48,
      validation: { required: true, integer: true, min: 1, max: 336 },
    });
  });

  it('registers Airbnb sent-money cancellation amount inference', () => {
    expect(CONFIG_DEFINITION_MAP.get('AIRBNB_SENT_MONEY_TOTAL_PER_GUEST_PLN')).toMatchObject({
      category: 'Booking Parsers',
      valueType: 'number',
      defaultValue: 125,
      validation: { required: true, min: 1 },
    });
  });

  it('registers isolated Food Tour Stripe credentials as secrets', () => {
    expect(CONFIG_DEFINITION_MAP.get('FOOD_TOUR_STRIPE_SECRET_KEY')).toMatchObject({
      category: 'Stripe',
      valueType: 'string',
      defaultValue: null,
      isSecret: true,
      impact: 'high',
    });
    expect(CONFIG_DEFINITION_MAP.get('FOOD_TOUR_STRIPE_TEST_SECRET_KEY')).toMatchObject({
      category: 'Stripe',
      valueType: 'string',
      defaultValue: null,
      isSecret: true,
      impact: 'high',
    });
  });
});
