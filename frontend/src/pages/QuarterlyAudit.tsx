import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useQueries, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import RecordDialog from '../components/RecordDialog';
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

const builtInPillars = [
  { value: 'identity', label: 'Identity' },
  { value: 'employment', label: 'Employment' },
  { value: 'finance', label: 'Finance' },
  { value: 'immigration', label: 'Immigration' },
  { value: 'health', label: 'Health' },
  { value: 'christian_life', label: 'Christian life' },
  { value: 'personal_growth', label: 'Personal growth' },
  { value: 'hobbies', label: 'Hobbies & lifestyle' },
  { value: 'relationships', label: 'Relationships & community' },
  { value: 'service', label: 'Service & giving' },
  { value: 'life_systems', label: 'Life systems' },
] as const;
// These four pillars are built in from 2027. A same-named custom pillar in that audit takes their place.
const lifeAreaPillarsFrom = 2027;
const lifeAreaPillarNames: Partial<Record<BuiltInPillar, string[]>> = {
  hobbies: ['hobbies & lifestyle', 'hobbies'], relationships: ['relationships & community', 'relationships'],
  service: ['service & giving', 'service'], life_systems: ['life systems'],
};
function periodPillars(year: number, custom: { label: string }[]) {
  const names = new Set(custom.map(item => item.label.trim().toLowerCase()));
  return builtInPillars.filter(({ value }) => {
    const aliases = lifeAreaPillarNames[value];
    return !aliases || (year >= lifeAreaPillarsFrom && !aliases.some(name => names.has(name)));
  });
}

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

type BuiltInPillar = typeof builtInPillars[number]['value'];
type CustomPillar = { value: `custom-${string}`; label: string; purpose: string; carry_forward: boolean; quarter: Quarter; year: number };
type Pillar = BuiltInPillar | CustomPillar['value'];
type PillarDraft = { name: string; purpose: string; carryForward: boolean };
type TextField = typeof reflectionFields[number][0];
type ActionField = typeof actionFields[number][0];
type FormFields = Record<TextField | ActionField, string>;
type Audit = Record<typeof reflectionFields[number][1], string | null>
  & Record<typeof actionFields[number][1], string[] | null>
  & { completed_at: string | null };
type SaveIntent = 'save' | 'continue' | 'complete';
const views = [['overview', 'Overview'], ['review', 'Pillar review'], ['commitments', 'Commitments']] as const;
type View = typeof views[number][0];
type CommitmentScope = 'current' | 'previous';
type AuditReturn = {
  userId: string; key: string; period: string; pillar: Pillar; destination: string; link: string;
  commitmentScope: CommitmentScope;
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
function periodScope(search: URLSearchParams) {
  const params = new URLSearchParams(search);
  params.delete('pillar');
  params.delete('auditView');
  params.sort();
  return params.toString();
}

const pillarPages: Partial<Record<BuiltInPillar, string>> = {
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
        <h1>Quarterly audit</h1>
        <p>Current quarter</p>
      </header>
      <ErrorMessage message="Could not load the current quarter." onRetry={() => void refetch()} />
    </div>;
  }
  const quarter = selectedQuarter ?? (year === period.year ? period.quarter : 'Q4');
  const showLive = year === null || (year === period.year && quarter === period.quarter);
  const periodControls = <div className="audit-period-controls" role="group" aria-label="Audit period">
    <HistoryYearPicker label="Audit year" allYears="Current quarter" />
    {year !== null && <label><span id="audit-quarter-label">Audit quarter</span>
      <select aria-labelledby="audit-quarter-label" value={quarter} onChange={event => {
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
        readOnly={period.isLocked} visible={showLive}
        periodControls={showLive ? periodControls : undefined} />
    </div>
    {!showLive && year !== null && <AuditWorkspace key={`${quarter}-${year}`} quarter={quarter} year={year} readOnly
      upcoming={year > period.year || (year === period.year && quarter > period.quarter)}
      periodControls={periodControls} />}
  </>;
}

function AuditWorkspace({ quarter, year, readOnly = false, upcoming = false, visible = true, periodControls }: {
  quarter: Quarter; year: number; readOnly?: boolean; upcoming?: boolean; visible?: boolean; periodControls?: ReactNode;
}) {
  const headingId = useId();
  const workspace = useRef<HTMLDivElement>(null);
  const viewHeadings = useRef<HTMLHeadingElement>(null);
  const focusView = useRef(false);
  const editorRef = useRef<HTMLElement>(null);
  const saveBarRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const { key: locationKey, pathname } = useLocation();
  const navigationType = useNavigationType();
  const period = `${quarter}/${year}`;
  const customPath = `/stewardship/audit-pillars/${period}`;
  const customKey = ['custom-audit-pillars', userId, period];
  const custom = useQuery({ queryKey: customKey,
    queryFn: ({ signal }) => api.get<CustomPillar[]>(customPath, { signal }).then(response => response.data) });
  const pillars = [...periodPillars(year, custom.data ?? []), ...(custom.data ?? [])];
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
  const [commitmentScope, setCommitmentScope] = useState<CommitmentScope>(matchingReturn?.commitmentScope ?? 'current');
  const [editingAction, setEditingAction] = useState<{ pillar: Pillar; text: string }>();
  const [pillarDraft, setPillarDraft] = useState<PillarDraft | null>(null);
  const addPillarButton = useRef<HTMLButtonElement>(null);
  const confirmDiscard = useConfirmDraftDiscard();
  const actionTriggers = useRef(new Map<string, HTMLButtonElement>());
  const path = (pillar: Pillar) => `/stewardship/quarterly-audit/${pillar}/${quarter}/${year}`;
  const key = (pillar: Pillar) => ['quarterly-audit', pillar, quarter, year] as const;
  const audits = useQueries({
    queries: pillars.map(({ value }) => ({
      queryKey: key(value),
      queryFn: () => api.get<Audit | null>(path(value)).then(response => response.data),
    })),
  });
  const loading = audits.some(query => query.isPending) || (!!searchParams.get('pillar')?.startsWith('custom-') && custom.isPending);
  const unknownCount = audits.filter(query => query.isError).length;
  const inProgress = audits.findIndex(query => !query.isError && query.data && !query.data.completed_at);
  const unstarted = audits.findIndex(query => !query.isError && query.data === null);
  const requested = pillars.findIndex(pillar => pillar.value === searchParams.get('pillar'));
  const view = views.find(([value]) => value === searchParams.get('auditView'))?.[0]
    ?? (requested >= 0 || searchParams.get('pillar')?.startsWith('custom-') ? 'review' : 'overview');
  const [initialPillar] = useState(matchingReturn?.pillar);
  const restoredIndex = initialPillar ? pillars.findIndex(item => item.value === initialPillar) : -1;
  const index = [requested, restoredIndex, inProgress, unstarted, 0].find(position => position >= 0) ?? 0;
  const pillar = pillars[index];
  const missingPillar = !!searchParams.get('pillar')?.startsWith('custom-') && requested < 0;
  const showSaveBar = !loading && !readOnly && !missingPillar && !audits[index].isError;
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
      workspace.current?.querySelector<HTMLElement>(`#${CSS.escape(restoring.link)}`)?.focus();
      setRestoring(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [restoring, loading, currentActions.isPending, previousActions.isPending]);
  useLayoutEffect(() => {
    if (loading || !focusView.current) return;
    focusView.current = false;
    viewHeadings.current?.focus();
  }, [loading, searchParams]);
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
  }, [showSaveBar, view]);
  const audit = audits[index].data;
  const completed = audits.filter(query => query.data?.completed_at).length;
  const dirty = drafts[pillar.value] !== undefined;
  const fields = drafts[pillar.value] ?? formFromAudit(audit);
  const section = sections[pillar.value] ?? (actionFields.some(([, key]) => audit?.[key]?.length) ? 'Plan' : 'Reflect');
  const hasDrafts = Object.values(drafts).some(Boolean);
  const pillarWarning = pillarDraft && (pillarDraft.name.trim() || pillarDraft.purpose.trim() || pillarDraft.carryForward)
    ? 'Discard this unsaved custom pillar?' : null;
  const openLinked = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!userId || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const { pathname, search, hash, id } = event.currentTarget;
    auditReturn = { userId, key: locationKey, period, pillar: pillar.value, drafts, commitmentScope,
      sections: { ...sections, [pillar.value]: section }, link: id, destination: pathname + search + hash };
  };

  const selectView = (destination: View, value?: Pillar) => {
    const params = new URLSearchParams(searchParams);
    params.set('auditView', destination);
    if (value) params.set('pillar', value);
    setNotice('');
    focusView.current = true;
    setSearchParams(params);
  };
  const selectPillar = (value: Pillar, replace = false) => {
    setPrompt('');
    if (value !== pillar.value) setEditingAction(undefined);
    const params = new URLSearchParams(searchParams);
    params.set('pillar', value);
    setSearchParams(params, { replace });
  };
  const addPillar = useMutation({
    mutationFn: (record: PillarDraft) => api.post<CustomPillar>(customPath, record).then(response => response.data),
    onSuccess: async created => {
      await queryClient.cancelQueries({ queryKey: customKey });
      queryClient.setQueryData<CustomPillar[]>(customKey, previous => [...(previous ?? []), created]);
      queryClient.setQueryData(key(created.value), null);
      void queryClient.invalidateQueries({ queryKey: ['custom-audit-pillars', userId] });
      setPillarDraft(null);
      selectView('review', created.value);
      setNotice(`${created.label} added. You can start its review now.`);
    },
  });
  const cancelPillar = () => {
    if (addPillar.isPending) return;
    confirmDiscard(pillarWarning, () => {
      setPillarDraft(null);
      requestAnimationFrame(() => addPillarButton.current?.focus());
    });
  };
  useDraftNavigationWarning(addPillar.isPending ? 'Wait for the pillar to finish saving.'
    : hasDrafts || pillarWarning ? 'Discard unsaved quarterly review changes?' : null, () => {
    setDrafts({});
    setPillarDraft(null);
  }, undefined,
  next => (next.pathname === pathname && periodScope(new URLSearchParams(next.search)) === periodScope(searchParams))
    || (!!auditReturn && next.state?.auditReturnKey === locationKey &&
    `${next.pathname}${next.search}${next.hash}` === auditReturn.destination), undefined, addPillar.isPending);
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
      if (next) {
        focusView.current = true;
        selectPillar(next.value);
      }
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
    [...new Set([...(audits[position].data?.next_commitments ?? []),
      ...(currentActions.data ?? []).filter(link => link.pillar === item.value).map(link => link.commitment)])]
      .map(action => ({ item, action, linked: currentActions.data?.find(link => link.pillar === item.value && link.commitment === action) })));
  const actionQuery = commitmentScope === 'current' ? currentActions : previousActions;
  const draftPillar = pillars.find(({ value }, position) => drafts[value] && !audits[position].data?.completed_at);
  const resume = draftPillar
    ?? (inProgress >= 0 ? pillars[inProgress] : unstarted >= 0 ? pillars[unstarted] : undefined);
  const resumeAction = draftPillar ? 'Resume' : inProgress >= 0 ? 'Continue' : 'Start';
  const resumeReason = draftPillar ? 'Unsaved changes. Pick up your draft.'
    : inProgress >= 0 ? 'In progress. Continue your saved review.' : 'Not started. Start the next pillar in order.';
  const allComplete = custom.isSuccess && unknownCount === 0 && completed === pillars.length;
  const backPage = requested >= 0 && !('carry_forward' in pillar) ? pillarPages[pillar.value] : null;
  const draftName = pillarDraft?.name.trim().replace(/\s+/g, ' ').toLowerCase();
  const duplicate = !!draftName && pillars.some(item => item.label.toLowerCase() === draftName
    || (!('carry_forward' in item) && lifeAreaPillarNames[item.value]?.includes(draftName)));
  const addPillarError = isAxiosError<{ error?: string }>(addPillar.error) ? addPillar.error.response?.data?.error : undefined;

  if (loading) return <LoadingSpinner message="Loading quarterly audit..." size="large" />;

  return (
    <div className="quarterly-audit-page" data-audit-view={view} ref={workspace}>
      <header className="audit-header">
        <Link to={backPage ?? '/dashboard'}>
          Back to {backPage ? pillar.label : 'Dashboard'}
        </Link>
        <h1>Quarterly audit</h1>
        <p>Reflect on the quarter, choose what changes, and follow through.</p>
        <div className="audit-summary">
          <div className="audit-progress">
            <p><strong>{formatQuarter(quarter, year)}</strong>{upcoming ? ' · Upcoming audit, read-only.' : readOnly && ' · Saved audit, read-only.'}</p>
            <span>{custom.isPending || custom.isError ? 'Showing built-in pillars. ' : ''}{completed} of {pillars.length} pillars completed</span>
            <progress aria-label="Pillars completed" value={completed} max={pillars.length} />
          </div>
          {periodControls}
        </div>
        {unknownCount > 0 && <ErrorMessage message="Some pillar statuses could not load."
          onRetry={() => audits.forEach(query => { if (query.isError) void query.refetch(); })} />}
        {custom.isError && <ErrorMessage message="Custom pillars could not load." onRetry={() => void custom.refetch()} />}
      </header>

      <nav className="audit-actions audit-views" aria-label="Audit views">
        {views.map(([key, label]) => <button key={key} type="button" className="btn-secondary"
          aria-current={view === key ? 'page' : undefined} disabled={save.isPending || !!editingAction} onClick={() => {
            if (view === key) viewHeadings.current?.focus();
            else selectView(key, key === 'review' ? pillar.value : undefined);
          }}>{label}</button>)}
      </nav>
      {view === 'overview' && <section className="audit-panel audit-section" aria-labelledby={`${headingId}-overview`}>
        <div className="audit-editor-heading">
          <div><h2 id={`${headingId}-overview`} ref={viewHeadings} tabIndex={-1}>Pillar progress</h2>
            <p>{upcoming ? 'Preview the pillars planned for this quarter.' : readOnly ? 'Choose a pillar to read its saved review.' : 'Choose any pillar to review.'}</p></div>
          {!readOnly && <div className="audit-actions">
            <button type="button" className="btn-secondary" ref={addPillarButton} disabled={!custom.isSuccess}
              onClick={() => { addPillar.reset(); setPillarDraft({ name: '', purpose: '', carryForward: false }); }}>Add pillar</button>
          </div>}
        </div>
        {!readOnly && (resume || allComplete) && <section className="audit-card audit-next audit-editor-heading"
          aria-labelledby={`${headingId}-next`}>
          <div>
            <p className="audit-next-label" id={`${headingId}-next`}>Next up</p>
            <h3>{resume?.label ?? 'All pillars complete'}</h3>
            <p>{resume ? resumeReason : 'Review any pillar or see your commitments.'}</p>
          </div>
          {resume && <button className="btn-primary" type="button"
            onClick={() => selectView('review', resume.value)}>{resumeAction} {resume.label}</button>}
        </section>}
        <ul className="audit-card-grid" role="list">
          {pillars.map((item, position) => {
            const state = status(item.value, position);
            const verb = readOnly || state === 'Complete' || state === 'Unavailable' ? 'View' : state === 'Not started' ? 'Start' : 'Continue';
            return <li key={item.value} className="audit-card">
              <div className="audit-editor-heading"><h3>{item.label}</h3><span className="audit-status" data-status={state}>{state}</span></div>
              {'carry_forward' in item && <>
                <small>Custom · {item.carry_forward ? 'Carries forward' : 'This quarter only'}</small>
                {item.purpose && <p>{item.purpose}</p>}
              </>}
              <button type="button" className="btn-secondary" aria-label={`${verb} ${item.label}`}
                onClick={() => selectView('review', item.value)}>{verb}</button>
            </li>;
          })}
        </ul>
      </section>}
      {view === 'review' && (
        <section ref={editorRef} className="audit-panel audit-editor" aria-labelledby={headingId}>
          <div className="audit-editor-heading">
            <div><h2 id={headingId} ref={viewHeadings} tabIndex={-1}>{missingPillar ? 'Pillar unavailable' : pillar.label}</h2>
              {!missingPillar && <span className="audit-status" data-status={status(pillar.value, index)}>{status(pillar.value, index)}</span>}
              {!missingPillar && 'carry_forward' in pillar && pillar.purpose && <p>{pillar.purpose}</p>}</div>
            <label className="audit-picker"><span id={`${headingId}-pillar`}>Current pillar</span>
              <select aria-labelledby={`${headingId}-pillar`} value={missingPillar ? '' : pillar.value} disabled={save.isPending} onChange={event => {
                save.reset();
                setNotice('');
                selectPillar(event.target.value as Pillar);
              }}>
                {missingPillar && <option value="" disabled>Choose a pillar</option>}
                {pillars.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
          </div>
          {readOnly && <p className="audit-note">This audit is read-only.</p>}
          {!missingPillar && !audits[index].isError && <div className="audit-actions audit-steps" role="group" aria-label="Pillar review section">
              {(['Reflect', 'Plan'] as const).map(name => (
                <button key={name} type="button" className={section === name ? 'btn-primary' : 'btn-secondary'}
                  aria-pressed={section === name} onClick={() => { setPrompt(''); setSections({ ...sections, [pillar.value]: name }); }}>
                  {name}
                </button>
              ))}
          </div>}
          {missingPillar ? <p>This pillar is not available in the selected audit. Choose another pillar to continue.</p>
            : audits[index].isError ? <p>This pillar’s review isn’t available. Retry above before editing it.</p> : (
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
              {section === 'Plan' && <p className="audit-note">Saved commitments can be linked to actions in Commitments.</p>}
              {showSaveBar && <div ref={saveBarRef} className="audit-save">
                {save.isError && save.variables?.value === pillar.value && <ErrorMessage message={save.error.message} />}
                <div className="audit-save-controls">
                  <div><small>{completed}/{pillars.length} pillars completed</small>
                    {prompt && <p>{prompt}</p>}</div>
                  <div className="audit-actions">
                    <button type="button" className="btn-primary" disabled={!dirty || save.isPending} onClick={() => submit('save')}>Save progress</button>
                    {section === 'Reflect' && <button type="button" className="btn-secondary" disabled={save.isPending}
                      onClick={() => { setPrompt(''); setSections({ ...sections, [pillar.value]: 'Plan' }); }}>Go to Plan</button>}
                  </div>
                </div>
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
      )}
      {view === 'commitments' && <section className="audit-panel audit-section" aria-labelledby={`${headingId}-commitments`}>
        <h2 id={`${headingId}-commitments`} ref={viewHeadings} tabIndex={-1}>Commitments</h2>
        <div className="audit-actions" role="group" aria-label="Commitment period">
          {([['current', 'From this audit'], ['previous', 'Previous-quarter progress']] as const).map(([scope, label]) =>
            <button key={scope} type="button" className="btn-secondary" aria-pressed={commitmentScope === scope}
              disabled={!!editingAction} onClick={() => { setCommitmentScope(scope); setNotice(''); }}>{label}</button>)}
        </div>
        <p>{commitmentScope === 'previous' ? `Progress on linked actions from ${previous.replace('/', ' ')}.`
          : readOnly ? 'Saved commitments from this audit.' : 'Save a pillar’s Plan to make its commitments available here.'}</p>
        {actionQuery.isPending && <p role="status">Loading linked actions…</p>}
        {actionQuery.isError && <ErrorMessage message={commitmentScope === 'previous' ? 'Could not load previous commitments.' : 'Could not load linked actions.'}
          onRetry={() => void actionQuery.refetch()} />}
        {commitmentScope === 'previous' ? (
          actionQuery.data?.length ? <ul className="audit-card-grid" role="list">{actionQuery.data.map(action => <li className="audit-card" key={action.id}>
            <small>{action.pillar_name ?? pillars.find(item => item.value === action.pillar)?.label}</small><h3>{action.commitment}</h3>
            <CommitmentResult action={action} progress onOpen={openLinked} returnKey={locationKey} />
          </li>)}</ul> : actionQuery.isSuccess && <p>No linked commitments from the previous quarter.</p>
        ) : (
          commitments.length ? <ul className="audit-card-grid" role="list">{commitments.map(({ item, action, linked }) => {
            const id = `${item.value}:${action}`;
            const hasDraft = !!drafts[item.value];
            return <li key={id} className="audit-card">
              <small>{item.label}</small><h3>{action}</h3>
              {linked ? <CommitmentResult action={linked} onOpen={openLinked} returnKey={locationKey} />
                : !readOnly && currentActions.isSuccess && <>
                  {hasDraft && <p>Save this pillar’s changes before linking an action.</p>}
                  <button type="button" className="btn-secondary" aria-label={`Set up action: ${action}`} disabled={hasDraft || !!editingAction}
                    onClick={() => { setNotice(''); setEditingAction({ pillar: item.value, text: action }); }}
                    ref={node => { if (node) actionTriggers.current.set(id, node); else actionTriggers.current.delete(id); }}
                    >Set up action</button>
                </>}
            </li>;
          })}</ul> : <p>No saved commitments yet.</p>
        )}
        {notice && <p role="status">{notice}</p>}
        {visible && editingAction && <QuarterlyCommitmentAction commitment={editingAction.text} pillar={editingAction.pillar} period={period}
          done={saved => {
            const { pillar, text } = editingAction;
            setEditingAction(undefined);
            if (saved) setNotice('Commitment action linked.');
            requestAnimationFrame(() => {
              const linked = queryClient.getQueryData<CommitmentAction[]>(['commitment-actions', period])
                ?.find(action => action.pillar === pillar && action.commitment === text);
              (linked ? workspace.current?.querySelector<HTMLElement>(`#${CSS.escape(`audit-linked-${linked.id}`)}`)
                : actionTriggers.current.get(`${pillar}:${text}`))?.focus();
            });
          }} />}
      </section>}
      {visible && !readOnly && view === 'overview' && pillarDraft && <RecordDialog title="Add a custom pillar" close={cancelPillar} className="audit-pillar-dialog">
        <form onSubmit={event => {
          event.preventDefault();
          if (pillarDraft.name.trim() && !duplicate && !addPillar.isPending) addPillar.mutate(pillarDraft);
        }}>
          <fieldset disabled={addPillar.isPending} className="audit-fields">
            <label>Pillar name
              <input required maxLength={60} value={pillarDraft.name} aria-invalid={duplicate || undefined}
                onChange={event => { addPillar.reset(); setPillarDraft({ ...pillarDraft, name: event.target.value }); }} />
            </label>
            <label>Focus (optional)
              <textarea rows={2} maxLength={160} value={pillarDraft.purpose}
                onChange={event => setPillarDraft({ ...pillarDraft, purpose: event.target.value })} />
            </label>
            <label>Include in
              <select value={pillarDraft.carryForward ? 'future' : 'current'}
                onChange={event => setPillarDraft({ ...pillarDraft, carryForward: event.target.value === 'future' })}>
                <option value="current">This quarter only</option>
                <option value="future">This and future quarters</option>
              </select>
            </label>
            <small>Past audits won’t change. Carried-forward pillars start with a blank review each quarter.</small>
          </fieldset>
          {duplicate && <ErrorMessage message="A pillar with this name is already in this audit." />}
          {addPillar.isError && <ErrorMessage message={addPillarError ?? 'Could not add this pillar. Try again.'} />}
          <div className="audit-actions">
            <button type="button" className="btn-secondary" disabled={addPillar.isPending} onClick={cancelPillar}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={!pillarDraft.name.trim() || duplicate || addPillar.isPending}>
              {addPillar.isPending ? 'Adding…' : 'Add pillar'}
            </button>
          </div>
        </form>
      </RecordDialog>}
    </div>
  );
}

export default QuarterlyAudit;
