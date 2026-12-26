import { createHash } from 'node:crypto';

export const receiptKinds = ['bill', 'expense', 'scheduled_payment', 'scheduled_transfer'] as const;
export const scheduleKinds = ['bill', 'scheduled_payment', 'scheduled_transfer'] as const;
export const scheduleFrequencies = ['once', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as const;
export type ScheduleFrequency = typeof scheduleFrequencies[number];

const normalized = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const key = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const hasName = (value: string) => /[\p{L}\p{N}]/u.test(value) && !/^(?:unknown|bank|card|credit card|payment|bill|merchant|service)$/i.test(value);

export const receiptAccountName = (value: string | null) => value?.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() ?? '';

export function receiptRoutingKey(mailbox: string | null, kind: string | null, merchant: string | null,
  sender = '', subject = '', text = ''): string | null {
  const name = normalized(merchant ?? '');
  if (!mailbox) {
    const fields = text.split(/\r?\n/).filter(Boolean);
    const labels = fields.map(line => /^\s*(merchant|amount|currency|date)\s*:/i.exec(line)?.[1].toLowerCase());
    return hasName(name) && labels.includes('merchant') && labels.every(Boolean) ? key(['manual-fields', name]) : null;
  }
  const address = normalized(/<([^<>]+)>$/.exec(sender.trim())?.[1] ?? sender);
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(address)) return null;
  const pattern = normalized(subject)
    .replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, '{date}')
    .replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,\s+\d{4})?\b/g, '{date}')
    .replace(/[$€£]\s*\d[\d,.]*|\b(?:usd|cad|eur|gbp|ghs)\s+\d[\d,.]*/g, '{amount}');
  const accounts = [...new Set([...text.matchAll(/(?:\bending\s+(?:in|with)\s+|[*•]{2,}\s*)(\d{4})(?!\d)/gi)]
    .map(match => match[1]))].sort().join(',');
  return pattern && /[a-z]/i.test(pattern.replace(/\{[^}]+\}/g, ''))
    ? key(['gmail-sender-subject', mailbox, address, kind ?? '', pattern, hasName(name) ? name : '', accounts])
    : null;
}

export const defaultReceiptKindSql = (source: string) => `CASE ${source}
  WHEN 'bill' THEN 'bill' WHEN 'purchase' THEN 'expense' WHEN 'scheduled_payment' THEN 'scheduled_payment'
  WHEN 'scheduled_transfer' THEN 'scheduled_transfer' END`;

export const receiptKindSql = (prefix = '') => `COALESCE(${prefix}review_kind, ${defaultReceiptKindSql(`${prefix}gmail_kind`)})`;

export function nextScheduleDate(dueOn: string, frequency: ScheduleFrequency, anchor: number) {
  const date = new Date(`${dueOn}T00:00:00Z`);
  if (frequency === 'once') return dueOn;
  if (frequency === 'weekly' || frequency === 'biweekly') {
    date.setUTCDate(date.getUTCDate() + (frequency === 'weekly' ? 7 : 14));
  } else {
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + ({ monthly: 1, quarterly: 3, yearly: 12 }[frequency]));
    const end = new Date(date);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(anchor, end.getUTCDate()));
  }
  return date.toISOString().slice(0, 10);
}
