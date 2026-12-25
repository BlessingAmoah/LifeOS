import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { journalApi, type JournalSummary } from '../api/journal';
import ErrorMessage from '../components/ErrorMessage';
import { useAuthStore } from '../context/AuthContext';
import { reviewWriteupDraft, reviewWriteupId } from '../utils/reviewWriteup';
import type { ReviewPeriod } from '../utils/plannerReview';
import JournalEditor from './JournalEditor';
import './Journal.css';

export interface ReviewWriteupPeriod {
  period: ReviewPeriod;
  start: string;
  end: string;
}

export default function PlannerReviewWriteup({ period, start, end, onClose }: ReviewWriteupPeriod & { onClose: () => void }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const client = useQueryClient();
  const id = reviewWriteupId(period, start);
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState(false);
  const folders = useQuery({
    queryKey: ['journal', userId, 'folders'],
    queryFn: ({ signal }) => journalApi.folders(signal),
  });
  const entry = useQuery({
    queryKey: ['planner-review-writeup', userId, id],
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try { return await journalApi.entry(id, signal); }
      catch (error) {
        if (isAxiosError(error) && error.response?.status === 404) return reviewWriteupDraft(period, start, end);
        throw error;
      }
    },
  });
  const onSaved = useCallback((summary: JournalSummary) => {
    setSaved(true);
    if (summary.revision === 1) void client.invalidateQueries({ queryKey: ['journal', userId, 'folders'] });
    void client.invalidateQueries({ queryKey: ['journal', userId, 'entries'] });
    void client.invalidateQueries({ queryKey: ['journal', userId, 'entry', summary.id] });
    void client.invalidateQueries({ queryKey: ['journal', userId, 'review-history', period] });
  }, [client, userId, period]);
  const reload = async () => {
    await entry.refetch({ throwOnError: true });
    setVersion(value => value + 1);
  };
  if (!entry.data || !folders.data) {
    return entry.isError || folders.isError ? <ErrorMessage message="Could not open the review write-up."
      onRetry={() => { if (entry.isError) void entry.refetch(); if (folders.isError) void folders.refetch(); }} />
      : <p role="status">Loading review write-up...</p>;
  }
  return <div className="journal journal-panel">
    {(saved || entry.data.revision > 0) && <Link to={`/dashboard/journal?entry=${id}`}>Open this write-up in Journal</Link>}
    {entry.data.trashed_at && <p>This write-up is in Journal Trash. Restore it in Journal before editing.</p>}
    <JournalEditor key={version} initial={entry.data} folders={folders.data} backLabel="Close review write-up" closeNavigates
      onClose={onClose} onSaved={onSaved} onReload={reload} />
  </div>;
}
