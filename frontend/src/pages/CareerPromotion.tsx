import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { Link } from 'react-router-dom';
import ConfirmButton from '../components/ConfirmButton';
import ErrorMessage from '../components/ErrorMessage';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { useCareerFeedback } from './CareerFeedback';
import { useCareerImpact } from './CareerImpact';
import { careerMilestonesQuery } from './CareerMilestones';
import PromotionCompensation from './PromotionCompensation';
import './CareerPromotion.css';

const ratings = { not_started: 'Not started', developing: 'Developing', meeting: 'Meeting the level', exceeding: 'Exceeding the level' } as const;
type Rating = keyof typeof ratings;
type Plan = { current_level: string; target_level: string; target_date: string | null; evidence_since: string | null; notes: string;
  updated_at?: string };
type Competency = { id: string; name: string; rating: Rating; evidence: string; next_step: string };
type CompetencyDraft = Omit<Competency, 'id'>;
export type PromotionLayout = 'list' | 'grid';
type Evidence = { id: string; title: string; date: string; detail?: string | null; view: 'impact' | 'feedback' | 'milestones' };
const promotionKey = ['promotion'] as const;
const accomplishmentTypes = new Set(['achievement', 'recognition']);
const dateOnly = (value: string) => value.slice(0, 10);
const showDate = (value: string) => format(parseISO(dateOnly(value)), 'PP');
const planVersion = (plan: Plan) => plan.updated_at
  ?? JSON.stringify([plan.current_level, plan.target_level, plan.target_date, plan.evidence_since, plan.notes]);
const blankCompetency: CompetencyDraft = { name: '', rating: 'not_started', evidence: '', next_step: '' };

function PlanForm({ plan }: { plan: Plan }) {
  const client = useQueryClient();
  const id = useId();
  const version = planVersion(plan);
  const [draft, setDraft] = useState(plan);
  const [draftVersion, setDraftVersion] = useState(version);
  // Reset unsaved edits only when a different saved plan arrives, not when a refetch returns the same plan.
  if (draftVersion !== version) {
    setDraftVersion(version);
    setDraft(plan);
  }
  const save = useMutation({
    mutationFn: (value: Plan) => api.put<Plan>('/promotion/plan', { ...value,
      target_date: value.target_date || null, evidence_since: value.evidence_since || null }).then(response => response.data),
    onSuccess: saved => client.setQueryData<{ plan: Plan; competencies: Competency[] }>(promotionKey, data => data && { ...data, plan: saved }),
  });
  const field = (key: keyof Plan) => ({ id: `${id}-${key}`, value: draft[key] ?? '',
    onChange: (event: { target: { value: string } }) => setDraft(value => ({ ...value, [key]: event.target.value })) });
  return <form className="dashboard-section promotion-plan" onSubmit={event => { event.preventDefault(); save.mutate(draft); }}>
    <h2>Promotion plan</h2>
    <div className="promotion-plan-fields">
      <div><label htmlFor={`${id}-current_level`}>Current level</label><input {...field('current_level')} maxLength={60} placeholder="e.g. 59" /></div>
      <div><label htmlFor={`${id}-target_level`}>Expected level</label><input {...field('target_level')} maxLength={60} placeholder="e.g. 60" /></div>
      <div><label htmlFor={`${id}-target_date`}>Expected promotion date</label><input type="date" {...field('target_date')} /></div>
      <div><label htmlFor={`${id}-evidence_since`}>Count evidence since</label><input type="date" {...field('evidence_since')} /></div>
    </div>
    <label htmlFor={`${id}-notes`}>Notes</label>
    <textarea {...field('notes')} rows={2} maxLength={2000} placeholder="Manager conversations, review cycle, or what the next level expects" />
    <div className="promotion-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save plan'}</button>
      {save.isSuccess && <p role="status">Plan saved.</p>}
      {save.isError && <p role="alert">Could not save the plan. Try again.</p>}
    </div>
  </form>;
}

function CompetencyEditor({ competency, onDone }: { competency?: Competency; onDone?: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<CompetencyDraft>(competency ?? blankCompetency);
  const [error, setError] = useState('');
  const refresh = () => client.invalidateQueries({ queryKey: promotionKey });
  const save = useMutation({
    mutationFn: (value: CompetencyDraft) => competency
      ? api.put(`/promotion/competencies/${competency.id}`, value) : api.post('/promotion/competencies', value),
    onSuccess: async () => { setError(''); await refresh(); if (!competency) setDraft(blankCompetency); onDone?.(); },
    onError: (failure: { response?: { status?: number } }) =>
      setError(failure.response?.status === 409 ? 'You already track a competency with that name.' : 'Could not save this competency. Try again.'),
  });
  const remove = useMutation({ mutationFn: () => api.delete(`/promotion/competencies/${competency?.id}`), onSuccess: refresh });
  const dirty = !competency || (Object.keys(blankCompetency) as (keyof CompetencyDraft)[]).some(key => competency[key] !== draft[key]);
  const set = (key: keyof CompetencyDraft) => (event: { target: { value: string } }) =>
    setDraft(value => ({ ...value, [key]: event.target.value }));
  return <form className="promotion-competency" data-rating={draft.rating} aria-label={competency ? competency.name : 'New competency'}
    onSubmit={event => { event.preventDefault(); if (draft.name.trim()) save.mutate(draft); }}>
    <div className="promotion-competency-head">
      <div><label htmlFor={`${id}-name`}>Competency</label>
        <input id={`${id}-name`} value={draft.name} onChange={set('name')} maxLength={100} required placeholder="e.g. System design" /></div>
      <div><label htmlFor={`${id}-rating`}>Where you are</label>
        <select id={`${id}-rating`} value={draft.rating} onChange={set('rating')}>
          {Object.entries(ratings).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></div>
    </div>
    <label htmlFor={`${id}-evidence`}>Evidence</label>
    <textarea id={`${id}-evidence`} rows={3} value={draft.evidence} onChange={set('evidence')} maxLength={4000}
      placeholder="Projects, decisions, or outcomes that show this competency at the expected level" />
    <label htmlFor={`${id}-next`}>Next step</label>
    <input id={`${id}-next`} value={draft.next_step} onChange={set('next_step')} maxLength={500} placeholder="What would close the gap?" />
    <div className="promotion-actions">
      <button type="submit" className={competency ? 'btn-secondary' : 'btn-primary'} disabled={save.isPending || !dirty || !draft.name.trim()}>
        {save.isPending ? 'Saving…' : competency ? 'Save changes' : 'Add competency'}</button>
      {competency && <ConfirmButton className="btn-secondary" confirmationTitle={`Delete ${competency.name}?`}
        consequence="This removes the competency and its evidence from your promotion tracker." confirmLabel="Delete competency"
        onConfirm={() => remove.mutate()} disabled={remove.isPending}>Delete</ConfirmButton>}
      {!competency && onDone && <button type="button" className="btn-secondary" onClick={onDone}>Cancel</button>}
      {error && <p role="alert">{error}</p>}
      {remove.isError && <p role="alert">Could not delete this competency.</p>}
    </div>
  </form>;
}

function EvidenceList({ title, rows, empty, view, addLabel }: {
  title: string; rows: Evidence[] | undefined; empty: string; view: Evidence['view']; addLabel: string;
}) {
  const id = useId();
  return <section className="dashboard-section promotion-evidence" aria-labelledby={id}>
    <header><h3 id={id}>{title} ({rows?.length ?? '…'})</h3><Link className="btn-secondary" to={`?view=${view}`}>{addLabel}</Link></header>
    {!rows ? <p role="status">Loading…</p> : rows.length ? <ul>
      {rows.slice(0, 5).map(row => <li key={`${row.view}:${row.id}`}>
        <Link to={`?view=${row.view}&record=${encodeURIComponent(row.id)}`}>{row.title}</Link>
        <span className="promotion-muted"> · {showDate(row.date)}</span>
        {row.detail && <p className="promotion-muted">{row.detail}</p>}
      </li>)}
      {rows.length > 5 && <li className="promotion-muted">and {rows.length - 5} more</li>}
    </ul> : <p className="promotion-muted">{empty}</p>}
  </section>;
}

export default function CareerPromotion() {
  const [adding, setAdding] = useState(false);
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-promotion-layout:${userId}` : null;
  const [savedLayout, setSavedLayout] = useState<{ key: string | null; layout: PromotionLayout } | null>(null);
  const layout: PromotionLayout = savedLayout?.key === layoutKey ? savedLayout.layout
    : readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list';
  const promotion = useQuery({ queryKey: promotionKey,
    queryFn: ({ signal }) => api.get<{ plan: Plan; competencies: Competency[] }>('/promotion', { signal }).then(response => response.data) });
  const impact = useCareerImpact(null, true);
  const feedback = useCareerFeedback(null, true);
  const milestones = useQuery(careerMilestonesQuery(null));
  if (promotion.isPending) return <p role="status">Loading promotion tracker…</p>;
  if (promotion.isError) return <ErrorMessage message="Could not load your promotion tracker." onRetry={() => void promotion.refetch()} />;
  const { plan, competencies } = promotion.data;
  const since = plan.evidence_since ?? '';
  const recent = (date: string) => !since || dateOnly(date) >= since;
  const byDate = (a: Evidence, b: Evidence) => b.date.localeCompare(a.date);
  const impactRows = impact.data?.filter(note => recent(note.date_achieved));
  const engineering = impactRows?.filter(note => !accomplishmentTypes.has(note.impact_type ?? ''))
    .map<Evidence>(note => ({ id: note.id, title: note.title, date: note.date_achieved, detail: note.metrics, view: 'impact' })).sort(byDate);
  const accomplishments = impactRows && milestones.data && [
    ...impactRows.filter(note => accomplishmentTypes.has(note.impact_type ?? ''))
      .map<Evidence>(note => ({ id: note.id, title: note.title, date: note.date_achieved, detail: note.metrics, view: 'impact' })),
    ...milestones.data.filter(row => recent(row.achieved_date))
      .map<Evidence>(row => ({ id: row.id, title: row.title, date: row.achieved_date, view: 'milestones' })),
  ].sort(byDate);
  const feedbackRows = feedback.data?.filter(note => recent(note.received_date))
    .map<Evidence>(note => ({ id: note.id, title: note.source || 'Feedback', date: note.received_date,
      detail: note.content.length > 140 ? `${note.content.slice(0, 140)}…` : note.content, view: 'feedback' })).sort(byDate);
  const ready = competencies.filter(item => item.rating === 'meeting' || item.rating === 'exceeding').length;
  const levels = plan.current_level || plan.target_level
    ? `${plan.current_level || 'Current level not set'} → ${plan.target_level || 'Expected level not set'}` : 'Set your current and expected level';
  return <div className="promotion-tracker" data-layout={layout}>
    <div className="promotion-layout" role="group" aria-label="Promotion layout">
      {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={mode === layout}
        onClick={() => { setSavedLayout({ key: layoutKey, layout: mode }); writeLocalWorkspace(layoutKey, mode); }}>
        {mode === 'list' ? 'List' : 'Grid'}
      </button>)}
    </div>
    <section className="dashboard-section promotion-summary" aria-label="Promotion readiness">
      <div><p className="promotion-muted">Level</p><p className="promotion-stat">{levels}</p></div>
      <div><p className="promotion-muted">Competencies at the expected level</p>
        <p className="promotion-stat">{ready} of {competencies.length}</p>
        {competencies.length > 0 && <progress aria-label="Competencies at the expected level" value={ready} max={competencies.length} />}</div>
      <div><p className="promotion-muted">Evidence{since ? ` since ${showDate(since)}` : ''}</p>
        <p className="promotion-stat">{engineering?.length ?? '…'} impact · {feedbackRows?.length ?? '…'} feedback · {accomplishments?.length ?? '…'} accomplishments</p></div>
      {plan.target_date && <div><p className="promotion-muted">Expected promotion date</p><p className="promotion-stat">{showDate(plan.target_date)}</p></div>}
    </section>
    <PlanForm plan={plan} />
    <section className="dashboard-section" aria-labelledby="promotion-competencies">
      <header className="promotion-section-head"><h2 id="promotion-competencies">Competencies</h2>
        {!adding && <button type="button" className="btn-primary" onClick={() => setAdding(true)}>Add competency</button>}</header>
      <p className="promotion-muted">Rate yourself against the expected level and keep the evidence that supports it.</p>
      {adding && <CompetencyEditor onDone={() => setAdding(false)} />}
      {competencies.length ? <div className="promotion-competency-list">
        {competencies.map(item => <CompetencyEditor key={`${item.id}:${item.name}:${item.rating}:${item.evidence}:${item.next_step}`} competency={item} />)}
      </div> : !adding && <p className="promotion-muted">No competencies yet. Add the ones your next level expects.</p>}
    </section>
    <PromotionCompensation level={plan.current_level} layout={layout} />
    <div className="promotion-evidence-grid">
      <EvidenceList title="Engineering impact" rows={engineering} view="impact" addLabel="Open impact notes"
        empty="No impact notes in this window yet." />
      <EvidenceList title="Feedback" rows={feedbackRows} view="feedback" addLabel="Open feedback"
        empty="No feedback in this window yet." />
      <EvidenceList title="Accomplishments" rows={accomplishments} view="milestones" addLabel="Open milestones"
        empty="No achievements, recognition, or milestones in this window yet." />
    </div>
    {[impact, feedback, milestones].some(query => query.isError) &&
      <ErrorMessage message="Some evidence could not be loaded." onRetry={() => { void impact.refetch(); void feedback.refetch(); void milestones.refetch(); }} />}
  </div>;
}
