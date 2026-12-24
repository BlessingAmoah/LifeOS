import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useQueries, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import { useCurrentQuarter } from '../hooks/useQuarterly';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
import QuarterlyCommitmentAction, { CommitmentResult, commitmentPath, type CommitmentAction } from '../components/QuarterlyCommitmentAction';
import { formatQuarter, type Quarter } from '../utils/quarterly';
import './QuarterlyAudit.css';

const pillars = [
  { value: 'identity', label: 'Identity' },
  { value: 'employment', label: 'Employment' },
  { value: 'finance', label: 'Finance' },
  { value: 'immigration', label: 'Immigration' },
  { value: 'health', label: 'Health' },
  { value: 'christian_life', label: 'Christian Life' },
  { value: 'personal_growth', label: 'Personal Growth' },
] as const;

const reflectionFields = [
  ['vision', 'vision', 'Vision', 'What did you hope for this quarter?'],
  ['reality', 'reality', 'Reality', 'What actually happened?'],
  ['gapDelta', 'gap_delta', 'Gap', 'Where did reality differ from your vision?'],
  ['rootCause', 'root_cause', 'Root cause', 'What contributed to that difference?'],
] as const;
const actionFields = [
  ['stopItems', 'stop_items', 'Stop', 'What will you stop doing?'],
  ['startItems', 'start_items', 'Start', 'What will you start doing?'],
  ['continueItems', 'continue_items', 'Continue', 'What is working well enough to keep?'],
  ['nextCommitments', 'next_commitments', 'Next-quarter commitments', 'Choose one to three concrete actions.'],
] as const;

type Pillar = typeof pillars[number]['value'];
type TextField = typeof reflectionFields[number][0];
type ActionField = typeof actionFields[number][0];
type FormFields = Record<TextField | ActionField, string>;
type Audit = Record<typeof reflectionFields[number][1], string | null>
  & Record<typeof actionFields[number][1], string[] | null>
  & { completed_at: string | null };
type SaveIntent = 'save' | 'continue' | 'complete';
type AuditReturn = {
  userId: string; key: string; period: string; pillar: Pillar; destination: string; link: string;
  drafts: Partial<Record<Pillar, FormFields>>;
  sections: Partial<Record<Pillar, 'Reflect' | 'Plan'>>;
};
let auditReturn: AuditReturn | undefined;
useAuthStore.subscribe((state, previous) => {
  if (!state.isAuthenticated || state.user?.id !== previous.user?.id) auditReturn = undefined;
});

function formFromAudit(audit?: Audit | null): FormFields {
  return {
    vision: audit?.vision ?? '', reality: audit?.reality ?? '',
    gapDelta: audit?.gap_delta ?? '', rootCause: audit?.root_cause ?? '',
    stopItems: audit?.stop_items?.join('\n') ?? '', startItems: audit?.start_items?.join('\n') ?? '',
    continueItems: audit?.continue_items?.join('\n') ?? '',
    nextCommitments: audit?.next_commitments?.join('\n') ?? '',
  };
}

const actionLines = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean);
const pillarPages: Record<Pillar, string> = {
  identity: '/dashboard/identity', employment: '/dashboard/employment', finance: '/dashboard/finance',
  immigration: '/dashboard/immigration', health: '/dashboard/health',
  christian_life: '/dashboard/christian-life', personal_growth: '/dashboard/personal',
};

function QuarterlyAudit() {
  const { data: period, isLoading, error, refetch } = useCurrentQuarter();
  const year = useHistoryYear()?.year ?? null;
  const [periodParams, setPeriodParams] = useSearchParams();
  const selectedQuarter = (['Q1', 'Q2', 'Q3', 'Q4'] as const).find(value => value === periodParams.get('auditQuarter'));

  if (isLoading) return <LoadingSpinner message="Loading the current quarter..." size="large" />;
  if (error || !period) {
    return <div className="quarterly-audit-page">
      <header className="audit-header">
        <Link to="/dashboard">Back to Dashboard</Link>
        <h1>Quarterly Audit</h1>
        <p>Current quarter</p>
      </header>
      <ErrorMessage message="Could not load the current quarter." onRetry={() => void refetch()} />
    </div>;
  }
  const quarter = selectedQuarter ?? (year === period.year ? period.quarter : 'Q4');
  const showLive = year === null || (year === period.year && quarter === period.quarter);
  const periodControls = <div className="audit-period-controls" role="group" aria-label="Audit period">
    <HistoryYearPicker label="Audit year" allYears="Current quarter" />
    {year !== null && <label>Audit quarter{' '}
      <select value={quarter} onChange={event => {
        const next = event.target.value;
        const params = new URLSearchParams(periodParams);
        params.set('auditQuarter', next);
        setPeriodParams(params);
      }}>
        <option>Q1</option><option>Q2</option><option>Q3</option><option>Q4</option>
      </select>
    </label>}
  </div>;
  return <>
    <div hidden={!showLive}>
      <AuditWorkspace key={`${period.quarter}-${period.year}`} quarter={period.quarter} year={period.year}
        readOnly={period.isLocked}
        periodControls={showLive ? periodControls : undefined} />
    </div>
    {!showLive && year !== null && <AuditWorkspace key={`${quarter}-${year}`} quarter={quarter} year={year} readOnly
      periodControls={periodControls} />}
  </>;
}

function AuditWorkspace({ quarter, year, readOnly = false, periodControls }: {
  quarter: Quarter; year: number; readOnly?: boolean; periodControls?: ReactNode;
}) {
  const headingId = useId();
  const editorRef = useRef<HTMLElement>(null);
  const saveBarRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const { key: locationKey } = useLocation();
  const navigationType = useNavigationType();
  const period = `${quarter}/${year}`;
  const matchingReturn = navigationType === 'POP' && auditReturn?.userId === userId &&
    auditReturn?.key === locationKey && auditReturn.period === period ? auditReturn : undefined;
  const [restoring, setRestoring] = useState(matchingReturn);
  useEffect(() => {
    if (matchingReturn && auditReturn === matchingReturn) auditReturn = undefined;
  }, [matchingReturn]);
  const [searchParams, setSearchParams] = useSearchParams();
  const [drafts, setDrafts] = useState<Partial<Record<Pillar, FormFields>>>(() => matchingReturn?.drafts ?? {});
  const [sections, setSections] = useState<Partial<Record<Pillar, 'Reflect' | 'Plan'>>>(() => matchingReturn?.sections ?? {});
  const [notice, setNotice] = useState('');
  const [prompt, setPrompt] = useState('');
  const [editingAction, setEditingAction] = useState<{ pillar: Pillar; text: string }>();
  const actionTriggers = useRef(new Map<string, HTMLButtonElement>());
  const path = (pillar: Pillar) => `/stewardship/quarterly-audit/${pillar}/${quarter}/${year}`;
  const key = (pillar: Pillar) => ['quarterly-audit', pillar, quarter, year] as const;
  const audits = useQueries({
    queries: pillars.map(({ value }) => ({
      queryKey: key(value),
      queryFn: () => api.get<Audit | null>(path(value)).then(response => response.data),
    })),
  });
  const loading = audits.some(query => query.isPending);
  const unknownCount = audits.filter(query => query.isError).length;
  const inProgress = audits.findIndex(query => !query.isError && query.data && !query.data.completed_at);
  const unstarted = audits.findIndex(query => !query.isError && query.data === null);
  const requested = pillars.findIndex(pillar => pillar.value === searchParams.get('pillar'));
  const [initialPillar] = useState(matchingReturn?.pillar);
  const index = requested >= 0 ? requested : initialPillar ? pillars.findIndex(item => item.value === initialPillar)
    : Math.max(0, inProgress >= 0 ? inProgress : unstarted);
  const pillar = pillars[index];
  const showSaveBar = !loading && !readOnly && !audits[index].isError;
  const previous = quarter === 'Q1' ? `Q4/${year - 1}` : `Q${Number(quarter.slice(1)) - 1}/${year}`;
  const currentActions = useQuery({
    queryKey: ['commitment-actions', period],
    queryFn: ({ signal }) => api.get<CommitmentAction[]>(`${commitmentPath}/${period}`, { signal }).then(response => response.data),
  });
  const previousActions = useQuery({
    queryKey: ['commitment-actions', previous],
    queryFn: ({ signal }) => api.get<CommitmentAction[]>(`${commitmentPath}/${previous}`, { signal }).then(response => response.data),
  });
  useLayoutEffect(() => {
    if (!restoring || loading || currentActions.isPending || previousActions.isPending) return;
    const frame = requestAnimationFrame(() => {
      const link = document.getElementById(restoring.link);
      const details = link?.closest('details');
      if (details) details.open = true;
      link?.focus();
      setRestoring(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [restoring, loading, currentActions.isPending, previousActions.isPending]);
  useLayoutEffect(() => {
    const editor = editorRef.current;
    const bar = saveBarRef.current;
    if (!showSaveBar || !editor || !bar) return;
    const updateHeight = () => editor.style.setProperty('--audit-save-height', `${bar.getBoundingClientRect().height}px`);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(bar, { box: 'border-box' });
    return () => {
      observer.disconnect();
      editor.style.removeProperty('--audit-save-height');
    };
  }, [showSaveBar]);
  const audit = audits[index].data;
  const completed = audits.filter(query => query.data?.completed_at).length;
  const dirty = drafts[pillar.value] !== undefined;
  const fields = drafts[pillar.value] ?? formFromAudit(audit);
  const section = sections[pillar.value] ?? (actionFields.some(([, key]) => audit?.[key]?.length) ? 'Plan' : 'Reflect');
  const hasDrafts = pillars.some(({ value }) => drafts[value] !== undefined);
  useDraftNavigationWarning(hasDrafts ? 'Discard unsaved quarterly review changes?' : null, () => setDrafts({}), 'pillar',
    next => !!auditReturn && next.state?.auditReturnKey === locationKey &&
      `${next.pathname}${next.search}${next.hash}` === auditReturn.destination);
  const openLinked = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!userId || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const { pathname, search, hash, id } = event.currentTarget;
    auditReturn = { userId, key: locationKey, period, pillar: pillar.value, drafts,
      sections: { ...sections, [pillar.value]: section }, link: id, destination: pathname + search + hash };
  };

  const selectPillar = (value: Pillar, replace = false) => {
    setPrompt('');
    if (value !== pillar.value) setEditingAction(undefined);
    const params = new URLSearchParams(searchParams);
    params.set('pillar', value);
    setSearchParams(params, { replace });
  };
  const save = useMutation({
    mutationFn: async ({ value, form, intent }: { value: Pillar; form: FormFields; intent: SaveIntent }) => {
      const { stopItems, startItems, continueItems, nextCommitments, ...reflection } = form;
      const { data: saved } = await api.post<Audit>(path(value), {
        ...reflection, stopItems: actionLines(stopItems), startItems: actionLines(startItems),
        continueItems: actionLines(continueItems), nextCommitments: actionLines(nextCommitments),
      }).catch((cause: unknown) => {
        throw Object.assign(new Error('Could not save your progress. Try again.'), { cause });
      });
      queryClient.setQueryData(key(value), saved);
      setDrafts(previous => ({ ...previous, [value]: undefined }));
      if (intent === 'complete') {
        await api.post(`${path(value)}/complete`).catch((cause: unknown) => {
          throw Object.assign(new Error('Your reflections are saved, but this pillar could not be marked complete. Try again.'), { cause });
        });
        queryClient.setQueryData(key(value), { ...saved, completed_at: new Date().toISOString() });
        void queryClient.invalidateQueries({ queryKey: key(value) });
      }
    },
    onSuccess: (_, { value, intent }) => {
      setNotice(intent === 'complete' ? 'Pillar marked complete.' : 'Progress saved.');
      if (intent === 'save') return;
      const current = pillars.findIndex(item => item.value === value);
      const next = [...pillars.slice(current + 1), ...pillars.slice(0, current)].find(item => {
        const entry = queryClient.getQueryData<Audit | null>(key(item.value));
        return entry !== undefined && !entry?.completed_at;
      });
      if (next) selectPillar(next.value);
    },
  });

  const submit = (intent: SaveIntent) => {
    if (requested < 0) selectPillar(pillar.value, true);
    setNotice('');
    save.mutate({ value: pillar.value, form: fields, intent });
  };
  const update = (field: keyof FormFields, value: string) => {
    setNotice('');
    const updated = { ...fields, [field]: value };
    const original = formFromAudit(audit);
    const changed = (Object.keys(original) as (keyof FormFields)[]).some(key => updated[key] !== original[key]);
    setDrafts(previous => ({ ...previous, [pillar.value]: changed ? updated : undefined }));
  };
  const status = (item: Pillar, position: number) => {
    const query = audits[position];
    if (drafts[item]) return 'Unsaved changes';
    if (query.isError) return 'Unavailable';
    if (query.data?.completed_at) return 'Complete';
    return query.data ? 'In progress' : 'Not started';
  };
  const commitments = pillars.flatMap((item, position) =>
    [...new Set(audits[position].data?.next_commitments ?? [])].map(action => ({ item, action })));
  const links = (currentActions.data ?? []).filter(action => action.pillar === pillar.value);
  const savedLines = [...new Set([...(audit?.next_commitments ?? []), ...links.map(action => action.commitment)])];

  if (loading) return <LoadingSpinner message="Loading quarterly audit..." size="large" />;

  return (
    <div className="quarterly-audit-page">
      <header className="audit-header">
        <Link to={requested >= 0 ? pillarPages[pillar.value] : '/dashboard'}>
          Back to {requested >= 0 ? pillar.label : 'Dashboard'}
        </Link>
        <h1>Quarterly Audit</h1>
        <div className="audit-summary">
          <div className="audit-progress">
            <p><strong>{formatQuarter(quarter, year)}</strong>{readOnly && ' · Saved audit, read-only.'}</p>
            <span>{completed} of {pillars.length} pillars completed</span>
            <progress aria-label="Pillars completed" value={completed} max={pillars.length} />
          </div>
          {periodControls}
        </div>
        {unknownCount > 0 && <ErrorMessage message="Some pillar statuses could not load."
          onRetry={() => audits.forEach(query => { if (query.isError) void query.refetch(); })} />}
      </header>

      <div className="audit-workspace">
        <label className="audit-picker">Current pillar
          <select value={pillar.value} disabled={save.isPending || !!editingAction} onChange={event => {
            save.reset();
            setNotice('');
            selectPillar(event.target.value as Pillar);
          }}>
            {pillars.map((item, i) => <option key={item.value} value={item.value}>
              {item.label} · {status(item.value, i)}
            </option>)}
          </select>
        </label>
        <nav className="audit-pillars" aria-label="Audit pillars">
          {pillars.map((item, position) => (
            <button type="button" key={item.value} aria-current={position === index ? 'step' : undefined}
              disabled={save.isPending || !!editingAction} onClick={() => { save.reset(); setNotice(''); selectPillar(item.value); }}>
              <strong>{item.label}</strong><small>{status(item.value, position)}</small>
            </button>
          ))}
        </nav>
        <section ref={editorRef} className="audit-panel audit-editor" aria-labelledby={headingId}>
          <div className="audit-editor-heading">
            <h2 id={headingId}>{pillar.label}</h2>
            {!audits[index].isError && <div className="audit-actions" role="group" aria-label="Pillar review section">
              {(['Reflect', 'Plan'] as const).map(name => (
                <button key={name} type="button" className={section === name ? 'btn-primary' : 'btn-secondary'}
                  disabled={!!editingAction}
                  aria-pressed={section === name} onClick={() => { setPrompt(''); setSections({ ...sections, [pillar.value]: name }); }}>
                  {name}
                </button>
              ))}
            </div>}
          </div>
          {audits[index].isError ? <p>This pillar’s review isn’t available. Retry above before editing it.</p> : (
            <>
              <fieldset aria-label="Reflect" hidden={section !== 'Reflect'} disabled={save.isPending} key={pillar.value}>
                <div className="audit-fields">{reflectionFields.map(([field, , label, prompt]) => (
                  <label key={field}>{label}
                    <textarea rows={3} aria-label={label} readOnly={readOnly} value={fields[field]} placeholder={readOnly ? undefined : prompt}
                      onFocus={() => setPrompt(prompt)} onChange={event => update(field, event.target.value)} />
                  </label>
                ))}</div>
              </fieldset>
              <fieldset aria-label="Plan your next steps" hidden={section !== 'Plan'} disabled={save.isPending || !!editingAction}>
                {!readOnly && <p>Write one action per line. Leave any list blank if it doesn’t apply.</p>}
                <div className="audit-fields">{actionFields.map(([field, , label, prompt]) => (
                  <label key={field}>{label}
                    <textarea rows={3} aria-label={label} readOnly={readOnly} value={fields[field]} placeholder={readOnly ? undefined : prompt}
                      onFocus={() => setPrompt(prompt)} onChange={event => update(field, event.target.value)} />
                  </label>
                ))}</div>
              </fieldset>
              {section === 'Plan' && <section className="audit-commitment-actions" aria-label="Commitment actions">
                <h3>Commitment actions</h3>
                {!readOnly && dirty && <p>Save your changes before linking an action.</p>}
                {currentActions.isPending && <p role="status">Loading linked actions…</p>}
                {currentActions.isError && <ErrorMessage message="Could not load linked actions." onRetry={() => void currentActions.refetch()} />}
                {savedLines.map(text => {
                  const linked = links.find(action => action.commitment === text);
                  return <div key={linked?.id ?? text} className="audit-commitment">
                    <strong>{text}</strong>
                    {linked ? <CommitmentResult action={linked} onOpen={openLinked} returnKey={locationKey} /> :
                      !readOnly && currentActions.isSuccess && (editingAction?.pillar === pillar.value && editingAction.text === text ?
                        <QuarterlyCommitmentAction key={`${pillar.value}:${text}`} commitment={text} pillar={pillar.value} period={period}
                          done={saved => {
                            setEditingAction(undefined);
                            if (saved) setNotice('Commitment action linked.');
                            else requestAnimationFrame(() => actionTriggers.current.get(text)?.focus());
                          }} />
                      : <button className="btn-secondary" type="button" disabled={dirty || save.isPending || !!editingAction}
                        onClick={() => { setPrompt(''); setEditingAction({ pillar: pillar.value, text }); }}
                        ref={node => { if (node) actionTriggers.current.set(text, node); else actionTriggers.current.delete(text); }}
                        >Set up action</button>)}
                  </div>;
                })}
              </section>}
              {showSaveBar && <div ref={saveBarRef} className="audit-save">
                {save.isError && save.variables?.value === pillar.value && <ErrorMessage message={save.error.message} />}
                <div className="audit-save-controls">
                  <div><small>{completed}/{pillars.length} pillars completed</small>
                    {prompt && <p>{prompt}</p>}</div>
                  <button type="button" className="btn-primary" disabled={!dirty || save.isPending || !!editingAction} onClick={() => submit('save')}>Save progress</button>
                </div>
                <p role="status">{save.isPending ? 'Saving…' : notice}</p>
              </div>}
              {!readOnly && section === 'Plan' && <div className="audit-actions">
                {dirty && !audit?.completed_at && <button type="button" className="btn-secondary" disabled={save.isPending}
                  onClick={() => submit('continue')}>Save and continue</button>}
                {!audit?.completed_at && <button type="button" className="btn-secondary" disabled={save.isPending || !!editingAction}
                  onClick={() => submit('complete')}>Mark pillar complete</button>}
              </div>}
            </>
          )}
          {completed === pillars.length && <Link to="/dashboard">Back to dashboard</Link>}
        </section>
      </div>
      <details className="audit-panel audit-next-steps">
        <summary>Previous quarter’s commitments and progress</summary>
        {previousActions.isPending ? <p role="status">Loading previous commitments…</p> : previousActions.isError ?
          <ErrorMessage message="Could not load previous commitments." onRetry={() => void previousActions.refetch()} /> :
          previousActions.data.length ? <ul role="list">{previousActions.data.map(action => <li key={action.id}>
            <strong>{pillars.find(item => item.value === action.pillar)?.label}: {action.commitment}</strong>
            <CommitmentResult action={action} progress onOpen={openLinked} returnKey={locationKey} />
          </li>)}</ul> : <p>No linked commitments from the previous quarter.</p>}
      </details>
      {commitments.length > 0 && <details className="audit-panel audit-next-steps">
        <summary>Saved next steps ({commitments.length})</summary>
        <ul className="dashboard-card-list" role="list">{commitments.map(({ item, action }) =>
          <li key={`${item.value}:${action}`}><strong className="dashboard-card-title">{item.label}</strong>{action}</li>
        )}</ul>
      </details>}
    </div>
  );
}

export default QuarterlyAudit;
