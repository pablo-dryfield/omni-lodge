import type { ConfigDefinition } from './appConfigRegistry.js';

export const TSHIRT_SIZE_FOLLOWUP_CONFIG: ConfigDefinition[] = [
  { key: 'GYG_TSHIRT_SIZE_FOLLOWUP_ENABLED', label: 'Collect GetYourGuide T-shirt sizes', category: 'GetYourGuide Integration', valueType: 'boolean', defaultValue: false, impact: 'high',
    description: 'Sends the approved size-selection template for new API T-shirt entitlements, then collects each shirt separately. Only new API events create requests; historical bookings are never scanned. Enable only with recorded customer consent. Uses the administrator who enables this setting as sender. Stock is fulfilled separately at check-in or later; selecting a size does not reserve stock. Applies on the next Message Center tick.' },
  { key: 'GYG_TSHIRT_SIZE_TEMPLATE_NAME', label: 'T-shirt size WhatsApp template', category: 'GetYourGuide Integration', valueType: 'string', defaultValue: 'ktk_tshirt_size_selection', impact: 'medium',
    validation: { required: true, maxLength: 512 }, description: 'Approved English template with S, M, L, XL and XXL quick replies. Does not change the existing pub crawl reminder. Refreshed before dispatch.' },
  { key: 'GYG_TSHIRT_SIZE_TEMPLATE_LANGUAGE', label: 'T-shirt size template language', category: 'GetYourGuide Integration', valueType: 'string', defaultValue: 'en_US', impact: 'low', validation: { required: true, maxLength: 32 }, description: 'Meta language code of the approved size-selection template.' },
];
