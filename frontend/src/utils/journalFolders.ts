import type { JournalFolder } from '../api/journal';

export function journalFolderTrail(id: string | null, byId: ReadonlyMap<string, JournalFolder>) {
  const trail: JournalFolder[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    const folder = byId.get(id);
    if (!folder) break;
    trail.push(folder);
    seen.add(id);
    id = folder.parent_id;
  }
  return trail.reverse();
}
