type Candidate = { date: string; amount: string; type: string; description: string };
export const maxDescriptionLength = 256;
export const candidateLimit = 25;

function descriptionFeatures(description: string) {
  if (description.length > maxDescriptionLength) return null;
  const text = description.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (text.length < 6) return null;
  const tokens = new Set(text.split(' '));
  const numbers = [...tokens].filter(token => /\d/.test(token)).sort().join(' ');
  return { text, tokens, numbers };
}

type Features = NonNullable<ReturnType<typeof descriptionFeatures>>;
const keyFor = ({ date, amount, type }: Candidate) => `${date}|${amount}|${type}`;

function nearDescription(first: Features, second: Features) {
  if (first.text === second.text) return true;
  // Distinct printed numbers often identify different purchases at the same merchant.
  if (first.numbers !== second.numbers) return false;
  let shared = 0;
  for (const token of first.tokens) if (second.tokens.has(token)) shared++;
  return shared >= 2 && shared * 3 >= Math.max(first.tokens.size, second.tokens.size) * 2;
}

export function fuzzyStatementRows<T extends Candidate>(uploaded: (Candidate & { line: number })[], existing: T[],
  savedMatches?: Map<number, T>) {
  const stored = new Map<string, { row: T; features: Features }[]>();
  const local = new Map<string, { line: number; features: Features }[]>();
  const matches = new Set<number>();
  for (const row of existing) {
    const features = descriptionFeatures(row.description);
    if (!features) continue;
    const key = keyFor(row);
    const group = stored.get(key) ?? [];
    if (group.length < candidateLimit) group.push({ row, features });
    stored.set(key, group);
  }
  for (const row of uploaded) {
    const features = descriptionFeatures(row.description);
    if (!features) continue;
    const key = keyFor(row);
    const saved = stored.get(key)?.find(other => nearDescription(features, other.features));
    if (saved) {
      matches.add(row.line);
      savedMatches?.set(row.line, saved.row);
    }
    const group = local.get(key) ?? [];
    for (const other of group) {
      if (nearDescription(features, other.features)) {
        matches.add(row.line);
        matches.add(other.line);
      }
    }
    if (group.length < candidateLimit) group.push({ line: row.line, features });
    local.set(key, group);
  }
  return matches;
}
