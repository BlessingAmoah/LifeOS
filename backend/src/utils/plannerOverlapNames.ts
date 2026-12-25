export type NameMatch = 'exact' | 'similar';

const normalize = (title: string) => title.trim().toLowerCase().replace(/\s+/g, ' ');
export function overlapName(title: string) {
  const exact = normalize(title);
  const words = exact.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return { exact, words, typo: /^[a-z ]{6,80}$/.test(words) ? words : '' };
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
  if ((a.words.length >= 4 && a.words === b.words)
    || (a.typo.split(' ').length === b.typo.split(' ').length && oneEdit(a.typo, b.typo))) return 'similar';
}

export function overlapKeys(name: Name) {
  const keys = [`exact:${name.exact}`];
  if (name.words.length >= 4) keys.push(`words:${name.words}`);
  if (name.typo) {
    keys.push(`typo:${name.typo}`);
    for (let i = 0; i < name.typo.length; i++) {
      keys.push(`typo:${name.typo.slice(0, i)}${name.typo.slice(i + 1)}`);
    }
  }
  return new Set(keys);
}
