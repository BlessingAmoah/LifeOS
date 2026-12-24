import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import api from '../services/api';
import ErrorMessage from './ErrorMessage';

const paths = { appointment: 'immigration-appointments', deadline: 'deadlines-reminders', document: 'document-checklist' };
type Kind = keyof typeof paths;

export default function ImmigrationCaseStepForm({ caseId, today, onSaved }: {
  caseId: string; today: string; onSaved: () => void;
}) {
  const client = useQueryClient();
  const [kind, setKind] = useState<Kind>('appointment');
  const [timed, setTimed] = useState(false);
  const save = useMutation({
    mutationFn: ({ kind, payload }: { kind: Kind; payload: Record<string, string | boolean | null> }) =>
      api.post(`/${paths[kind]}`, { ...payload, case_id: caseId }),
    onSuccess: async (_response, { kind }) => {
      await Promise.all([paths[kind], 'immigration-case-steps'].map(key => client.invalidateQueries({ queryKey: [key] })));
      onSaved();
    },
  });
  const responseError = isAxiosError<{ error?: string }>(save.error) ? save.error.response?.data?.error : undefined;
  return <form className="immigration-form" onSubmit={event => {
    event.preventDefault();
    if (save.isPending) return;
    const data = new FormData(event.currentTarget);
    const title = String(data.get('title') ?? '').trim();
    const notes = String(data.get('notes') ?? '').trim();
    const date = String(data.get('date') ?? '');
    if (!title) return;
    const payload: Record<string, string | boolean | null> = kind === 'appointment' ? {
      title, notes, appointment_date: date, appointment_time: String(data.get('time') ?? '') || null,
      time_zone: String(data.get('zone') ?? '').trim() || null, location: String(data.get('location') ?? ''), status: 'scheduled',
    } : kind === 'deadline' ? {
      title, notes, deadline_date: date, deadline_type: String(data.get('type') ?? '').trim() || 'Case deadline',
      is_critical: data.has('critical'),
    } : { document_name: title, notes, expiry_date: date || null, status: 'missing' };
    save.mutate({ kind, payload });
  }}>
    <fieldset className="immigration-case-step-fields" disabled={save.isPending}>
      <label>Step type <select value={kind} onChange={event => {
        setKind(event.target.value as Kind); setTimed(false); save.reset();
      }}>
        <option value="appointment">Appointment</option>
        <option value="deadline">Deadline</option>
        <option value="document">Checklist item</option>
      </select></label>
      <label>{kind === 'document' ? 'Document name' : 'Title'} <input name="title" required maxLength={160} pattern={'.*\\S.*'} /></label>
      <label key={kind}>{kind === 'appointment' ? 'Appointment date' : kind === 'deadline' ? 'Deadline date' : 'Document expiry (optional)'}
        <input name="date" type="date" required={kind !== 'document'} defaultValue={kind === 'document' ? '' : today} />
      </label>
      {kind === 'appointment' && <>
        <label>Time (optional) <input name="time" type="time" onChange={event => setTimed(!!event.target.value)} /></label>
        {timed && <label>Time zone (optional) <input name="zone" maxLength={80}
          defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone} /></label>}
        <label>Location (optional) <input name="location" maxLength={255} /></label>
      </>}
      {kind === 'deadline' && <>
        <label>Deadline type <input name="type" defaultValue="Case deadline" required maxLength={100} /></label>
        <label><input name="critical" type="checkbox" /> Critical deadline</label>
      </>}
      <label>Notes (optional) <textarea name="notes" maxLength={4000} /></label>
    </fieldset>
    {save.isError && <ErrorMessage message={responseError || 'Could not confirm the case step was saved. Check the case before trying again.'} />}
    <button type="submit" className="btn-primary" disabled={save.isPending}>Save and link to case</button>
  </form>;
}
