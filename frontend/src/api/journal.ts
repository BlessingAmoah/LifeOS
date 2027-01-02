import { isAxiosError } from 'axios';
import type { JSONContent } from '@tiptap/react';
import api from '../services/api';
import { saveWriting } from './writingUpload';

export const journalKinds = { diary: 'Diary', note: 'File', reflection: 'Reflection', meditation: 'Meditation' } as const;
export type JournalKind = keyof typeof journalKinds;
export type JournalFolder = { id: string; name: string; parent_id: string | null };
export type JournalDraft = {
  folder_id: string | null;
  kind: JournalKind;
  title: string;
  subtitle: string;
  content: JSONContent;
};
export type JournalSummary = Omit<JournalDraft, 'content'> & {
  id: string;
  revision: number;
  created_at: string;
  updated_at: string;
  trashed_at: string | null;
};
export type JournalEntry = JournalSummary & Pick<JournalDraft, 'content'>;
export const journalTitle = (entry: Pick<JournalDraft, 'title'>) => entry.title.trim() || 'Untitled';

export function journalError(error: unknown, fallback: string) {
  if (isAxiosError<{ error?: string }>(error) && error.response?.status === 409
    && typeof error.response.data?.error === 'string') return error.response.data.error;
  return fallback;
}

export const journalApi = {
  folders: async (signal: AbortSignal) => (await api.get<JournalFolder[]>('/journal/folders', { signal })).data,
  entries: async (params: { view: string; kind?: JournalKind; q: string; page: number }, signal: AbortSignal) =>
    (await api.post<{ entries: JournalSummary[]; hasMore: boolean }>('/journal/entries/search', params, { signal })).data,
  entry: async (id: string, signal?: AbortSignal) => (await api.get<JournalEntry>(`/journal/entries/${id}`, { signal })).data,
  optionalEntry: async (id: string, signal?: AbortSignal) =>
    (await api.get<JournalEntry | null>(`/journal/entries/${id}`, { signal, params: { optional: 1 } })).data,
  reviewHistory: async (period: string, page: number, signal: AbortSignal) =>
    (await api.get<{ rows: Pick<JournalSummary, 'id' | 'title' | 'updated_at'>[]; more: boolean }>(
      '/journal/review-history', { params: { period, page }, signal })).data,
  save: async (id: string, revision: number, { content, ...metadata }: JournalDraft) =>
    saveWriting(content, async body =>
      (await api.put<JournalSummary>(`/journal/entries/${id}`, { ...metadata, ...body, revision })).data),
  move: (entry: JournalSummary, folder: string | null) =>
    api.patch(`/journal/entries/${entry.id}/folder`, { revision: entry.revision, folder_id: folder }),
  saveFolder: async (name: string, id?: string, parentId: string | null = null) => id
    ? (await api.put<JournalFolder>(`/journal/folders/${id}`, { name })).data
    : (await api.post<JournalFolder>(parentId ? `/journal/folders/${parentId}/subfolders` : '/journal/folders', { name })).data,
  deleteFolder: (id: string) => api.delete(`/journal/folders/${id}`),
  trash: (entry: JournalSummary, trashed: boolean) =>
    api.patch<JournalSummary>(`/journal/entries/${entry.id}/trash`, { revision: entry.revision, trashed }),
  deleteEntry: (entry: JournalSummary) => api.delete(`/journal/entries/${entry.id}`, { params: { revision: entry.revision } }),
};
