import { createHash } from 'node:crypto';
import { financialCurrencies, isCalendarDate, isDecimalAmount } from './financeValidation';
import type { inspectGmailDraft } from './gmailDrafts';

export const validReceiptAmount = (value: unknown) =>
  isDecimalAmount(value) && !value.startsWith('-') && Number(value) > 0 && value.split('.')[0].length <= 10;

export const hashReceiptSource = (value: string) => createHash('sha256').update(value).digest('hex');

export const insertReceiptDraft = `INSERT INTO finance_receipt_drafts
  (user_id, fingerprint, merchant, amount, currency, receipt_date, gmail_source, gmail_mailbox, gmail_kind)
  VALUES ($1, $2, $3, $4, $5, $6, $7::text IS NOT NULL, $7, $8) ON CONFLICT (user_id, fingerprint) DO NOTHING`;

export function receiptDraftValues(userId: string | undefined, text: string, gmailMailbox: string | null = null,
  notice?: ReturnType<typeof inspectGmailDraft>, subject = '', sourceIdentity = '') {
  const normalized = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).join('\n').trim();
  const extract = (label: string) => {
    const pattern = new RegExp(`^${label}:[ \\t]*(.*)$`, 'i');
    const matches = normalized.split('\n').flatMap(line => {
      const value = line.match(pattern)?.[1].trim();
      return value === undefined ? [] : [value];
    });
    return matches.length === 1 && matches[0] ? matches[0] : null;
  };
  const merchant = extract('merchant') ?? notice?.merchant ?? notice?.senderMerchant;
  const amount = extract('amount') ?? notice?.amount;
  const currency = extract('currency')?.toUpperCase() ?? notice?.currency ?? (gmailMailbox !== null ? 'USD' : null);
  const kind = notice?.kind ?? null;
  const scheduled = kind === 'scheduled_payment' || kind === 'scheduled_transfer' || kind === 'bill';
  const receiptDate = scheduled ? notice?.date ?? extract('date') : extract('date');
  const fingerprint = hashReceiptSource(!normalized ? `gmail-subject:${subject.trim()}\n${sourceIdentity}`
    : kind && kind !== 'purchase' ? `${subject.trim()}\n${normalized}` : normalized);
  return [userId, fingerprint, merchant && merchant.length <= 200 ? merchant : null,
    validReceiptAmount(amount) ? amount : null, currency && financialCurrencies.includes(currency) ? currency : null,
    isCalendarDate(receiptDate) ? receiptDate : null, gmailMailbox, kind];
}
