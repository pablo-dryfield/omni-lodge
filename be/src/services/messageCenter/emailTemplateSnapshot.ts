import { jsonDigest } from '../../utils/canonicalJson.js';

export function emailTemplateSourceDigest(template: { id: unknown; templateType: unknown; subjectTemplate: unknown; bodyTemplate: unknown; isActive: unknown }) {
  return jsonDigest({ id: Number(template.id), type: template.templateType, subject: template.subjectTemplate, body: template.bodyTemplate, active: template.isActive });
}
