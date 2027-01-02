import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import ShortHelp from './ShortHelp';
import {
  buildPathSteps, customPathKey, findImmigrationPath, immigrationPathDisclaimer, immigrationPaths, pathWindowOpens,
  suggestedImmigrationPaths, type PathTemplate,
} from '../utils/immigrationPaths';

export type PathStep = {
  id: string; case_id: string; path_key: string; path_label: string; step_key: string; position: number; title: string;
  documents_needed: string | null; follow_up: string | null; critical: boolean;
  status: 'open' | 'completed' | 'skipped'; completed_date: string | null; deadline_id: string | null; due_date: string | null;
};
type StepChanges = Partial<Pick<PathStep, 'title' | 'due_date' | 'documents_needed' | 'follow_up' | 'status' | 'completed_date'>>;
type Notice = { error: boolean; message: string };
type PathGroup = { key: string; label: string; steps: PathStep[]; done: number; skipped: number; next?: PathStep };
type StartBody = { path: string; label: string; steps: Array<{ step_key: string; title: string; due_date: string | null;
  documents_needed: string | null; follow_up: string | null; critical: boolean }> };
type Tab = 'suggested' | 'custom' | 'all';
type CustomRow = { id: number; title: string; due: string };

export const pathStepsKey = ['immigration-path-steps'];
const label = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const responseError = (error: unknown, fallback: string) => {
  const message = isAxiosError<{ error?: unknown }>(error) ? error.response?.data?.error : null;
  return typeof message === 'string' && message.trim() ? message : fallback;
};
const usePathSteps = () => useQuery<PathStep[]>({
  queryKey: pathStepsKey,
  queryFn: async () => (await api.get<PathStep[]>('/immigration-paths/steps')).data,
});
function casePathGroups(steps: PathStep[] | undefined, caseId: string): PathGroup[] {
  const caseSteps = steps?.filter(step => step.case_id === caseId) ?? [];
  return [...new Set(caseSteps.map(step => step.path_key))].map(key => {
    const pathSteps = caseSteps.filter(step => step.path_key === key).sort((a, b) => a.position - b.position);
    return {
      key, label: findImmigrationPath(key)?.label ?? pathSteps[0].path_label, steps: pathSteps,
      done: pathSteps.filter(step => step.status === 'completed').length,
      skipped: pathSteps.filter(step => step.status === 'skipped').length,
      next: pathSteps.find(step => step.status === 'open'),
    };
  });
}
const progressText = (group: PathGroup) =>
  `${group.done} of ${group.steps.length} steps${group.skipped ? ` · ${group.skipped} skipped` : ''}`;

function PathProgressBar({ group }: { group: PathGroup }) {
  return <span className="immigration-path-bar" role="img" aria-label={`${group.done} of ${group.steps.length} done`}>
    {group.steps.map(step => <i key={step.id}
      data-state={step.status === 'open' ? (step === group.next ? 'next' : 'open') : step.status} />)}
  </span>;
}

/** Compact path progress for the case focus status panel. */
export const useCaseHasPaths = (caseId: string) => {
  const steps = usePathSteps();
  return steps.data?.some(step => step.case_id === caseId) ?? false;
};

export function CasePathMenuItem({ caseId, onClick }: { caseId: string; onClick: () => void }) {
  return <button type="button" className="btn-secondary" onClick={onClick}>
    {useCaseHasPaths(caseId) ? 'Manage paths' : 'Start a path'}</button>;
}

export function CasePathSummary({ caseId }: { caseId: string }) {
  const steps = usePathSteps();
  const groups = casePathGroups(steps.data, caseId);
  if (!groups.length) return null;
  return <ul className="immigration-path-summary" role="list" aria-label="Path progress">
    {groups.map(group => <li key={group.key}>
      <p><strong>{group.label} path</strong> · {progressText(group)}</p>
      <PathProgressBar group={group} />
      <p className="deadline-meta">{group.next ? `Next: ${group.next.title}` : 'No open steps left.'}</p>
    </li>)}
  </ul>;
}

function StepEditor({ step, index, busy, onSave, onCancel }: {
  step: PathStep; index: number; busy: boolean; onSave: (changes: StepChanges) => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fieldId = useId();
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    panel?.querySelector('input')?.focus();
    return () => panel?.close();
  }, []);
  return <dialog ref={dialog} className="detail-panel" aria-labelledby={`${fieldId}-title`}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <header className="detail-panel-heading">
      <h3 id={`${fieldId}-title`}>Edit step {index + 1}</h3>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Close details</button>
    </header>
    <form className="detail-panel-content immigration-path-edit" aria-label={`Edit step ${index + 1}`} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const text = (name: string) => String(data.get(name) ?? '').trim();
      if (!text('title')) return;
      onSave({ title: text('title'), due_date: text('due_date') || null,
        documents_needed: text('documents_needed'), follow_up: text('follow_up') });
    }}>
      <fieldset className="immigration-case-step-fields" disabled={busy}>
        <label>Step title <input name="title" required maxLength={255} pattern={'.*\\S.*'} defaultValue={step.title} /></label>
        <label>Due date (optional) <input name="due_date" type="date" defaultValue={step.due_date ?? ''}
          disabled={step.status === 'skipped'} /></label>
        {step.status === 'skipped' && <p className="deadline-meta">Restore this step to add a due date.</p>}
        <label htmlFor={`${fieldId}-documents`}>Documents needed</label>
        <textarea id={`${fieldId}-documents`} name="documents_needed" maxLength={4000} defaultValue={step.documents_needed ?? ''} />
        <label htmlFor={`${fieldId}-follow-up`}>Follow-up note</label>
        <textarea id={`${fieldId}-follow-up`} name="follow_up" maxLength={4000} defaultValue={step.follow_up ?? ''} />
      </fieldset>
      <div className="daily-actions">
        <button type="submit" className="btn-primary" disabled={busy}>Save step</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export default function ImmigrationCasePaths({ caseId, caseType, today, openRef }: {
  caseId: string; caseType: string; today: string; openRef?: Ref<HTMLButtonElement>;
}) {
  const client = useQueryClient();
  const steps = usePathSteps();
  const fieldId = useId();
  const [notice, setNotice] = useState<Notice>();
  const [editing, setEditing] = useState<{ id: string; returnTo: string }>();
  const [tab, setTab] = useState<Tab>();
  const [choice, setChoice] = useState<string>();
  const [anchors, setAnchors] = useState<Record<string, string>>({});
  const [customName, setCustomName] = useState('');
  const [rows, setRows] = useState<CustomRow[]>([{ id: 1, title: '', due: '' }]);
  const [addingTo, setAddingTo] = useState<string>();
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  const refresh = () => Promise.all([pathStepsKey, ['deadlines-reminders'], ['immigration-case-steps']]
    .map(queryKey => client.invalidateQueries({ queryKey })));
  const groups = casePathGroups(steps.data, caseId);
  const started = (key: string) => groups.some(group => group.key === key);
  const suggested = suggestedImmigrationPaths(caseType).filter(path => !started(path.key));
  const activeTab: Tab = tab ?? (suggested.length ? 'suggested' : 'custom');
  const resetForms = () => {
    setTab(undefined); setChoice(undefined); setAnchors({}); setAddingTo(undefined);
    setCustomName(groups.length ? '' : caseType); setRows([{ id: 1, title: '', due: '' }]);
  };
  const start = useMutation({
    mutationFn: (body: StartBody) => api.post(`/immigration-paths/cases/${caseId}`, body),
    onMutate: () => setNotice(undefined),
    onSuccess: async (_response, { label }) => {
      await refresh();
      resetForms();
      setCustomName('');
      setNotice({ error: false, message: `${label} path added to ${caseType}. Dated steps are in the deadline queue.` });
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not start this path. Try again.') }),
  });
  const add = useMutation({
    mutationFn: ({ group, title, due_date }: { group: PathGroup; title: string; due_date: string | null }) =>
      api.post(`/immigration-paths/cases/${caseId}/paths/${group.key}/steps`, { title, due_date }),
    onMutate: () => setNotice(undefined),
    onSuccess: async (_response, { group, due_date }) => {
      await refresh();
      setAddingTo(undefined);
      setNotice({ error: false, message: due_date ? 'Step added. It is in the deadline queue.' : 'Step added.' });
      requestAnimationFrame(() => triggers.current.get(`add:${group.key}`)?.focus());
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not add this step. Try again.') }),
  });
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: StepChanges; message: string; focus?: string }) =>
      api.put(`/immigration-paths/steps/${id}`, changes),
    onMutate: () => setNotice(undefined),
    onSuccess: async (_response, { message, focus }) => {
      await refresh();
      setEditing(undefined);
      setNotice({ error: false, message });
      if (focus) requestAnimationFrame(() =>
        (triggers.current.get(focus) ?? headings.current.get(focus.replace(/:next$/, '')))?.focus());
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not save this step. Try again.') }),
  });
  const remove = useMutation({
    mutationFn: (step: PathStep) => api.delete(`/immigration-paths/steps/${step.id}`),
    onMutate: () => setNotice(undefined),
    onSuccess: async (_response, step) => {
      await refresh();
      setNotice({ error: false, message: 'Step deleted. Its reminder was removed from the deadline queue.' });
      requestAnimationFrame(() => headings.current.get(`path:${step.path_key}`)?.focus());
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not delete this step. Try again.') }),
  });
  const busy = start.isPending || update.isPending || remove.isPending || add.isPending;
  const chosen = choice ? findImmigrationPath(choice) : undefined;
  const preview = chosen ? buildPathSteps(chosen, anchors) : [];
  const editingStep = editing && steps.data?.find(step => step.id === editing.id);
  const complete = (step: PathStep, focus?: string) => update.mutate({ id: step.id, changes: { status: 'completed', completed_date: today },
    message: 'Step completed.', focus });
  const bindTrigger = (key: string) => (node: HTMLButtonElement | null) => {
    if (node) triggers.current.set(key, node);
    else triggers.current.delete(key);
  };

  const renderStep = (group: PathGroup) => (step: PathStep, index: number) => {
    const template = findImmigrationPath(step.path_key)?.steps.find(item => item.key === step.step_key);
    const windowOpens = step.due_date && template?.windowDays ? pathWindowOpens(step.due_date, template.windowDays) : null;
    const state = step.status === 'completed'
      ? `Completed${step.completed_date ? ` ${label(step.completed_date)}` : ''}` : step.status === 'skipped' ? 'Skipped'
        : step.due_date && step.due_date < today ? 'Overdue' : 'Open';
    const isNext = step === group.next;
    const key = `step:${step.id}`;
    const details = <>
      {step.due_date ? <p className="deadline-meta">Due <time dateTime={step.due_date}>{label(step.due_date)}</time>
        {windowOpens && <> · Filing window opens <time dateTime={windowOpens}>{label(windowOpens)}</time></>}
        {step.status === 'open' && ' · In deadline queue'}</p>
        : step.status !== 'skipped' && <p className="deadline-meta">No due date set.</p>}
    </>;
    return <li key={step.id} className="immigration-path-step" data-status={step.status} data-next={isNext || undefined}>
      <span className="immigration-path-step-icon" aria-hidden="true">
        {step.status === 'completed' ? '✓' : step.status === 'skipped' ? '–' : index + 1}</span>
      <div className="immigration-path-step-body">
        <p><strong><span className="visually-hidden">{index + 1}. </span>{step.title}</strong> · {state}
          {step.critical && step.status === 'open' && ' · Critical'}{isNext && <span className="immigration-path-up-next"> · Up next</span>}</p>
        {details}
      </div>
      <CardActions name={step.title} triggerRef={bindTrigger(key)}>{close => <>
        <div className="immigration-path-step-details">
          <p><strong>{step.title}</strong> · {state}</p>
          {details}
          {step.documents_needed && <p><span className="deadline-meta">Documents needed:</span> {step.documents_needed}</p>}
          {step.follow_up && <p><span className="deadline-meta">Follow-up:</span> {step.follow_up}</p>}
        </div>
        {step.status === 'open' && <button type="button" className="btn-primary" disabled={busy}
          onClick={() => { close(); complete(step, key); }}>Mark done</button>}
        {step.status === 'completed' && <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => { close(); update.mutate({ id: step.id, changes: { status: 'open' }, message: 'Step reopened.', focus: key }); }}>
          Reopen step</button>}
        {step.status === 'skipped' && <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => { close(); update.mutate({ id: step.id, changes: { status: 'open' }, message: 'Step restored without a due date.', focus: key }); }}>
          Restore step</button>}
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => { close(); setNotice(undefined); setEditing({ id: step.id, returnTo: key }); }}>Edit step</button>
        {step.status === 'open' && <ConfirmButton className="btn-secondary" disabled={busy}
          confirmationTitle={`Skip "${step.title}"?`} confirmLabel="Skip step"
          consequence={step.deadline_id ? 'The step stays in this path as skipped. Its reminder is removed from the deadline queue.'
            : 'The step stays in this path as skipped.'}
          onConfirm={() => { close(); update.mutate({ id: step.id, changes: { status: 'skipped' }, message: 'Step skipped.', focus: key }); }}>
          Skip step</ConfirmButton>}
        <ConfirmButton className="btn-danger" disabled={busy}
          confirmationTitle={`Delete "${step.title}"?`} confirmLabel="Delete step"
          consequence="This removes the step and its reminder. This cannot be undone."
          onConfirm={() => { close(); remove.mutate(step); }}>Delete step</ConfirmButton>
      </>}</CardActions>
    </li>;
  };
  const renderGroup = (group: PathGroup) => {
    const headingKey = `path:${group.key}`;
    const nextKey = `${headingKey}:next`;
    const headingId = `${fieldId}-path-${group.key}`;
    return <section key={group.key} className="immigration-case-path" aria-labelledby={headingId}>
      <div className="immigration-path-progress">
        <h4 id={headingId} tabIndex={-1} ref={node => {
          if (node) headings.current.set(headingKey, node);
          else headings.current.delete(headingKey);
        }}>{group.label} path</h4>
        <PathProgressBar group={group} />
        <span className="immigration-path-count">{progressText(group)}</span>
      </div>
      {group.next ? <div className="immigration-path-next">
        <span className="immigration-path-next-label">Next step</span>
        <div className="immigration-path-next-text">
          <strong>{group.next.title}</strong>
          <p className="deadline-meta">{group.next.due_date
            ? <>Due <time dateTime={group.next.due_date}>{label(group.next.due_date)}</time>
              {group.next.due_date < today && ' · Overdue'}</> : 'No due date set'}{group.next.critical && ' · Critical'}</p>
        </div>
        <button type="button" className="btn-primary" disabled={busy} aria-label={`Mark done: ${group.next.title}`}
          ref={bindTrigger(nextKey)} onClick={() => complete(group.next!, nextKey)}>Mark done</button>
      </div> : <p className="immigration-path-next" role="note">
        {group.skipped ? 'No open steps left. Restore a skipped step if you still need it.' : 'All steps complete.'}</p>}
      <details className="immigration-path-checklist">
        <summary>Checklist ({group.steps.length} {group.steps.length === 1 ? 'step' : 'steps'})</summary>
        <ol className="immigration-path-steps" aria-label={`${group.label} steps`}>{group.steps.map(renderStep(group))}</ol>
        {addingTo === group.key ? <form className="immigration-path-add" aria-label={`Add step to ${group.label}`} onSubmit={event => {
          event.preventDefault();
          if (busy) return;
          const data = new FormData(event.currentTarget);
          const title = String(data.get('title') ?? '').trim();
          if (title) add.mutate({ group, title, due_date: String(data.get('due_date') ?? '') || null });
        }}>
          <fieldset className="immigration-case-step-fields" disabled={busy}>
            <label>Step title <input name="title" required maxLength={255} pattern={'.*\\S.*'} autoFocus /></label>
            <label>Due date (optional) <input name="due_date" type="date" /></label>
          </fieldset>
          <div className="daily-actions">
            <button type="submit" className="btn-primary" disabled={busy}>Add step</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
              setAddingTo(undefined);
              requestAnimationFrame(() => triggers.current.get(`add:${group.key}`)?.focus());
            }}>Cancel</button>
          </div>
        </form> : <button type="button" className="btn-secondary" ref={bindTrigger(`add:${group.key}`)} disabled={busy}
          aria-label={`Add step to ${group.label} path`} onClick={() => { setNotice(undefined); setAddingTo(group.key); }}>+ Add step</button>}
      </details>
    </section>;
  };
  const renderTemplate = (path: PathTemplate) => <li key={path.key} className="immigration-path-template">
    <div className="immigration-path-template-head">
      <strong>{path.label}</strong>
      <ShortHelp term={path.label}>{`${path.summary} ${path.steps.length} steps.`}</ShortHelp>
      {started(path.key) ? <span className="immigration-path-count">Started</span>
        : <button type="button" className={choice === path.key ? 'btn-primary' : 'btn-secondary'} aria-pressed={choice === path.key}
          aria-label={`Use ${path.label} template`} disabled={busy}
          onClick={() => { setChoice(path.key); setAnchors({}); setNotice(undefined); }}>Use template</button>}
    </div>
  </li>;
  const chosenForm = chosen && !started(chosen.key) && <form className="immigration-path-start" aria-label={`Start ${chosen.label} path`}
    onSubmit={event => {
      event.preventDefault();
      if (!busy) start.mutate({ path: chosen.key, label: chosen.label, steps: preview });
    }}>
    <fieldset className="immigration-case-step-fields" disabled={busy}>
      <legend>{chosen.label} dates <ShortHelp term="template dates">
        Dates fill in due dates where the template can compute them. Leave blank to add dates later.</ShortHelp></legend>
      {chosen.anchors.map(anchor => <label key={`${chosen.key}:${anchor.key}`}>{anchor.label} (optional)
        <input type="date" value={anchors[anchor.key] ?? ''}
          onChange={event => setAnchors(previous => ({ ...previous, [anchor.key]: event.target.value }))} />
      </label>)}
    </fieldset>
    <details className="immigration-path-checklist">
      <summary>{preview.length} steps to add</summary>
      <ol className="immigration-path-preview" aria-label={`${chosen.label} steps to add`}>
        {preview.map(step => <li key={step.step_key}>{step.title}
          {step.due_date && <> · due <time dateTime={step.due_date}>{label(step.due_date)}</time></>}</li>)}
      </ol>
    </details>
    <button type="submit" className="btn-primary" disabled={busy}>Start {chosen.label} path</button>
  </form>;
  const customForm = <form className="immigration-path-start" aria-label="Custom path" onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    const name = customName.trim();
    const titled = rows.filter(row => row.title.trim());
    if (!name || !titled.length) {
      setNotice({ error: true, message: 'Name the path and add at least one step.' });
      return;
    }
    if (groups.some(group => group.label.toLowerCase() === name.toLowerCase())) {
      setNotice({ error: true, message: `This case already has a path named ${name}. Add steps to it above instead.` });
      return;
    }
    start.mutate({ path: customPathKey(name, groups.map(group => group.key)), label: name, steps: titled.map((row, index) => ({
      step_key: `step_${index + 1}`, title: row.title.trim(), due_date: row.due || null,
      documents_needed: null, follow_up: null, critical: false,
    })) });
  }}>
    <fieldset className="immigration-case-step-fields" disabled={busy}>
      <label>Path name <input value={customName} maxLength={100} required placeholder="e.g. Visitor visa application"
        onChange={event => setCustomName(event.target.value)} /></label>
    </fieldset>
    <fieldset className="immigration-case-step-fields" disabled={busy}>
      <legend>Steps <ShortHelp term="custom steps">
        Steps with a due date also appear in Deadlines and on Home. Leave dates blank to add them later.</ShortHelp></legend>
      <ol className="immigration-path-rows">{rows.map((row, index) => <li key={row.id}>
        <input aria-label={`Step ${index + 1} title`} value={row.title} maxLength={255} placeholder="Step title"
          onChange={event => setRows(previous => previous.map(item => item.id === row.id ? { ...item, title: event.target.value } : item))} />
        <input type="date" aria-label={`Step ${index + 1} due date (optional)`} value={row.due}
          onChange={event => setRows(previous => previous.map(item => item.id === row.id ? { ...item, due: event.target.value } : item))} />
        <button type="button" className="btn-secondary" aria-label={`Remove step ${index + 1}`} disabled={rows.length === 1}
          onClick={() => setRows(previous => previous.filter(item => item.id !== row.id))}>×</button>
      </li>)}</ol>
      <button type="button" className="btn-secondary" disabled={rows.length >= 30}
        onClick={() => setRows(previous => [...previous, { id: Math.max(...previous.map(item => item.id)) + 1, title: '', due: '' }])}>
        + Add step</button>
    </fieldset>
    <button type="submit" className="btn-primary" disabled={busy}>Start path</button>
  </form>;
  const notices = notice && (notice.error ? <ErrorMessage message={notice.message} onDismiss={() => setNotice(undefined)} />
    : <p role="status">{notice.message}</p>);
  const lead = groups.find(group => group.next) ?? groups[0];
  const totalSteps = groups.reduce((sum, group) => sum + group.steps.length, 0);
  const doneSteps = groups.reduce((sum, group) => sum + group.done, 0);
  const pill = !groups.length ? 'No path' : groups.length === 1 ? `${lead.done} of ${lead.steps.length}` : `${doneSteps} of ${totalSteps}`;
  const nextLine = !steps.isSuccess ? (steps.isError ? 'Paths unavailable' : 'Loading paths…')
    : !lead ? 'Start a path' : lead.next ? `Next: ${lead.next.title}${lead.next.due_date ? ` · Due ${label(lead.next.due_date)}` : ''}`
      : 'All steps complete';
  const tabs: Array<[Tab, string]> = [
    ...(suggested.length ? [['suggested', `Suggested (${suggested.length})`] as [Tab, string]] : []),
    ['custom', 'Custom path'], ['all', 'All templates'],
  ];

  return <>
    {!!groups.length && <div className="immigration-path-trigger" role="group"
      aria-label={`Paths for ${caseType}: ${pill} steps`}>
      <span className="immigration-path-trigger-head">
        <span>{groups.length === 1 ? `${lead.label} path` : `${groups.length} paths`}</span>
        <span className="immigration-path-count">{pill}</span>
      </span>
      {groups.length === 1 && <PathProgressBar group={lead} />}
      <span className="deadline-meta">{nextLine}</span>
    </div>}
    <DetailPanel title={`Paths for ${caseType}`} trigger="Paths" hiddenTrigger triggerRef={openRef}
      onOpen={() => { setNotice(undefined); resetForms(); }}>
      {() => <div className="immigration-paths">
        <p className="immigration-path-note">Planning only <ShortHelp term="case paths">
          {immigrationPathDisclaimer([...groups.map(group => group.key), ...(chosen ? [chosen.key] : [])])}</ShortHelp></p>
        {notices}
        {steps.isError && <ErrorMessage message="Could not load path steps." onRetry={() => void steps.refetch()} retrying={steps.isFetching} />}
        {steps.isPending && <p>Loading path steps…</p>}
        {groups.map(renderGroup)}
        {steps.isSuccess && <section className="immigration-path-new" aria-labelledby={`${fieldId}-new`}>
          <h4 id={`${fieldId}-new`}>{groups.length ? 'Add another path' : 'Start a path'}</h4>
          <div className="immigration-path-tabs" role="group" aria-label="Path source">
            {tabs.map(([value, text]) => <button key={value} type="button" aria-pressed={activeTab === value}
              className={activeTab === value ? 'btn-primary' : 'btn-secondary'}
              onClick={() => { setTab(value); setChoice(undefined); setNotice(undefined); }}>{text}</button>)}
          </div>
          {activeTab === 'custom' ? customForm : <>
            {activeTab === 'all' && <p className="deadline-meta">U.S. templates. Pick one only if it applies.</p>}
            <ul className="immigration-path-templates" aria-label={activeTab === 'all' ? 'All templates' : 'Suggested templates'}>
              {(activeTab === 'all' ? immigrationPaths : suggested).map(renderTemplate)}
            </ul>
            {chosenForm}
          </>}
        </section>}
      </div>}
    </DetailPanel>
    {editing && editingStep && <StepEditor key={editingStep.id} step={editingStep}
      index={groups.find(group => group.key === editingStep.path_key)?.steps.indexOf(editingStep) ?? 0} busy={busy}
      onCancel={() => {
        const returnTo = editing.returnTo;
        setEditing(undefined);
        requestAnimationFrame(() => triggers.current.get(returnTo)?.focus());
      }}
      onSave={changes => update.mutate({ id: editingStep.id, changes, message: 'Step saved.', focus: editing.returnTo })} />}
  </>;
}
