import type { ConfigDefinition } from './appConfigRegistry.js';
export const SOCIAL_MEDIA_READ_CONFIG: ConfigDefinition[] = [
  { key: 'SOCIAL_MEDIA_API_PAGE_SIZE', label: 'Social Media metadata page size', category: 'Social Media', valueType: 'number',
    defaultValue: 25, impact: 'low', validation: { required: true, integer: true, min: 1, max: 200 },
    description: 'Default number of ideas, selectable ideas or contributors per explicitly paginated metadata request. Refreshed on each such request; the existing full-board UI response and media uploads are unchanged.' },
  { key: 'SOCIAL_MEDIA_API_MAX_PAGE_SIZE', label: 'Maximum Social Media metadata page size', category: 'Social Media', valueType: 'number',
    defaultValue: 100, impact: 'medium', validation: { required: true, integer: true, min: 1, max: 200 },
    description: 'Maximum requested metadata rows per page. The default page size is capped by this value. Applies to the next paginated request without restart; it does not change module permissions, publishing or upload limits.' },
];
