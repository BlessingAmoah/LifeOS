import type { Pool } from 'pg';

export const uncategorizedSql = (category: string) =>
  `COALESCE(finance_category_key(${category}), '') IN ('', 'uncategorized')`;

export type CategoryTitle = {
  description: string | null;
  kind: string;
  currency: string;
  account_id: string | null;
};
type History = CategoryTitle & { category: string; category_key: string };
type MatchReason = 'same_title' | 'title_variant' | 'reference_changed' | 'opposite_direction';
type Evidence = { category: string; title: string; reason: MatchReason };
export type CategoryMatch = { suggestion: Evidence } | { reason: 'conflicting_history' | 'no_match' };

const normalize = (title: string) => title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const key = (...values: unknown[]) => JSON.stringify(values);
const generic = new Set('ach atm autopay bank card check credit debit deposit direct electronic from online payment pos purchase to transaction transfer withdrawal zelle'.split(' '));
const informative = (word: string) => /^\p{L}{3,}$/u.test(word) && !generic.has(word);

function features(title: string | null) {
  if (!title || title.length > 256) return;
  const text = normalize(title);
  const transfer = /^transfer (from|to) (.+) (?:x{2,})?(\d{4})$/.exec(text);
  if (transfer) return { text, identity: `${transfer[2]} ${transfer[3]}`, style: 'transfer' as const, direction: transfer[1] };
  if (/^(?:transfer|zelle)\b/.test(text)) {
    const zelle = /^(zelle (?:payment )?(?:to|from) .+?) ([a-z0-9]{8,24})$/.exec(text);
    if (zelle && /\d/.test(zelle[2]) && /[a-z]/.test(zelle[2]) && zelle[1].split(' ').some(informative)) {
      return { text, identity: zelle[1].replace(/^zelle payment /, 'zelle '), style: 'zelle' as const };
    }
    if (!text.split(' ').some(informative)) return;
    return { text, identity: text, style: 'exact' as const };
  }
  const identity = text.replace(/\bdirect dep$/, 'direct deposit')
    .replace(/ (?:pos|autopay|debit card|card purchase)$/, '');
  if (!identity.split(' ').some(informative)) return;
  return { text, identity, style: 'general' as const };
}

type Features = NonNullable<ReturnType<typeof features>>;
type Saved = { row: History; features: Features };
const baseKind = (kind: string) => kind === 'income' || kind === 'expense';
const matchKey = (row: CategoryTitle, title: Features) => title.style === 'transfer'
  ? key(title.style, row.currency, row.account_id, baseKind(row.kind) && row.account_id ? title.identity : title.text)
  : key(title.style, row.currency, row.kind, title.identity);
const bankDirection = (kind: string, direction: string | undefined) =>
  (kind === 'income' && direction === 'from') || (kind === 'expense' && direction === 'to');

function typoKeys(row: CategoryTitle, title: Features) {
  if (!row.account_id || title.style !== 'general') return [];
  const words = title.identity.split(' ');
  return words.flatMap((word, index) => {
    const others = words.filter((_, position) => position !== index);
    return /^\p{L}{6,}$/u.test(word) && informative(word) && others.some(informative)
      ? [{ stem: key(row.currency, row.kind, row.account_id, index, others), word }] : [];
  });
}

function oneEdit(a: string, b: string) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length > b.length) return oneEdit(b, a);
  let index = 0;
  while (index < a.length && a[index] === b[index]) index++;
  return a.slice(index + (a.length === b.length ? 1 : 0)) === b.slice(index + 1);
}

const transferKey = (value: string) => ['transfer', 'transfers'].includes(value);
export function buildTransactionCategoryMatcher(history: History[]) {
  const byTitle = new Map<string, Map<string, Saved>>();
  const byStem = new Map<string, Map<string, Map<string, Saved>>>();
  for (const row of history) {
    const title = features(row.description);
    if (!title) continue;
    const saved = { row, features: title };
    const identity = matchKey(row, title);
    const group = byTitle.get(identity) ?? new Map<string, Saved>();
    const variant = key(row.kind, title.text, row.category_key);
    if (!group.has(variant)) group.set(variant, saved);
    byTitle.set(identity, group);
    for (const { stem, word } of typoKeys(row, title)) {
      const words = byStem.get(stem) ?? new Map<string, Map<string, Saved>>();
      const labels = words.get(word) ?? new Map<string, Saved>();
      if (!labels.has(row.category_key)) labels.set(row.category_key, saved);
      words.set(word, labels);
      byStem.set(stem, words);
    }
  }
  return (row: CategoryTitle): CategoryMatch => {
    const title = features(row.description);
    if (!title) return { reason: 'no_match' };
    const candidates = new Map<string, { evidence: Evidence; rank: number }>();
    const add = (saved: Saved, reason: MatchReason, rank: number) => {
      const category = transferKey(saved.row.category_key) ? 'transfer' : saved.row.category_key;
      if ((candidates.get(category)?.rank ?? -1) >= rank) return;
      candidates.set(category, { evidence: { category: saved.row.category, title: saved.row.description!, reason }, rank });
    };
    let blockedOpposite = false;
    for (const saved of byTitle.get(matchKey(row, title))?.values() ?? []) {
      if (title.style === 'transfer' && saved.features.direction !== title.direction) {
        if (bankDirection(row.kind, title.direction) && bankDirection(saved.row.kind, saved.features.direction)
          && transferKey(saved.row.category_key)) add(saved, 'opposite_direction', 1);
        else if (!transferKey(saved.row.category_key)) blockedOpposite = true;
      } else if (saved.row.kind === row.kind) {
        if (saved.features.text === title.text) add(saved, 'same_title', 4);
        else add(saved, title.style === 'zelle' ? 'reference_changed' : 'title_variant', 3);
      }
    }
    for (const { stem, word } of typoKeys(row, title)) {
      for (const [savedWord, labels] of byStem.get(stem) ?? []) {
        if (oneEdit(word, savedWord)) for (const saved of labels.values()) add(saved, 'title_variant', 2);
      }
    }
    if (candidates.size > 1 || (blockedOpposite && candidates.get('transfer')?.rank === 1)) {
      return { reason: 'conflicting_history' };
    }
    const match = candidates.values().next().value;
    return match ? { suggestion: match.evidence } : { reason: 'no_match' };
  };
}

export async function loadTransactionCategoryMatcher(db: Pick<Pool, 'query'>, owner: string | undefined, currency?: string) {
  const { rows } = await db.query<History>(`
    SELECT t.description, t.currency, t.financial_account_id AS account_id,
      COALESCE(t.allocation_kind, t.type) AS kind, COALESCE(c.label, finance_category_label(
        COALESCE(t.allocation_kind, t.type), t.category)) AS category,
      finance_category_alias_key(COALESCE(t.allocation_kind, t.type), t.category) AS category_key
    FROM transactions t
    LEFT JOIN finance_custom_categories c ON c.user_id = t.user_id AND c.kind = COALESCE(t.allocation_kind, t.type)
      AND c.category_key = finance_category_alias_key(c.kind, t.category)
    WHERE t.user_id = $1 AND NOT (${uncategorizedSql('t.category')})
      AND t.description IS NOT NULL AND t.refund_of_id IS NULL AND t.report_duplicate_of_id IS NULL
      ${currency ? 'AND t.currency = $2' : ''}
    ORDER BY t.transaction_date DESC, t.id`, currency ? [owner, currency] : [owner]);
  return buildTransactionCategoryMatcher(rows);
}
