import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import {
  buildPathSteps, findImmigrationPath, immigrationPathDisclaimer, immigrationPaths, pathWindowOpens,
} from '../utils/immigrationPaths';

export type PathStep = {
  id: string; case_id: string; path_key: string; path_label: string; step_key: string; position: number; title: string;
  documents_needed: string | null; follow_up: string | null; critical: boolean;
  status: 'open' | 'completed' | 'skipped'; completed_date: string | null; deadline_id: string | null; due_date: string | null;
};
type StepChanges = Partial<Pick<PathStep, 'title' | 'due_date' | 'documents_needed' | 'follow_up' | 'status' | 'completed_date'>>;
type Notice = { error: boolean; message: string };
type PathGroup = { key: string; label: string; steps: PathStep[]; done: number; skipped: number; next?: PathStep };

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
  return <span className="immigration-path-bar" aria-hidden="true">
    {group.steps.map(step => <i key={step.id}
      data-state={step.status === 'open' ? (step === group.next ? 'next' : 'open') : step.status} />)}
  </span>;
}

/** Compact path progress for the case focus status panel. */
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

export default function ImmigrationCasePaths({ caseId, caseType, today }: { caseId: string; caseType: string; today: string }) {
  const client = useQueryClient();
  const steps = usePathSteps();
  const fieldId = useId();
  const pathSelectId = `${fieldId}-path`;
  const [notice, setNotice] = useState<Notice>();
  const [editing, setEditing] = useState<{ id: string; returnTo: string }>();
  const [choice, setChoice] = useState(immigrationPaths[0].key);
  const [anchors, setAnchors] = useState<Record<string, string>>({});
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  const refresh = () => Promise.all([pathStepsKey, ['deadlines-reminders'], ['immigration-case-steps']]
    .map(queryKey => client.invalidateQueries({ queryKey })));
  const start = useMutation({
    mutationFn: (body: { path: string; label: string; steps: ReturnType<typeof buildPathSteps> }) =>
      api.post(`/immigration-paths/cases/${caseId}`, body),
    onMutate: () => setNotice(undefined),
    onSuccess: async (_response, { label }) => {
      await refresh();
      setAnchors({});
      setNotice({ error: false, message: `${label} path added to ${caseType}. Dated steps are in the deadline queue.` });
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not start this path. Try again.') }),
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
      requestAnimationFrame(() => headings.current.get(`inline:${step.path_key}`)?.focus());
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not delete this step. Try again.') }),
  });
  const busy = start.isPending || update.isPending || remove.isPending;
  const groups = casePathGroups(steps.data, caseId);
  const chosen = findImmigrationPath(choice)!;
  const preview = buildPathSteps(chosen, anchors);
  const alreadyStarted = groups.some(group => group.key === chosen.key);
  const editingStep = editing && steps.data?.find(step => step.id === editing.id);
  const complete = (step: PathStep, focus?: string) => update.mutate({ id: step.id, changes: { status: 'completed', completed_date: today },
    message: 'Step completed.', focus });

  const renderStep = (where: 'inline' | 'drawer', group: PathGroup) => (step: PathStep, index: number) => {
    const template = findImmigrationPath(step.path_key)?.steps.find(item => item.key === step.step_key);
    const windowOpens = step.due_date && template?.windowDays ? pathWindowOpens(step.due_date, template.windowDays) : null;
    const state = step.status === 'completed'
      ? `Completed${step.completed_date ? ` ${label(step.completed_date)}` : ''}` : step.status === 'skipped' ? 'Skipped'
        : step.due_date && step.due_date < today ? 'Overdue' : 'Open';
    const isNext = step === group.next;
    const key = `${where}:${step.id}`;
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
      <CardActions name={step.title} triggerRef={node => {
        if (node) triggers.current.set(key, node);
        else triggers.current.delete(key);
      }}>{close => <>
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
  const renderGroup = (where: 'inline' | 'drawer') => (group: PathGroup) => {
    const headingKey = `${where}:${group.key}`;
    const nextKey = `${headingKey}:next`;
    return <section key={group.key} className="immigration-case-path" aria-labelledby={`${fieldId}-${where}-${group.key}`}>
      <div className="immigration-path-progress">
        <h4 id={`${fieldId}-${where}-${group.key}`} tabIndex={-1} ref={node => {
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
          ref={node => {
            if (node) triggers.current.set(nextKey, node);
            else triggers.current.delete(nextKey);
          }}
          onClick={() => complete(group.next!, nextKey)}>Mark done</button>
      </div> : <p className="immigration-path-next" role="note">
        {group.skipped ? 'No open steps left. Restore a skipped step if you still need it.' : 'All steps complete.'}</p>}
      <details className="immigration-path-checklist" open>
        <summary>Path checklist ({group.steps.length} {group.steps.length === 1 ? 'step' : 'steps'})</summary>
        <ol className="immigration-path-steps" aria-label={`${group.label} steps`}>{group.steps.map(renderStep(where, group))}</ol>
      </details>
    </section>;
  };
  const notices = notice && (notice.error ? <ErrorMessage message={notice.message} onDismiss={() => setNotice(undefined)} />
    : <p role="status">{notice.message}</p>);

  return <>
    {groups.length > 0 && <div className="immigration-paths immigration-paths-inline">
      {groups.map(renderGroup('inline'))}
      <p className="immigration-path-note" role="note">{immigrationPathDisclaimer(groups.map(group => group.key))}</p>
      {notices}
    </div>}
    <DetailPanel title={`Paths for ${caseType}`} trigger={groups.length ? 'Manage paths' : 'Start a path'}
      triggerLabel={`${groups.length ? 'Manage paths' : 'Start a path'}: ${caseType}`} onOpen={() => setNotice(undefined)}>
      {() => <div className="immigration-paths">
        <p className="immigration-path-note" role="note">
          {immigrationPathDisclaimer([...groups.map(group => group.key), chosen.key])}</p>
        {notices}
        {steps.isError && <ErrorMessage message="Could not load path steps." onRetry={() => void steps.refetch()} retrying={steps.isFetching} />}
        {steps.isPending && <p>Loading path steps…</p>}
        {groups.map(renderGroup('drawer'))}
        {steps.isSuccess && <form className="immigration-path-start" aria-label="Start a path" onSubmit={event => {
          event.preventDefault();
          if (busy) return;
          if (alreadyStarted) {
            setNotice({ error: true, message: `This case already has the ${chosen.label} path. Edit its steps above instead of starting it again.` });
            return;
          }
          start.mutate({ path: chosen.key, label: chosen.label, steps: preview });
        }}>
          <h4>Start a path</h4>
          <fieldset className="immigration-case-step-fields" disabled={busy}>
            <label htmlFor={pathSelectId}>Path</label>
            <select id={pathSelectId} value={choice}
              onChange={event => { setChoice(event.target.value); setAnchors({}); setNotice(undefined); }}>
              {immigrationPaths.map(path => <option key={path.key} value={path.key}>
                {path.label}{groups.some(group => group.key === path.key) ? ' (already started)' : ''}
              </option>)}
            </select>
            <p className="deadline-meta">{chosen.summary}</p>
            {chosen.anchors.map(anchor => <label key={`${chosen.key}:${anchor.key}`}>{anchor.label} (optional)
              <input type="date" value={anchors[anchor.key] ?? ''}
                onChange={event => setAnchors(previous => ({ ...previous, [anchor.key]: event.target.value }))} />
            </label>)}
            <p className="deadline-meta">Dates fill in due dates where the template can compute them. Leave blank to add dates later.</p>
          </fieldset>
          <ol className="immigration-path-preview" aria-label={`${chosen.label} steps to add`}>
            {preview.map(step => <li key={step.step_key}>{step.title}
              {step.due_date && <> · due <time dateTime={step.due_date}>{label(step.due_date)}</time></>}</li>)}
          </ol>
          <button type="submit" className="btn-primary" disabled={busy}>Start {chosen.label} path</button>
        </form>}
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
