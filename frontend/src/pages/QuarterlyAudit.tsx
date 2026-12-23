import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQueries, useMutation, useQueryClient } from '@tanstack/react-query';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import { useCurrentQuarter } from '../hooks/useQuarterly';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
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
  const [selectedQuarter, setSelectedQuarter] = useState<Quarter>();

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
        if (next === 'Q1' || next === 'Q2' || next === 'Q3' || next === 'Q4') setSelectedQuarter(next);
      }}>
        <option>Q1</option><option>Q2</option><option>Q3</option><option>Q4</option>
      </select>
    </label>}
  </div>;
  return <>
    <div hidden={!showLive}>
      <AuditWorkspace key={`${period.quarter}-${period.year}`} quarter={period.quarter} year={period.year}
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
  const [searchParams, setSearchParams] = useSearchParams();
  const [drafts, setDrafts] = useState<Partial<Record<Pillar, FormFields>>>({});
  const [sections, setSections] = useState<Partial<Record<Pillar, 'Reflect' | 'Plan'>>>({});
  const [notice, setNotice] = useState('');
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
  const index = requested >= 0 ? requested : Math.max(0, inProgress >= 0 ? inProgress : unstarted);
  const pillar = pillars[index];
  const showSaveBar = !loading && !readOnly && !audits[index].isError;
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
  useDraftNavigationWarning(hasDrafts ? 'Discard unsaved quarterly review changes?' : null, () => setDrafts({}), 'pillar');

  const selectPillar = (value: Pillar, replace = false) => {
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
    (audits[position].data?.next_commitments ?? []).map(action => ({ item, action })));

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
          <select value={pillar.value} disabled={save.isPending} onChange={event => {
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
              disabled={save.isPending} onClick={() => { save.reset(); setNotice(''); selectPillar(item.value); }}>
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
                  aria-pressed={section === name} onClick={() => setSections({ ...sections, [pillar.value]: name })}>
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
                    <textarea rows={3} readOnly={readOnly} value={fields[field]} placeholder={readOnly ? undefined : prompt} onChange={event => update(field, event.target.value)} />
                  </label>
                ))}</div>
              </fieldset>
              <fieldset aria-label="Plan your next steps" hidden={section !== 'Plan'} disabled={save.isPending}>
                {!readOnly && <p>Write one action per line. Leave any list blank if it doesn’t apply.</p>}
                <div className="audit-fields">{actionFields.map(([field, , label, prompt]) => (
                  <label key={field}>{label}
                    <textarea rows={3} readOnly={readOnly} value={fields[field]} placeholder={readOnly ? undefined : prompt} onChange={event => update(field, event.target.value)} />
                  </label>
                ))}</div>
              </fieldset>
              {showSaveBar && <div ref={saveBarRef} className="audit-save">
                {save.isError && save.variables?.value === pillar.value && <ErrorMessage message={save.error.message} />}
                <button type="button" className="btn-primary" disabled={!dirty || save.isPending} onClick={() => submit('save')}>Save progress</button>
                <p role="status">{save.isPending ? 'Saving…' : notice}</p>
              </div>}
              {!readOnly && section === 'Plan' && <div className="audit-actions">
                {dirty && !audit?.completed_at && <button type="button" className="btn-secondary" disabled={save.isPending}
                  onClick={() => submit('continue')}>Save and continue</button>}
                {!audit?.completed_at && <button type="button" className="btn-secondary" disabled={save.isPending}
                  onClick={() => submit('complete')}>Mark pillar complete</button>}
              </div>}
            </>
          )}
          {completed === pillars.length && <Link to="/dashboard">Back to dashboard</Link>}
        </section>
      </div>
      {commitments.length > 0 && <details className="audit-panel audit-next-steps">
        <summary>Saved next steps ({commitments.length})</summary>
        <ul className="dashboard-card-list" role="list">{commitments.map(({ item, action }, position) =>
          <li key={`${item.value}-${position}`}><strong className="dashboard-card-title">{item.label}</strong>{action}</li>
        )}</ul>
      </details>}
    </div>
  );
}

export default QuarterlyAudit;
