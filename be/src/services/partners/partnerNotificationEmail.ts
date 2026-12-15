export const partnerNotificationKinds = ['trackingBookings', 'integrationBookings', 'paymentsReceived'] as const;
export type PartnerNotificationKind = typeof partnerNotificationKinds[number];
export type PartnerNotificationPayload = {
  reference: string; source: string; amount?: number; currency?: string; paidDate?: string;
  experiences?: Array<{ name: string; date: string; time?: string; guests: number }>;
};
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function partnerNotificationEmail(kind: PartnerNotificationKind, payload: PartnerNotificationPayload, name: string, partnerId: number, baseUrl: string) {
  const payment = kind === 'paymentsReceived';
  const title = payment ? 'Payment received' : kind === 'trackingBookings' ? 'New tracking link booking' : 'New integration booking';
  const url = new URL('/partners', baseUrl);
  url.searchParams.set('partnerId', String(partnerId)); url.searchParams.set('tab', 'bookings'); url.searchParams.set('bookingSection', payment ? 'statements' : 'overview');
  const amount = payload.amount != null && Number.isFinite(payload.amount) ? new Intl.NumberFormat('en-GB', { style: 'currency', currency: payload.currency || 'PLN' }).format(payload.amount) : '';
  const details = payment ? `<p style="font-size:26px;font-weight:700;color:#1971c2;margin:16px 0">${escape(amount)}</p><p>${escape(payload.source)}${payload.paidDate ? ` · ${escape(payload.paidDate)}` : ''}</p>`
    : (payload.experiences ?? []).map(item => `<div style="padding:16px 0;border-bottom:1px solid #e9ecef"><strong>${escape(item.name)}</strong><br>${escape(item.date)}${item.time ? ` · ${escape(item.time)}` : ''}<br>${escape(item.guests)} ${item.guests === 1 ? 'guest' : 'guests'}</div>`).join('');
  const text = `Hi ${name},\n\n${title}\nReference: ${payload.reference}\n${payment ? `${amount}\n${payload.source}\n${payload.paidDate ?? ''}` : (payload.experiences ?? []).map(item => `${item.name}: ${item.date} ${item.time ?? ''} — ${item.guests} guests`).join('\n')}\n\nView in OmniLodge: ${url}\n\nManage these emails under Partners → Notifications.`;
  return { subject: `${title}: ${payload.reference}`.replace(/[\r\n]/g, ' '), text,
    html: `<!doctype html><html><body style="margin:0;background:#f3f5f8;font-family:Arial,sans-serif;color:#172b4d"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:auto;background:white;border-radius:16px;overflow:hidden"><tr><td style="background:#1971c2;color:white;padding:24px;font-size:23px;font-weight:700">OmniLodge Partners</td></tr><tr><td style="padding:28px"><p>Hi ${escape(name)},</p><h1 style="font-size:24px;margin:20px 0">${title}</h1><p style="color:#5c677d">Reference: <strong>${escape(payload.reference)}</strong></p>${details}<p style="margin:28px 0"><a href="${escape(url.toString())}" style="display:inline-block;background:#1971c2;color:white;text-decoration:none;padding:14px 22px;border-radius:8px;font-weight:700">${payment ? 'View Statements' : 'View Bookings'}</a></p><p style="font-size:12px;color:#778399;margin-bottom:0">Manage these emails under Partners → Notifications.</p></td></tr></table></td></tr></table></body></html>` };
}
