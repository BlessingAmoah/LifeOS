import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';

const sourceLabels = { finance: 'Finance', health: 'Health', journal: 'Journal' } as const;
type SourceKind = keyof typeof sourceLabels;
type RecordSummary = { id: string; title: string; day: string };
type LinkedSource = ({ kind: SourceKind } & RecordSummary) | { kind: SourceKind; id: null; title: null; day: null };
type SourceChoice = { kind: SourceKind; id: string };

export default function PlannerCheckInLink({ habitId, day, readOnly = false }: {
  habitId: string; day: string; readOnly?: boolean;
}) {
  const userId = useAuthStore(auth => auth.user?.id);
  const client = useQueryClient();
  const [picker, setPicker] = useState(false);
  const [kind, setKind] = useState<SourceKind>('finance');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState('');
  const [notice, setNotice] = useState('');
  const path = `/planner-activities/check-ins/${habitId}/${day}/link`;
  const queryKey = ['planner-check-in-link', userId, habitId, day];
  const link = useQuery({ queryKey, retry: false,
    queryFn: async ({ signal }) => (await api.get<{ source: LinkedSource | null }>(path, { signal })).data,
  });
  const sources = useQuery({ queryKey: ['planner-check-in-sources', userId, kind, page], enabled: picker, retry: false,
    queryFn: async ({ signal }) => (await api.get<{ rows: RecordSummary[]; more: boolean }>('/planner-activities/check-in-sources',
      { signal, params: { kind, page } })).data,
  });
  const save = useMutation({
    mutationFn: (source: SourceChoice | null) => source ? api.put(path, source) : api.delete(path),
    onSuccess: async (_, source) => {
      setPicker(false);
      setSelection('');
      await client.invalidateQueries({ queryKey });
      setNotice(source ? 'Record linked.' : 'Record unlinked. The original was not deleted.');
    },
  });
  const current = link.data?.source;
  const choosePage = (next: number) => { setPage(next); setSelection(''); };
  return <section className="planner-check-in-link" aria-label="Linked record">
    <h4>Linked record</h4>
    {link.isPending && <p role="status">Loading linked record…</p>}
    {link.isError && <ErrorMessage message={financeErrorMessage(link.error)} onRetry={() => void link.refetch()} />}
    {link.isSuccess && (!current ? <p>No record linked.</p> : current.id ? <p>
      {sourceLabels[current.kind]} · {current.kind === 'finance'
        ? <Link to={`/dashboard/finance?view=transactions&transaction=${current.id}`}>{current.title}</Link>
        : current.title} · <time dateTime={current.day}>{current.day}</time>
    </p> : <p>{sourceLabels[current.kind]} · Original record unavailable</p>)}
    {notice && <p role="status">{notice}</p>}
    {save.isError && <ErrorMessage message={financeErrorMessage(save.error)} />}
    {!readOnly && link.isSuccess && !picker && <div className="planner-add-actions">
      <button type="button" className="btn-secondary" disabled={save.isPending}
        onClick={() => { save.reset(); setNotice(''); setPicker(true); }}>{current ? 'Change linked record' : 'Link a record'}</button>
      {current && <button type="button" className="btn-secondary" disabled={save.isPending}
        onClick={() => { setNotice(''); save.mutate(null); }}>Unlink record</button>}
    </div>}
    {picker && <form onSubmit={event => {
      event.preventDefault();
      if (!save.isPending && sources.data?.rows.some(source => source.id === selection)) save.mutate({ kind, id: selection });
    }}>
      <p>Linking does not change this check-in’s status or count it a second time.</p>
      <fieldset className="planner-add-fields" disabled={save.isPending}>
        <label className="form-group">Source module
          <select value={kind} onChange={event => { setKind(event.currentTarget.value as SourceKind); choosePage(1); }}>
            {(Object.keys(sourceLabels) as SourceKind[]).map(value => <option key={value} value={value}>{sourceLabels[value]}</option>)}
          </select>
        </label>
        {sources.isPending && <p role="status">Loading records…</p>}
        {sources.isError && <ErrorMessage message={financeErrorMessage(sources.error)} onRetry={() => void sources.refetch()} />}
        {sources.isSuccess && (sources.data.rows.length ? <label className="form-group">Source record
          <select value={selection} required onChange={event => setSelection(event.currentTarget.value)}>
            <option value="">Choose a record</option>
            {sources.data.rows.map(source => <option key={source.id} value={source.id}>{source.day} · {source.title}</option>)}
          </select>
        </label> : <p>No records on this page.</p>)}
      </fieldset>
      {(page > 1 || sources.data?.more) && <div className="planner-add-actions">
        <button type="button" className="btn-secondary" disabled={page === 1 || save.isPending} onClick={() => choosePage(page - 1)}>Newer records</button>
        <button type="button" className="btn-secondary" disabled={!sources.data?.more || page >= 10000 || save.isPending}
          onClick={() => choosePage(page + 1)}>Older records</button>
      </div>}
      <div className="planner-add-actions">
        <button type="submit" className="btn-primary" disabled={!selection || save.isPending}>Save link</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => {
          setPicker(false); setSelection(''); save.reset();
        }}>Cancel linking</button>
      </div>
    </form>}
  </section>;
}
