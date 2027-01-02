import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { Link } from 'react-router-dom';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import ErrorMessage from '../components/ErrorMessage';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { useCareerFeedback } from './CareerFeedback';
import { useCareerImpact } from './CareerImpact';
import { careerMilestonesQuery } from './CareerMilestones';
import PromotionCompensation from './PromotionCompensation';
import './CareerPromotion.css';
import CloseButton from '../components/CloseButton';

const ratings = { not_started: 'Not started', developing: 'Developing', meeting: 'Meeting the level', exceeding: 'Exceeding the level' } as const;
type Rating = keyof typeof ratings;
const readiness: Record<Rating, [tone: 'ready' | 'gap' | 'none', label: string]> = {
  exceeding: ['ready', 'Ready'], meeting: ['ready', 'Ready'], developing: ['gap', 'Gap to close'], not_started: ['none', 'Needs evidence'],
};
type Plan = { current_level: string; target_level: string; target_date: string | null; evidence_since: string | null; notes: string;
  updated_at?: string };
type Competency = { id: string; name: string; rating: Rating; evidence: string; next_step: string };
type CompetencyDraft = Omit<Competency, 'id'>;
export type PromotionLayout = 'list' | 'grid';
type Evidence = { id: string; title: string; date: string; detail?: string | null; view: 'impact' | 'feedback' | 'milestones' };
type Editor = { kind: 'plan' } | { kind: 'competency'; competency?: Competency };
const promotionKey = ['promotion'] as const;
const accomplishmentTypes = new Set(['achievement', 'recognition']);
const dateOnly = (value: string) => value.slice(0, 10);
const showDate = (value: string) => format(parseISO(dateOnly(value)), 'PP');
const blankCompetency: CompetencyDraft = { name: '', rating: 'not_started', evidence: '', next_step: '' };
const actionsId = (id: string) => `promotion-competency-actions-${id}`;
const addCompetencyId = 'promotion-add-competency';
const editPlanId = 'promotion-edit-plan';
const competenciesHeadingId = 'promotion-competencies';
// Each non-empty line of the evidence notes counts as one piece of evidence.
const evidencePieces = (evidence: string) => evidence.split('\n').filter(line => line.replace(/^[\s•*-]+/, '').trim()).length;
const pieces = (count: number) => count ? `${count} ${count === 1 ? 'piece' : 'pieces'} of evidence` : 'No evidence yet';
const focusLater = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());

function PromotionDrawer({ title, busy, onClose, children }: { title: string; busy: boolean; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    panel?.querySelector<HTMLElement>('input, select, textarea')?.focus();
    return () => panel?.close();
  }, []);
  return <dialog ref={dialog} className="detail-panel promotion-drawer" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="detail-panel-heading">
      <h2 id={titleId}>{title}</h2>
      <CloseButton disabled={busy} onClick={onClose} />
    </header>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}

function PlanForm({ plan, onDone }: { plan: Plan; onDone: (saved: boolean) => void }) {
  const client = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState(plan);
  const save = useMutation({
    mutationFn: (value: Plan) => api.put<Plan>('/promotion/plan', { ...value,
      target_date: value.target_date || null, evidence_since: value.evidence_since || null }).then(response => response.data),
    onSuccess: saved => {
      client.setQueryData<{ plan: Plan; competencies: Competency[] }>(promotionKey, data => data && { ...data, plan: saved });
      onDone(true);
    },
  });
  const field = (key: keyof Plan) => ({ id: `${id}-${key}`, value: draft[key] ?? '',
    onChange: (event: { target: { value: string } }) => setDraft(value => ({ ...value, [key]: event.target.value })) });
  return <PromotionDrawer title="Promotion plan" busy={save.isPending} onClose={() => onDone(false)}>
    <form className="promotion-form" onSubmit={event => { event.preventDefault(); save.mutate(draft); }}>
      <fieldset className="promotion-plan-fields" disabled={save.isPending}>
        <div><label htmlFor={`${id}-current_level`}>Current level</label><input {...field('current_level')} maxLength={60} placeholder="e.g. 59" /></div>
        <div><label htmlFor={`${id}-target_level`}>Expected level</label><input {...field('target_level')} maxLength={60} placeholder="e.g. 60" /></div>
        <div><label htmlFor={`${id}-target_date`}>Expected promotion date</label><input type="date" {...field('target_date')} /></div>
        <div><label htmlFor={`${id}-evidence_since`}>Count evidence since</label><input type="date" {...field('evidence_since')} /></div>
      </fieldset>
      <label htmlFor={`${id}-notes`}>Notes</label>
      <textarea {...field('notes')} rows={3} maxLength={2000} disabled={save.isPending}
        placeholder="Manager conversations, review cycle, or what the next level expects" />
      {save.isError && <p role="alert">Could not save the plan. Your changes are still here.</p>}
      <div className="promotion-actions">
        <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save plan'}</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => onDone(false)}>Cancel</button>
      </div>
    </form>
  </PromotionDrawer>;
}

function CompetencyEditor({ competency, onDone }: { competency?: Competency; onDone: (saved?: Competency) => void }) {
  const client = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<CompetencyDraft>(competency ?? blankCompetency);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (value: CompetencyDraft) => (competency
      ? api.put<Competency>(`/promotion/competencies/${competency.id}`, value)
      : api.post<Competency>('/promotion/competencies', value)).then(response => response.data),
    onSuccess: async saved => { await client.invalidateQueries({ queryKey: promotionKey }); onDone(saved ?? competency); },
    onError: (failure: { response?: { status?: number } }) =>
      setError(failure.response?.status === 409 ? 'You already track a competency with that name.' : 'Could not save this competency. Try again.'),
  });
  const dirty = !competency || (Object.keys(blankCompetency) as (keyof CompetencyDraft)[]).some(key => competency[key] !== draft[key]);
  const set = (key: keyof CompetencyDraft) => (event: { target: { value: string } }) =>
    setDraft(value => ({ ...value, [key]: event.target.value }));
  return <PromotionDrawer title={competency ? 'Edit competency' : 'New competency'} busy={save.isPending} onClose={() => onDone()}>
    <form className="promotion-form" aria-label={competency ? `Edit ${competency.name}` : 'New competency'}
      onSubmit={event => { event.preventDefault(); setError(''); if (draft.name.trim()) save.mutate({ ...draft, name: draft.name.trim() }); }}>
      <fieldset disabled={save.isPending}>
        <label htmlFor={`${id}-name`}>Competency</label>
        <input id={`${id}-name`} value={draft.name} onChange={set('name')} maxLength={100} required placeholder="e.g. System design" />
        <label htmlFor={`${id}-rating`}>Where you are</label>
        <select id={`${id}-rating`} value={draft.rating} onChange={set('rating')}>
          {Object.entries(ratings).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label htmlFor={`${id}-evidence`}>Evidence</label>
        <textarea id={`${id}-evidence`} rows={5} value={draft.evidence} onChange={set('evidence')} maxLength={4000}
          aria-describedby={`${id}-evidence-hint`}
          placeholder="Projects, decisions, or outcomes that show this competency at the expected level" />
        <p id={`${id}-evidence-hint`} className="promotion-muted">One piece of evidence per line. {pieces(evidencePieces(draft.evidence))}.</p>
        <label htmlFor={`${id}-next`}>Next step</label>
        <input id={`${id}-next`} value={draft.next_step} onChange={set('next_step')} maxLength={500} placeholder="What would close the gap?" />
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="promotion-actions">
        <button type="submit" className="btn-primary" disabled={save.isPending || !dirty || !draft.name.trim()}>
          {save.isPending ? 'Saving…' : competency ? 'Save changes' : 'Add competency'}</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  </PromotionDrawer>;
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

function daysLeft(target: string, today: string) {
  const days = differenceInCalendarDays(parseISO(dateOnly(target)), parseISO(today));
  if (days === 0) return 'Today';
  return days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} left` : `${-days} ${days === -1 ? 'day' : 'days'} past the target`;
}

export default function CareerPromotion() {
  const client = useQueryClient();
  const today = useLocalCalendarDate();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Competency | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-promotion-layout:${userId}` : null;
  const [savedLayout, setSavedLayout] = useState<{ key: string | null; layout: PromotionLayout } | null>(null);
  const layout: PromotionLayout = savedLayout?.key === layoutKey ? savedLayout.layout
    : readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list';
  const promotion = useQuery({ queryKey: promotionKey,
    queryFn: ({ signal }) => api.get<{ plan: Plan; competencies: Competency[] }>('/promotion', { signal }).then(response => response.data) });
  const remove = useMutation({
    mutationFn: (competency: Competency) => api.delete(`/promotion/competencies/${competency.id}`),
    onMutate: () => setNotice(null),
    onSuccess: async (_response, competency) => {
      await client.invalidateQueries({ queryKey: promotionKey });
      setNotice({ error: false, message: `${competency.name} deleted.` });
      focusLater(competenciesHeadingId);
    },
    onError: (_error, competency) => {
      setNotice({ error: true, message: `Could not delete ${competency.name}. Try again.` });
      focusLater(actionsId(competency.id));
    },
  });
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
  const evidenceTotal = engineering && feedbackRows && accomplishments
    ? engineering.length + feedbackRows.length + accomplishments.length : null;
  const ready = competencies.filter(item => readiness[item.rating][0] === 'ready').length;
  const openEditor = (next: Editor) => { setNotice(null); setEditor(next); };
  const closeEditor = (focusId: string, message?: string) => {
    setEditor(null);
    if (message) setNotice({ error: false, message });
    focusLater(focusId);
  };
  const competencyActions = (item: Competency) => <CardActions name={item.name} triggerId={actionsId(item.id)}>{close => <>
    <button type="button" className="btn-secondary" disabled={remove.isPending}
      onClick={() => { close(); openEditor({ kind: 'competency', competency: item }); }}>Edit competency</button>
    <button type="button" className="btn-danger" disabled={remove.isPending}
      onClick={() => { close(); setNotice(null); setConfirmDelete(item); }}>Delete competency</button>
  </>}</CardActions>;

  return <div className="promotion-tracker" data-layout={layout}>
    <div className="promotion-layout" role="group" aria-label="Promotion layout">
      {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={mode === layout}
        onClick={() => { setSavedLayout({ key: layoutKey, layout: mode }); writeLocalWorkspace(layoutKey, mode); }}>
        {mode === 'list' ? 'List' : 'Grid'}
      </button>)}
    </div>
    {notice && (notice.error ? <ErrorMessage message={notice.message} onDismiss={() => setNotice(null)} />
      : <p role="status" className="promotion-notice">{notice.message}</p>)}
    <section className="dashboard-section promotion-plan" aria-labelledby="promotion-plan-heading">
      <header className="promotion-section-head">
        <h2 id="promotion-plan-heading">Promotion plan</h2>
        <button type="button" id={editPlanId} className="btn-secondary" onClick={() => openEditor({ kind: 'plan' })}>Edit plan</button>
      </header>
      <dl className="promotion-summary" aria-label="Promotion readiness">
        <div className="promotion-levels"><dt>Level</dt>
          <dd className="promotion-stat">{plan.current_level || plan.target_level ? <>
            <span>{plan.current_level || 'Not set'}</span><span className="promotion-arrow" aria-hidden="true">→</span><span className="visually-hidden"> to </span>
            <span>{plan.target_level || 'Not set'}</span></> : 'Set your current and expected level'}</dd></div>
        <div><dt>Expected promotion date</dt>
          <dd className="promotion-stat">{plan.target_date ? <time dateTime={dateOnly(plan.target_date)}>{showDate(plan.target_date)}</time> : 'Not set'}</dd>
          {plan.target_date && <dd className="promotion-muted">{daysLeft(plan.target_date, today)}</dd>}</div>
        <div><dt>Evidence{since ? ` since ${showDate(since)}` : ''}</dt>
          <dd className="promotion-stat">{evidenceTotal ?? '…'} {evidenceTotal === 1 ? 'piece' : 'pieces'}</dd>
          <dd className="promotion-muted">{engineering?.length ?? '…'} impact · {feedbackRows?.length ?? '…'} feedback · {accomplishments?.length ?? '…'} accomplishments</dd></div>
        <div className="promotion-readiness"><dt id="promotion-readiness-label">Readiness</dt>
          <dd className="promotion-stat">{ready} of {competencies.length} competencies at level</dd>
          {competencies.length > 0 && <dd><progress aria-labelledby="promotion-readiness-label" value={ready} max={competencies.length} /></dd>}</div>
      </dl>
      {plan.notes && <p className="promotion-muted promotion-plan-notes">{plan.notes}</p>}
    </section>
    <section className="dashboard-section" aria-labelledby={competenciesHeadingId}>
      <header className="promotion-section-head"><h2 id={competenciesHeadingId} tabIndex={-1}>Competencies</h2>
        <button type="button" id={addCompetencyId} className="btn-primary" onClick={() => openEditor({ kind: 'competency' })}>Add competency</button></header>
      <p className="promotion-muted">Rate yourself against the expected level and keep the evidence that supports it.</p>
      {competencies.length ? <ul className="promotion-competency-list" role="list" aria-label="Competencies">
        {competencies.map(item => {
          const [tone, status] = readiness[item.rating];
          const count = evidencePieces(item.evidence);
          return <li key={item.id} className="promotion-competency-item" data-rating={item.rating}>
            <div className="promotion-competency-name">
              <h3>{item.name}</h3>
              <p className="promotion-muted">{item.next_step ? `Next: ${item.next_step}` : 'No next step yet'}</p>
            </div>
            <p className="promotion-competency-rating"><span className="promotion-label">Where you are: </span>{ratings[item.rating]}</p>
            <p className="promotion-competency-evidence">{pieces(count)}</p>
            <p className="promotion-competency-status"><span className="promotion-chip" data-tone={tone}>{status}</span></p>
            {competencyActions(item)}
          </li>;
        })}
      </ul> : <p className="promotion-muted">No competencies yet. Add the ones your next level expects.</p>}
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
    {editor?.kind === 'plan' && <PlanForm plan={plan}
      onDone={saved => closeEditor(editPlanId, saved ? 'Plan saved.' : undefined)} />}
    {editor?.kind === 'competency' && <CompetencyEditor competency={editor.competency} onDone={saved => {
      const target = saved?.id ?? editor.competency?.id;
      closeEditor(target ? actionsId(target) : addCompetencyId, saved ? `${saved.name} saved.` : undefined);
    }} />}
    {confirmDelete && <ConfirmationDialog title={`Delete ${confirmDelete.name}?`}
      consequence="This removes the competency and its evidence from your promotion tracker." confirmLabel="Delete competency"
      onCancel={() => { const id = confirmDelete.id; setConfirmDelete(null); focusLater(actionsId(id)); }}
      onConfirm={() => { const item = confirmDelete; setConfirmDelete(null); remove.mutate(item); }} />}
  </div>;
}
