export type NameMatch = 'exact' | 'similar';

const normalize = (title: string) => title.trim().toLowerCase().replace(/\s+/g, ' ');
const cadence = /^(?:(?:daily|weekly|monthly|quarterly|yearly|morning|evening) )+|(?: (?:daily|weekly|monthly|quarterly|yearly|morning|evening))+$/g;

export function overlapName(title: string) {
  const exact = normalize(title);
  const words = exact.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const base = words.replace(cadence, '').trim();
  return { exact, words, base, typo: /^[a-z ]{6,80}$/.test(base) ? base : '' };
}

type Name = ReturnType<typeof overlapName>;

function oneEdit(a: string, b: string) {
  if (!a || !b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length > b.length) [a, b] = [b, a];
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  if (a.slice(i + 1) === b.slice(i + 1)) return true;
  return i + 1 < a.length && a[i] === b[i + 1] && a[i + 1] === b[i]
    && a.slice(i + 2) === b.slice(i + 2);
}

export function overlapMatch(a: Name, b: Name): NameMatch | undefined {
  if (a.exact === b.exact) return 'exact';
  if ((a.base.length >= 4 && a.base === b.base) || oneEdit(a.typo, b.typo)) return 'similar';
}

export function overlapKeys(name: Name) {
  const keys = [`exact:${name.exact}`];
  if (name.base.length >= 4) keys.push(`base:${name.base}`);
  if (name.typo) {
    keys.push(`typo:${name.typo}`);
    for (let i = 0; i < name.typo.length; i++) {
      keys.push(`typo:${name.typo.slice(0, i)}${name.typo.slice(i + 1)}`);
    }
  }
  return new Set(keys);
}
