import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { financialCurrencies, isCalendarDate } from './financeValidation';
import { validReceiptAmount } from './receiptDrafts';

const terms = ['receipt', 'invoice', 'payment confirmation', 'order confirmation', 'order confirmed',
  'thanks for your', 'thank you for your', 'purchase confirmation', 'delivery order', 'payment received',
  'payment was sent', 'transfer', 'was sent', 'you sent', 'money sent', 'autopay', 'auto pay',
  'automatic payment', 'payment scheduled', 'payment is scheduled', 'refund', 'credit from', 'credit issued',
  'monthly statement', 'billing statement', 'bill', 'payment has been received', 'payment was received'];
export const gmailDiscoverySearch = `{${terms.map(term => `subject:"${term}"`).join(' ')}} -in:sent -in:drafts`;

const skipped = new Set(['head', 'script', 'style', 'template', 'noscript', 'svg', 'img']);
const blocks = new Set(['address', 'article', 'blockquote', 'br', 'div', 'footer', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'header', 'hr', 'li', 'main', 'p', 'pre', 'section', 'table', 'tr']);

export function gmailHtmlText(html: string) {
  if (html.length > 48_000) return '';
  const parts: string[] = [];
  function visit(node: DefaultTreeAdapterTypes.Node, depth: number) {
    if (depth > 40) return;
    if ('value' in node) {
      parts.push(node.value.replace(/\s+/g, ' '));
      return;
    }
    if (!('childNodes' in node)) return;
    const tag = 'tagName' in node ? node.tagName : '';
    if (skipped.has(tag)) return;
    const block = blocks.has(tag);
    if (block) parts.push('\n');
    for (const child of node.childNodes.slice(0, 500)) visit(child, depth + 1);
    if (block) parts.push('\n');
    else if (tag === 'td' || tag === 'th') parts.push(' ');
  }
  visit(parse(html), 0);
  return parts.join('').replace(/ +/g, ' ').replace(/ *\n[ \n]*/g, '\n').trim();
}

export type GmailDraftKind = 'purchase' | 'credit' | 'transfer' | 'scheduled_transfer' | 'scheduled_payment' | 'bill' | 'payment';

function classifySubject(subject: string): GmailDraftKind | null {
  const text = subject.normalize('NFKC').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ');
  if (/\b(?:refund(?:ed)?|credit\s+(?:from|issued|for)|credited)\b/i.test(text)) return 'credit';
  if (/\b(?:transfer|e transfer)\b/i.test(text)) return /\bschedul(?:ed|ing)\b/i.test(text) ? 'scheduled_transfer' : 'transfer';
  if (/\b(?:auto\s*pay|automatic payment|payment\s+(?:(?:is|was|has been)\s+)?scheduled)\b/i.test(text)) return 'scheduled_payment';
  if (/\b(?:you sent|money sent|funds sent|to\s+.{1,100}\s+was sent)\b/i.test(text)) return 'transfer';
  if (/\bpayment\s+(?:(?:has been|was)\s+)?received\b/i.test(text)) return 'payment';
  if (/^(?:your\s+)?bill[.!]?$/i.test(text.trim()) || /\b(?:monthly statement|billing statement|bill (?:is ready|due|available))\b/i.test(text)) return 'bill';
  if (/\b(?:receipts?|invoices?|payment (?:confirmation|received|was sent)|purchase confirmation|order (?:confirmation|confirmed)|(?:thank you|thanks) for your .{0,35}(?:order|purchase))\b/i.test(text)) return 'purchase';
  return null;
}

const moneyPattern = /^(?:(USD|GHS|CAD|EUR|GBP|AUD|NZD|CHF|JPY|US\$|CA\$|C\$|AU\$|A\$|NZ\$|[$\u20ac\u00a3])\s*)?(\d{1,3}(?:,\d{3})+|\d{1,10})(\.\d{1,2})?(?:\s+(USD|GHS|CAD|EUR|GBP|AUD|NZD|CHF|JPY))?$/i;
const currencyOf = (value: string | undefined) => {
  if (!value) return null;
  const alias: Record<string, string> = { 'US$': 'USD', 'CA$': 'CAD', 'C$': 'CAD', 'AU$': 'AUD', 'A$': 'AUD', 'NZ$': 'NZD',
    '\u20ac': 'EUR', '\u00a3': 'GBP' };
  const token = value.toUpperCase();
  return alias[token] ?? (financialCurrencies.includes(token) ? token : null);
};

function parseMoney(text: string) {
  const match = moneyPattern.exec(text.trim());
  if (!match) return [];
  const amount = match[2].replace(/,/g, '') + (match[3] ?? '');
  const prefix = currencyOf(match[1]);
  const suffix = currencyOf(match[4]);
  return validReceiptAmount(amount) && !(prefix && suffix && prefix !== suffix) ? [{ amount, currency: suffix ?? prefix }] : [];
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function dateFromNotice(text: string) {
  const dates = [...text.matchAll(/\b(?:scheduled for|set for|scheduled on|payment date|transfer date|will be (?:paid|sent|debited|withdrawn) on|due on)\s*:?\s*(?:(\d{4}-\d{2}-\d{2})|(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+(\d{4}))/gi)]
    .map(([, iso, month, day, year]) => iso ?? `${year}-${String(months.indexOf(month.slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`)
    .filter(isCalendarDate);
  const distinct = new Set(dates);
  return distinct.size === 1 ? dates[0] : null;
}

export function inspectGmailDraft(subject: string, text: string, sender = '') {
  const kind = classifySubject(subject);
  const amounts = text.replace(/\u00a0/g, ' ').split(/\r?\n/).flatMap(line => {
    const total = /^\s*(?:total paid|amount paid|grand total|total charged|order total|payment amount|amount received|payment received|transfer amount|refund amount|amount refunded|credit amount|total due|amount due|balance due|total)\s*:?\s+(.+?)\s*$/i.exec(line);
    return total ? parseMoney(total[1]) : [];
  });
  if (kind === 'transfer' || kind === 'credit') {
    const notice = /(?:\byour\s+|\b(?:you|we)\s+(?:sent|refunded)\s+|\b(?:credit|refund)\s+of\s+)((?:(?:[A-Z]{3}|US\$|CA\$|C\$|[$\u20ac\u00a3])\s*)\d[\d,]*(?:\.\d{1,2})?(?:\s+[A-Z]{3}\b)?)/i.exec(subject);
    if (notice) amounts.push(...parseMoney(notice[1]));
    if (kind === 'credit') {
      const refund = /\byou(?:['\u2019]re|\s+are)\s+getting\s+an?\s+([^:\r\n]{1,40}?)\s+refund\b/i.exec(subject);
      if (refund) amounts.push(...parseMoney(refund[1]));
    }
  }
  const amount = amounts.length && amounts.every(item => Number(item.amount) === Number(amounts[0].amount))
    ? amounts[0].amount : null;
  const currencies = new Set(amounts.flatMap(item => item.currency ? [item.currency] : []));
  const currency = amount && currencies.size === 1 ? [...currencies][0] : null;
  const scheduled = kind === 'scheduled_payment' || kind === 'scheduled_transfer' || kind === 'bill';
  const name = kind === 'credit' ? /\bcredit from\s+([a-z][a-z &'./-]{1,60})/i.exec(subject)?.[1]
    : kind === 'transfer' ? /\bto\s+(.{2,80}?)\s+was sent\b/i.exec(subject)?.[1]
    : kind === 'purchase' ? /\b(?:your )?receipt from\s+([a-z][a-z &'./-]{1,60})/i.exec(subject)?.[1]
      ?? /^your\s+([a-z][a-z0-9 &'./-]{1,60})\s+subscription receipt[.!]?$/i.exec(subject.trim())?.[1]
    : kind === 'bill' ? /^your\s+(.{2,80}?)\s+monthly statement\b/i.exec(subject)?.[1] : undefined;
  const senderName = /^(.{2,90}?)\s*<[^<>]+>$/.exec(sender.trim())?.[1].replace(/^"|"$/g, '').trim();
  const senderMerchant = senderName && !/@|^(?:no[._ -]?reply|do[._ -]?not[._ -]?reply|support|notifications?|receipts?|billing|customer service|payments?|orders?|refunds?)$/i.test(senderName)
    ? senderName : null;
  return { kind, amount, currency, merchant: name?.trim().replace(/[.,:;!?]+$/, '') || (scheduled ? senderMerchant : null),
    senderMerchant: kind ? senderMerchant : null,
    recognizableSubject: kind === 'purchase' && /^(?:thanks|thank you) for your delivery order(?:[.!,:]|$)/i.test(subject.trim())
      || kind === 'transfer' && /^your transfer (?:was successful|has started)[.!]?$/i.test(subject.trim()),
    date: scheduled ? dateFromNotice(`${subject}\n${text}`) : null };
}
