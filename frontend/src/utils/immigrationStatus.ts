import { daysFromReportingDate } from './reportingPeriod';

export type TimelineDates = {
  id: string;
  case_type: string;
  current_status: string;
  start_date: string;
  end_date: string | null;
};

export const statusExpirationWindow = 60;
export const statusDate = (date: string) => date.slice(0, 10);

export const pendingCaseStatuses = [
  'Filed', 'Pending', 'Under review', 'Waiting for decision', 'Waiting for documents',
  'Request for Evidence (RFE)', 'Response submitted', 'Appointment scheduled',
  'Biometrics scheduled', 'Biometrics completed', 'Interview scheduled', 'Interview completed',
  'Waiting on next step',
];
const pendingCaseStatusKeys = new Set(pendingCaseStatuses.map(status => status.toLowerCase()));

type ExpiringDocument = { id: string; expiry_date: string | null };
export type ImmigrationExpiration = {
  id: string;
  date: string;
  title: string;
  source: 'status' | 'documents' | 'uploads';
  recordId: string;
};

export function getImmigrationExpirations(timeline: readonly TimelineDates[], checklist: readonly (ExpiringDocument & {
  document_name: string; status: string; document_id?: string | null; uploaded_document_id?: string | null;
})[], uploads: readonly (ExpiringDocument & { file_name: string; linked_checklist_id?: string | null })[], today: string): ImmigrationExpiration[] {
  const linkedUploads = new Set(checklist.map(document => document.uploaded_document_id));
  const documentExpiration = (document: ExpiringDocument, title: string, source: 'documents' | 'uploads') => {
    if (!document.expiry_date) return [];
    const date = statusDate(document.expiry_date);
    const days = daysFromReportingDate(date, today);
    return days >= 0 && days <= statusExpirationWindow
      ? [{ id: `${source}-expiration-${document.id}`, date, title: `${title} expires`, source, recordId: document.id }] : [];
  };
  return [
    ...getImmigrationStatus(timeline, today).expirations.map(({ id, date, title, status }) =>
      ({ id, date, title, source: 'status' as const, recordId: status.id })),
    ...checklist.flatMap(document => document.status === 'missing' && !document.document_id && !document.uploaded_document_id
      ? [] : documentExpiration(document, document.document_name, 'documents')),
    ...uploads.flatMap(document => document.linked_checklist_id || linkedUploads.has(document.id)
      ? [] : documentExpiration(document, document.file_name, 'uploads')),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

export const expirationRecordKey = { status: 'status', documents: 'checklistItem', uploads: 'upload' } as const;

export function getImmigrationStatus<T extends TimelineDates>(timeline: readonly T[], today: string) {
  const active = timeline.filter(status => status.current_status.trim().toLowerCase() === 'active' &&
    statusDate(status.start_date) <= today && (!status.end_date || statusDate(status.end_date) >= today));
  const pending = timeline.filter(status => {
    const value = status.current_status.trim().toLowerCase();
    return pendingCaseStatusKeys.has(value) || /^(?:pending|in progress|under review|filed|submitted|received)\b/.test(value);
  });
  const expirations = active.flatMap(status => {
    if (!status.end_date) return [];
    const date = statusDate(status.end_date);
    const days = daysFromReportingDate(date, today);
    return days >= 0 && days <= statusExpirationWindow
      ? [{ id: `status-expiration-${status.id}`, date, title: `${status.case_type} status expires`, status }]
      : [];
  }).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return { active, pending, expirations };
}
