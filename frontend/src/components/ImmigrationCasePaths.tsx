import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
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

export const pathStepsKey = ['immigration-path-steps'];
const label = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const responseError = (error: unknown, fallback: string) => {
  const message = isAxiosError<{ error?: unknown }>(error) ? error.response?.data?.error : null;
  return typeof message === 'string' && message.trim() ? message : fallback;
};

export default function ImmigrationCasePaths({ caseId, caseType, today }: { caseId: string; caseType: string; today: string }) {
  const client = useQueryClient();
  const steps = useQuery<PathStep[]>({
    queryKey: pathStepsKey,
    queryFn: async () => (await api.get<PathStep[]>('/immigration-paths/steps')).data,
  });
  const fieldId = useId();
  const pathSelectId = `${fieldId}-path`;
  const [notice, setNotice] = useState<Notice>();
  const [editing, setEditing] = useState<string>();
  const [choice, setChoice] = useState(immigrationPaths[0].key);
  const [anchors, setAnchors] = useState<Record<string, string>>({});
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
    mutationFn: ({ id, changes }: { id: string; changes: StepChanges; message: string }) =>
      api.put(`/immigration-paths/steps/${id}`, changes),
    onMutate: () => setNotice(undefined),
    onSuccess: async (_response, { message }) => {
      await refresh();
      setEditing(undefined);
      setNotice({ error: false, message });
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not save this step. Try again.') }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/immigration-paths/steps/${id}`),
    onMutate: () => setNotice(undefined),
    onSuccess: async () => {
      await refresh();
      setNotice({ error: false, message: 'Step deleted. Its reminder was removed from the deadline queue.' });
    },
    onError: error => setNotice({ error: true, message: responseError(error, 'Could not delete this step. Try again.') }),
  });
  const busy = start.isPending || update.isPending || remove.isPending;
  const caseSteps = steps.data?.filter(step => step.case_id === caseId) ?? [];
  const groups = [...new Set(caseSteps.map(step => step.path_key))].map(key => ({
    key, label: findImmigrationPath(key)?.label ?? caseSteps.find(step => step.path_key === key)!.path_label,
    steps: caseSteps.filter(step => step.path_key === key).sort((a, b) => a.position - b.position),
  }));
  const chosen = findImmigrationPath(choice)!;
  const preview = buildPathSteps(chosen, anchors);
  const alreadyStarted = groups.some(group => group.key === chosen.key);

  const renderStep = (step: PathStep, index: number) => {
    const template = findImmigrationPath(step.path_key)?.steps.find(item => item.key === step.step_key);
    const windowOpens = step.due_date && template?.windowDays ? pathWindowOpens(step.due_date, template.windowDays) : null;
    const state = step.status === 'completed'
      ? `Completed${step.completed_date ? ` ${label(step.completed_date)}` : ''}` : step.status === 'skipped' ? 'Skipped'
        : step.due_date && step.due_date < today ? 'Overdue' : 'Open';
    if (editing === step.id) return <li key={step.id} className="immigration-path-step">
      <form className="immigration-path-edit" aria-label={`Edit step ${index + 1}`} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const text = (name: string) => String(data.get(name) ?? '').trim();
        if (!text('title')) return;
        update.mutate({ id: step.id, message: 'Step saved.', changes: {
          title: text('title'), due_date: text('due_date') || null,
          documents_needed: text('documents_needed'), follow_up: text('follow_up'),
        } });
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
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</button>
        </div>
      </form>
    </li>;
    return <li key={step.id} className="immigration-path-step" data-status={step.status}>
      <p><strong>{index + 1}. {step.title}</strong> · {state}{step.critical && step.status === 'open' && ' · Critical'}</p>
      {step.due_date ? <p className="deadline-meta">Due <time dateTime={step.due_date}>{label(step.due_date)}</time>
        {windowOpens && <> · Filing window opens <time dateTime={windowOpens}>{label(windowOpens)}</time></>}
        {step.status === 'open' && ' · In deadline queue'}</p>
        : step.status !== 'skipped' && <p className="deadline-meta">No due date set.</p>}
      {step.documents_needed && <p><span className="deadline-meta">Documents needed:</span> {step.documents_needed}</p>}
      {step.follow_up && <p><span className="deadline-meta">Follow-up:</span> {step.follow_up}</p>}
      <div className="daily-actions">
        {step.status !== 'skipped' && (step.status === 'completed'
          ? <button type="button" className="btn-secondary" disabled={busy} aria-label={`Reopen ${step.title}`}
            onClick={() => update.mutate({ id: step.id, changes: { status: 'open' }, message: 'Step reopened.' })}>Reopen</button>
          : <button type="button" className="btn-primary" disabled={busy} aria-label={`Mark complete: ${step.title}`}
            onClick={() => update.mutate({ id: step.id, changes: { status: 'completed', completed_date: today },
              message: 'Step completed.' })}>Mark complete</button>)}
        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Edit ${step.title}`}
          onClick={() => { setNotice(undefined); setEditing(step.id); }}>Edit</button>
        {step.status === 'skipped'
          ? <button type="button" className="btn-secondary" disabled={busy} aria-label={`Restore ${step.title}`}
            onClick={() => update.mutate({ id: step.id, changes: { status: 'open' }, message: 'Step restored without a due date.' })}>Restore</button>
          : <ConfirmButton className="btn-secondary" disabled={busy} aria-label={`Skip ${step.title}`}
            confirmationTitle={`Skip "${step.title}"?`} confirmLabel="Skip step"
            consequence={step.deadline_id ? 'The step stays in this path as skipped. Its reminder is removed from the deadline queue.'
              : 'The step stays in this path as skipped.'}
            onConfirm={() => update.mutate({ id: step.id, changes: { status: 'skipped' }, message: 'Step skipped.' })}>Skip</ConfirmButton>}
        <ConfirmButton className="btn-secondary" disabled={busy} aria-label={`Delete ${step.title}`}
          confirmationTitle={`Delete "${step.title}"?`} confirmLabel="Delete step"
          consequence="This removes the step and its reminder. This cannot be undone."
          onConfirm={() => remove.mutate(step.id)}>Delete</ConfirmButton>
      </div>
    </li>;
  };

  return <>
    {groups.map(group => {
      const done = group.steps.filter(step => step.status === 'completed').length;
      const skipped = group.steps.filter(step => step.status === 'skipped').length;
      return <p key={group.key} className="deadline-meta">{group.label} path: {done} of {group.steps.length} steps done
        {skipped > 0 && ` · ${skipped} skipped`}</p>;
    })}
    <DetailPanel title={`Paths for ${caseType}`} trigger={groups.length ? 'Path checklist' : 'Start a path'}
      triggerLabel={`${groups.length ? 'Path checklist' : 'Start a path'}: ${caseType}`} onOpen={() => setNotice(undefined)}>
      {() => <div className="immigration-paths">
        <p className="immigration-path-note" role="note">
          {immigrationPathDisclaimer([...groups.map(group => group.key), chosen.key])}</p>
        {notice && (notice.error ? <ErrorMessage message={notice.message} onDismiss={() => setNotice(undefined)} />
          : <p role="status">{notice.message}</p>)}
        {steps.isError && <ErrorMessage message="Could not load path steps." onRetry={() => void steps.refetch()} retrying={steps.isFetching} />}
        {steps.isPending && <p>Loading path steps…</p>}
        {groups.map(group => <section key={group.key} aria-label={`${group.label} steps`}>
          <h4>{group.label}</h4>
          <ol className="immigration-path-steps">{group.steps.map(renderStep)}</ol>
        </section>)}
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
  </>;
}
