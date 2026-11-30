import { createHash } from 'node:crypto';
import { financialCurrencies, isCalendarDate, isDecimalAmount } from './financeValidation';

export const validReceiptAmount = (value: unknown) =>
  isDecimalAmount(value) && !value.startsWith('-') && Number(value) > 0 && value.split('.')[0].length <= 10;

export const hashReceiptSource = (value: string) => createHash('sha256').update(value).digest('hex');

export const insertReceiptDraft = `INSERT INTO finance_receipt_drafts
  (user_id, fingerprint, merchant, amount, currency, receipt_date, gmail_source, gmail_mailbox)
  VALUES ($1, $2, $3, $4, $5, $6, $7::text IS NOT NULL, $7) ON CONFLICT (user_id, fingerprint) DO NOTHING`;

export function receiptDraftValues(userId: string | undefined, text: string, gmailMailbox: string | null = null, inferTotals = false) {
  const normalized = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).join('\n').trim();
  const extract = (label: string) => {
    const pattern = new RegExp(`^${label}:[ \\t]*(.*)$`, 'i');
    const matches = normalized.split('\n').flatMap(line => {
      const value = line.match(pattern)?.[1].trim();
      return value === undefined ? [] : [value];
    });
    return matches.length === 1 && matches[0] ? matches[0] : null;
  };
  const merchant = extract('merchant');
  const explicitAmount = extract('amount');
  const totals = inferTotals && !explicitAmount ? normalized.split('\n').flatMap(line => {
    const match = /^(?:total paid|amount paid|grand total):?[ \t]+(?:([A-Z]{3})[ \t]+)?(?:[$\u20ac\u00a3][ \t]*)?(\d+(?:\.\d{1,2})?)(?:[ \t]+([A-Z]{3}))?$/i.exec(line);
    if (!match || (match[1] && match[3] && match[1].toUpperCase() !== match[3].toUpperCase())) return [];
    return [{ amount: match[2], currency: (match[1] ?? match[3])?.toUpperCase() }];
  }) : [];
  const total = totals.length === 1 ? totals[0] : undefined;
  const amount = explicitAmount ?? total?.amount;
  const currency = extract('currency')?.toUpperCase() ?? total?.currency;
  const receiptDate = extract('date');
  return [userId, hashReceiptSource(normalized), merchant && merchant.length <= 200 ? merchant : null,
    validReceiptAmount(amount) ? amount : null, currency && financialCurrencies.includes(currency) ? currency : null,
    isCalendarDate(receiptDate) ? receiptDate : null, gmailMailbox];
}
