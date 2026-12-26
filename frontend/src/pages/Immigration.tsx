import { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { isAxiosError } from 'axios';
import GroupedViews from '../components/GroupedViews';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import CardActions from '../components/CardActions';
import ImmigrationAppointments from '../components/ImmigrationAppointments';
import { formatAppointmentTime, isUpcomingAppointment, useImmigrationAppointments } from '../hooks/useImmigrationAppointments';
import ImmigrationAttachment, { documentAttachmentKeys } from '../components/ImmigrationAttachment';
import ImmigrationCaseStepForm from '../components/ImmigrationCaseStepForm';
import ImmigrationDeadlineQueue, { type DeadlineQueueItem } from '../components/ImmigrationDeadlineQueue';
import ImmigrationStatusTimeline, { focusImmigrationStatus, type StatusRecord } from '../components/ImmigrationStatusTimeline';
import StoredDocumentPreview from '../components/StoredDocumentPreview';
import ImmigrationDocumentEditor from '../components/ImmigrationDocumentEditor';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import ConfirmationDialog from '../components/ConfirmationDialog';
import DetailPanel from '../components/DetailPanel';
import { expirationRecordKey, getImmigrationExpirations, getImmigrationStatus, pendingCaseStatuses, statusDate, type ImmigrationExpiration } from '../utils/immigrationStatus';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { isInHistoryYear } from '../utils/history';
import './Immigration.css';
import './DailyCheckIn.css';

interface StatusTimelineForm {
  case_type: string;
  current_status: string;
  start_date: string;
  end_date: string;
  notes: string;
}

const establishedCaseStatuses = ['Active', 'Approved', 'Denied', 'Withdrawn', 'Expired'];
const knownCaseStatuses = [...pendingCaseStatuses, ...establishedCaseStatuses];
const customStatusOption = 'custom';

interface DocumentChecklistForm {
  document_name: string;
  required_for_stage: string;
  status: 'missing' | 'uploaded' | 'submitted';
  expiry_date: string | null;
  approved: boolean;
  notes: string;
}

interface DeadlineForm {
  deadline_type: string;
  deadline_date: string;
  title: string;
  description: string;
  is_critical: boolean;
  notes: string;
}

interface CaseNoteForm {
  note_date: string;
  note_type: string;
  title: string;
  content: string;
  tags: string;
}

interface VisaMilestoneForm {
  milestone_type: string;
  milestone_date: string;
  title: string;
  description: string;
  status: 'pending' | 'completed' | 'cancelled';
  next_steps: string;
  notes: string;
}

interface StatusTimeline {
  id: string;
  case_type: string;
  current_status: string;
  start_date: string;
  end_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface DocumentChecklist {
  id: string;
  document_name: string;
  required_for_stage: string | null;
  status: 'missing' | 'uploaded' | 'submitted';
  expiry_date: string | null;
  approved: boolean;
  document_id: string | null;
  uploaded_document_id: string | null;
  attachment_name: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface Deadline {
  id: string;
  deadline_type: string;
  deadline_date: string;
  deadline_calendar_date?: string;
  title: string;
  description: string | null;
  is_critical: boolean;
  completed: boolean;
  completed_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface CaseNote {
  id: string;
  note_date: string;
  note_type: string | null;
  title: string | null;
  content: string;
  tags: string[];
  created_at: string;
  updated_at: string;
}

interface UploadedDocument {
  id: string;
  document_type: string;
  file_name: string;
  blob_url: string;
  access_url?: string;
  linked_stage: string | null;
  uploaded_date: string;
  expiry_date: string | null;
  linked_checklist_id?: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface VisaMilestone {
  id: string;
  milestone_type: string;
  milestone_date: string;
  title: string;
  description: string | null;
  status: 'pending' | 'completed' | 'cancelled';
  next_steps: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

const immigrationViews = [
  { id: 'deadlines', label: 'Deadlines' }, { id: 'appointments', label: 'Appointments' }, { id: 'dashboard', label: 'Overview' },
  { id: 'status', label: 'Status Timeline' }, { id: 'documents', label: 'Documents' },
  { id: 'notes', label: 'Case Notes' },
  { id: 'milestones', label: 'Milestones' },
] as const;
type ImmigrationView = typeof immigrationViews[number]['id'];
type MutationNotice = { error: boolean; message: string };
type CaseStepKind = 'appointment' | 'deadline' | 'document';
type CaseStep = { case_id: string; kind: CaseStepKind; record_id: string };
const deadlineDate = (deadline: Deadline) => deadline.deadline_calendar_date ?? deadline.deadline_date.slice(0, 10);
const calendarLabel = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const deadlineLabel = (deadline: Deadline) => calendarLabel(deadlineDate(deadline));
const documentFilters = [
  ['all', 'All items'], ['missing', 'Needs a file'], ['attached', 'Has a file'], ['submitted', 'Submitted'],
  ['approved', 'Approved'], ['expiring', 'Expiring within 60 days'],
] as const;
type DocumentFilter = typeof documentFilters[number][0];
const isAttached = (item: DocumentChecklist) => !!(item.document_id || item.uploaded_document_id);

const Immigration = () => {
  const year = useHistoryYear()?.year ?? null;
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightedDeadline = searchParams.get('deadline');
  const focusHighlighted = useCallback((element: HTMLElement | null) => element?.focus(), []);
  const requestedView = searchParams.get('view');
  const viewMode = requestedView === 'uploads' ? 'documents' : immigrationViews.find(view => view.id === requestedView)?.id ?? 'deadlines';
  const showNextUp = viewMode === 'dashboard';
  const appointments = useImmigrationAppointments(showNextUp);
  const viewSearch = (view: ImmigrationView | 'uploads', record?: { key: string; id: string }) => {
    const next = new URLSearchParams(searchParams);
    next.set('view', view);
    for (const key of ['deadline', 'appointment', 'queue', ...Object.values(expirationRecordKey)]) next.delete(key);
    if (record) next.set(record.key, record.id);
    return `?${next.toString()}`;
  };
  const setViewMode = (view: ImmigrationView) => setSearchParams(viewSearch(view));
  const [notices, setNotices] = useState<Partial<Record<ImmigrationView, MutationNotice>>>({});
  const [caseFilter, setCaseFilter] = useState<'all' | 'active' | 'pending'>('all');
  const setNotice = (view: ImmigrationView, notice?: MutationNotice) => {
    setNotices(previous => ({ ...previous, [view]: notice }));
  };
  const mutationFeedback = (view: ImmigrationView, fallback: string) => ({
    onMutate: () => { setNotice(view); },
    onError: (error: unknown) => {
      const message = isAxiosError<{ error?: unknown }>(error) ? error.response?.data?.error : null;
      setNotice(view, { error: true, message: typeof message === 'string' && message.trim() ? message : fallback });
    },
  });
  const [statusEditor, setStatusEditor] = useState<{ record?: StatusRecord; trigger: HTMLElement | null; expiry?: boolean }>();
  const statusDialog = useRef<HTMLDialogElement>(null);
  const [showDocumentForm, setShowDocumentForm] = useState(false);
  const [showDeadlineForm, setShowDeadlineForm] = useState(false);
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [documentFilter, setDocumentFilter] = useState<DocumentFilter>('all');
  const [documentSearch, setDocumentSearch] = useState({ checklist: '', private: '' });
  const userId = useAuthStore(auth => auth.user?.id);
  const documentLayoutKey = userId ? `lifeos-immigration-documents-layout:${userId}` : null;
  const [documentLayout, setDocumentLayout] = useState(() => readLocalWorkspace<string>(documentLayoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [attachItem, setAttachItem] = useState<string | null>(null);
  const { key: attachmentLocation } = useLocation();
  const locationRef = useRef(attachmentLocation);
  useEffect(() => { locationRef.current = attachmentLocation; }, [attachmentLocation]);
  useEffect(() => {
    setAttachItem(null);
    setShowDocumentForm(false);
    setShowUploadForm(false);
  }, [attachmentLocation]);
  const [showMilestoneForm, setShowMilestoneForm] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<DocumentChecklist | null>(null);
  const [selectedDeadline, setSelectedDeadline] = useState<Deadline | null>(null);
  const [selectedNote, setSelectedNote] = useState<CaseNote | null>(null);
  const [selectedMilestone, setSelectedMilestone] = useState<VisaMilestone | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const queryClient = useQueryClient();
  const uploadFormRef = useRef<HTMLFormElement>(null);
  const today = useLocalCalendarDate();

  // Queries
  const statusQuery = useQuery<StatusTimeline[]>({
    queryKey: ['status-timeline'],
    queryFn: () => api.get('/status-timeline').then(res => res.data),
    enabled: viewMode === 'status' || viewMode === 'dashboard' || viewMode === 'deadlines' || !!attachItem,
    refetchOnWindowFocus: !!attachItem,
  });
  const { data: statusTimeline, isPending: statusLoading, error: statusError } = statusQuery;

  const checklistQuery = useQuery<DocumentChecklist[]>({
    queryKey: ['document-checklist'],
    queryFn: () => api.get('/document-checklist').then(res => res.data),
    enabled: viewMode === 'documents' || viewMode === 'dashboard' || viewMode === 'deadlines',
  });
  const { data: documents, isPending: documentsLoading } = checklistQuery;

  const deadlinesQuery = useQuery<Deadline[]>({
    queryKey: ['deadlines-reminders'],
    queryFn: () => api.get('/deadlines-reminders').then(res => res.data),
    enabled: viewMode === 'deadlines' || viewMode === 'dashboard',
  });
  const { data: allDeadlines, isPending: deadlinesLoading } = deadlinesQuery;
  const caseSteps = useQuery<CaseStep[]>({
    queryKey: ['immigration-case-steps'],
    queryFn: async () => (await api.get<CaseStep[]>('/status-timeline/case-steps')).data,
    enabled: showNextUp || viewMode === 'deadlines' || viewMode === 'appointments' || !!attachItem,
    refetchOnWindowFocus: !!attachItem,
  });
  const sharedSteps = useMemo(() => {
    const casesByStep = new Map<string, Set<string>>();
    for (const step of caseSteps.data ?? []) {
      const key = `${step.kind}:${step.record_id}`;
      const cases = casesByStep.get(key) ?? new Set<string>();
      cases.add(step.case_id);
      casesByStep.set(key, cases);
    }
    return new Set([...casesByStep].filter(([, cases]) => cases.size > 1).map(([key]) => key));
  }, [caseSteps.data]);
  const [sharedEdit, setSharedEdit] = useState<{ location: string; cases: string[]; title: string; apply: () => void }>();
  useEffect(() => { setSharedEdit(undefined); }, [attachmentLocation]);
  const checkSharedEdit = useMutation({
    mutationFn: async ({ kind, id }: { kind: CaseStepKind; id: string }) => {
      const { data } = await caseSteps.refetch({ throwOnError: true });
      const ids = [...new Set(data?.filter(link => link.kind === kind && link.record_id === id).map(link => link.case_id))];
      if (ids.length < 2) return [];
      const { data: cases } = await statusQuery.refetch({ throwOnError: true });
      if (!cases || ids.some(id => !cases.some(item => item.id === id))) throw new Error('Case links changed.');
      return ids.map(id => cases.find(item => item.id === id)!.case_type);
    },
  });
  const confirmSharedEdit = (kind: CaseStepKind, id: string, title: string, apply: () => void) => {
    if (checkSharedEdit.isPending) return;
    setNotice(viewMode);
    checkSharedEdit.mutate({ kind, id }, {
      onSuccess: cases => {
        if (locationRef.current !== attachmentLocation) return;
        if (cases.length) setSharedEdit({ location: attachmentLocation, cases, title, apply });
        else apply();
      },
      onError: () => {
        if (locationRef.current === attachmentLocation) setNotice(viewMode, {
          error: true, message: 'Could not check which cases use this step. Try the action again.',
        });
      },
    });
  };
  const saveCaseStep = useMutation({
    mutationFn: ({ caseId, kind, id, linked }: { caseId: string; kind: CaseStepKind; id: string; linked: boolean }) =>
      api.put(`/status-timeline/${caseId}/case-steps/${kind}/${id}`, { linked }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['immigration-case-steps'] }),
    ...mutationFeedback('dashboard', 'Could not update the case links. Try again.'),
  });

  const notesQuery = useQuery<CaseNote[]>({
    queryKey: ['case-notes'],
    queryFn: () => api.get('/case-notes').then(res => res.data),
    enabled: viewMode === 'notes' || viewMode === 'dashboard',
  });
  const { data: caseNotes, isPending: notesLoading } = notesQuery;

  const uploadsQuery = useQuery<UploadedDocument[]>({
    queryKey: ['uploaded-documents'],
    queryFn: () => api.get('/uploaded-documents').then(res => res.data),
    enabled: viewMode === 'documents' || viewMode === 'dashboard' || viewMode === 'deadlines',
  });
  const { data: uploadedDocs, isPending: uploadsLoading } = uploadsQuery;

  const milestonesQuery = useQuery<VisaMilestone[]>({
    queryKey: ['visa-milestones'],
    queryFn: () => api.get('/visa-milestones').then(res => res.data),
    enabled: viewMode === 'milestones' || viewMode === 'dashboard',
  });
  const { data: milestones, isPending: milestonesLoading } = milestonesQuery;

  const readError = (query: typeof checklistQuery | typeof notesQuery | typeof uploadsQuery |
    typeof milestonesQuery | typeof statusQuery | typeof deadlinesQuery | typeof caseSteps | typeof appointments, label: string) => {
    if (!query.isError && !(query.isPending && query.failureCount > 0)) return null;
    const cached = query.dataUpdatedAt ? ` Last checked ${new Date(query.dataUpdatedAt).toLocaleString()}.` : '';
    const stale = query.data?.length ? ' Showing previously loaded records.' : '';
    return <ErrorMessage message={`Could not load ${label}.${cached}${stale}`}
      onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  };

  // Forms
  const { register: registerStatus, handleSubmit: handleStatusSubmit, reset: resetStatus, watch: watchStatus,
    formState: { errors: statusErrors } } = useForm<StatusTimelineForm & { custom_status: string }>({
    defaultValues: {
      case_type: '',
      current_status: '',
      custom_status: '',
      start_date: today,
      end_date: '',
      notes: '',
    },
  });
  const usesCustomStatus = watchStatus('current_status') === customStatusOption;
  const selectedStatus = statusEditor?.record;
  const statusEditorVisible = viewMode === 'status' && !!statusEditor;
  useEffect(() => {
    if (!statusEditorVisible) return;
    const dialog = statusDialog.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-status-initial]')?.focus();
    return () => { dialog?.close(); };
  }, [statusEditorVisible]);
  useEffect(() => {
    if (viewMode !== 'status') setStatusEditor(undefined);
  }, [viewMode]);
  const closeStatusEditor = () => {
    statusDialog.current?.close();
    setStatusEditor(undefined);
    if (statusEditor?.trigger?.isConnected && !statusEditor.trigger.matches(':disabled')) statusEditor.trigger.focus();
    else if (viewMode === 'status') focusImmigrationStatus(selectedStatus?.id);
  };

  const { register: registerDocument, handleSubmit: handleDocumentSubmit, reset: resetDocument, setValue: setDocumentValue } = useForm<DocumentChecklistForm>({
    defaultValues: {
      document_name: '',
      required_for_stage: '',
      status: 'missing',
      expiry_date: '',
      approved: false,
      notes: '',
    },
  });

  const { register: registerDeadline, handleSubmit: handleDeadlineSubmit, reset: resetDeadline, setValue: setDeadlineValue } = useForm<DeadlineForm>({
    defaultValues: {
      deadline_type: '',
      deadline_date: new Date().toISOString().split('T')[0],
      title: '',
      description: '',
      is_critical: false,
      notes: '',
    },
  });

  const { register: registerNote, handleSubmit: handleNoteSubmit, reset: resetNote, setValue: setNoteValue } = useForm<CaseNoteForm>({
    defaultValues: {
      note_date: new Date().toISOString().split('T')[0],
      note_type: '',
      title: '',
      content: '',
      tags: '',
    },
  });

  // Upload form uses native FormData, not react-hook-form
  const resetUpload = () => {
    if (uploadFormRef.current) {
      uploadFormRef.current.reset();
    }
  };

  const { register: registerMilestone, handleSubmit: handleMilestoneSubmit, reset: resetMilestone, setValue: setMilestoneValue } = useForm<VisaMilestoneForm>({
    defaultValues: {
      milestone_type: '',
      milestone_date: new Date().toISOString().split('T')[0],
      title: '',
      description: '',
      status: 'pending',
      next_steps: '',
      notes: '',
    },
  });

  // Mutations
  const createStatusMutation = useMutation({
    mutationFn: (data: StatusTimelineForm) => api.post('/status-timeline', data),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['status-timeline'] });
      closeStatusEditor();
      setNotice('status', { error: false, message: 'Status timeline entry added.' });
    },
    ...mutationFeedback('status', 'Failed to create status timeline entry'),
  });

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<StatusTimelineForm> }) => api.put(`/status-timeline/${id}`, data),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['status-timeline'] });
      closeStatusEditor();
      setNotice('status', { error: false, message: 'Status timeline entry updated.' });
    },
    ...mutationFeedback('status', 'Failed to update status timeline entry'),
  });

  const deleteStatusMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/status-timeline/${id}`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['status-timeline'] });
      if (viewMode === 'status' && document.activeElement === document.body) focusImmigrationStatus();
      setNotice('status', { error: false, message: 'Status timeline entry deleted.' });
    },
    ...mutationFeedback('status', 'Failed to delete status timeline entry'),
  });

  const createDocumentMutation = useMutation({
    mutationFn: (data: DocumentChecklistForm) => api.post('/document-checklist', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['document-checklist'] });
      resetDocument();
      setShowDocumentForm(false);
    },
    ...mutationFeedback('documents', 'Failed to create document checklist item'),
  });

  const updateDocumentMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<DocumentChecklistForm> }) => api.put(`/document-checklist/${id}`, data),
    onSuccess: () => {
      void Promise.all(documentAttachmentKeys.map(queryKey => queryClient.invalidateQueries({ queryKey })));
      resetDocument();
      setShowDocumentForm(false);
      setIsEditing(false);
      setSelectedDocument(null);
    },
    ...mutationFeedback('documents', 'Failed to update document checklist item'),
  });

  const deleteDocumentMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/document-checklist/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['document-checklist'] });
      setNotice('documents', { error: false, message: 'Document checklist item deleted.' });
    },
    ...mutationFeedback('documents', 'Failed to delete document checklist item'),
  });
  const unlink = useMutation({
    mutationFn: (id: string) => api.delete(`/document-checklist/${id}/attachment`),
    onSuccess: async () => {
      await Promise.all(documentAttachmentKeys.map(queryKey => queryClient.invalidateQueries({ queryKey })));
      setNotice('documents', { error: false, message: 'File unlinked, not deleted.' });
    },
    ...mutationFeedback('documents', 'Could not unlink the file.'),
  });

  const createDeadlineMutation = useMutation({
    mutationFn: (data: DeadlineForm) => api.post('/deadlines-reminders', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['deadlines-reminders'] });
      resetDeadline();
      setShowDeadlineForm(false);
    },
    ...mutationFeedback('deadlines', 'Failed to create deadline'),
  });

  const updateDeadlineMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<DeadlineForm & { completed?: boolean; completed_date?: string }> }) => api.put(`/deadlines-reminders/${id}`, data),
    onSuccess: (_, { data }) => {
      queryClient.invalidateQueries({ queryKey: ['deadlines-reminders'] });
      if (data.completed) {
        setNotice('deadlines', { error: false, message: 'Deadline completed. Find it under Completed.' });
        if (locationRef.current === attachmentLocation) document.getElementById('deadline-queue-title')?.focus();
        return;
      }
      resetDeadline();
      setShowDeadlineForm(false);
      setIsEditing(false);
      setSelectedDeadline(null);
    },
    ...mutationFeedback('deadlines', 'Failed to update deadline'),
  });

  const deleteDeadlineMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/deadlines-reminders/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['deadlines-reminders'] });
      setNotice('deadlines', { error: false, message: 'Deadline deleted.' });
    },
    ...mutationFeedback('deadlines', 'Failed to delete deadline'),
  });

  const createNoteMutation = useMutation({
    mutationFn: (data: CaseNoteForm) => {
      const tagsArray = data.tags ? data.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
      return api.post('/case-notes', {
        ...data,
        note_type: data.note_type || null,
        title: data.title || null,
        tags: tagsArray,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['case-notes'] });
      resetNote();
      setShowNoteForm(false);
    },
    ...mutationFeedback('notes', 'Failed to create case note'),
  });

  const updateNoteMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<CaseNoteForm> }) => {
      const payload: any = { ...data };
      if (data.tags) {
        payload.tags = data.tags.split(',').map(t => t.trim()).filter(Boolean);
      }
      return api.put(`/case-notes/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['case-notes'] });
      resetNote();
      setShowNoteForm(false);
      setIsEditing(false);
      setSelectedNote(null);
    },
    ...mutationFeedback('notes', 'Failed to update case note'),
  });

  const deleteNoteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/case-notes/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['case-notes'] });
      setNotice('notes', { error: false, message: 'Case note deleted.' });
    },
    ...mutationFeedback('notes', 'Failed to delete case note'),
  });

  const uploadDocumentMutation = useMutation({
    mutationFn: async (formData: FormData) => {
      const response = await api.post('/uploaded-documents', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['uploaded-documents'] });
      resetUpload();
      setShowUploadForm(false);
    },
    ...mutationFeedback('documents', 'Failed to upload document'),
  });

  const deleteUploadMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/uploaded-documents/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['uploaded-documents'] });
      setNotice('documents', { error: false, message: 'Uploaded document deleted.' });
    },
    ...mutationFeedback('documents', 'Failed to delete document'),
  });

  const createMilestoneMutation = useMutation({
    mutationFn: (data: VisaMilestoneForm) => api.post('/visa-milestones', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['visa-milestones'] });
      resetMilestone();
      setShowMilestoneForm(false);
    },
    ...mutationFeedback('milestones', 'Failed to create milestone'),
  });

  const updateMilestoneMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<VisaMilestoneForm> }) => api.put(`/visa-milestones/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['visa-milestones'] });
      resetMilestone();
      setShowMilestoneForm(false);
      setIsEditing(false);
      setSelectedMilestone(null);
    },
    ...mutationFeedback('milestones', 'Failed to update milestone'),
  });

  const deleteMilestoneMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/visa-milestones/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['visa-milestones'] });
      setNotice('milestones', { error: false, message: 'Milestone deleted.' });
    },
    ...mutationFeedback('milestones', 'Failed to delete milestone'),
  });

  // Handlers
  const handleEditStatus = (status: StatusRecord, trigger: HTMLElement | null = null, expiry = false) => {
    setNotice('status');
    setStatusEditor({ record: status, trigger, expiry });
    const knownStatus = knownCaseStatuses.includes(status.current_status);
    resetStatus({
      case_type: status.case_type,
      current_status: knownStatus ? status.current_status : customStatusOption,
      custom_status: knownStatus ? '' : status.current_status,
      start_date: statusDate(status.start_date),
      end_date: status.end_date ? statusDate(status.end_date) : '',
      notes: status.notes || '',
    });
  };
  const startStatus = (trigger: HTMLButtonElement) => {
    setNotice('status');
    resetStatus({ case_type: '', current_status: '', custom_status: '', start_date: today, end_date: '', notes: '' });
    setStatusEditor({ trigger });
  };

  const handleEditDocument = (doc: DocumentChecklist) => {
    setSelectedDocument(doc);
    setIsEditing(true);
    setShowDocumentForm(true);
    setDocumentValue('document_name', doc.document_name);
    setDocumentValue('required_for_stage', doc.required_for_stage || '');
    setDocumentValue('status', doc.status);
    setDocumentValue('expiry_date', doc.expiry_date ? statusDate(doc.expiry_date) : '');
    setDocumentValue('approved', !!doc.approved);
    setDocumentValue('notes', doc.notes || '');
  };

  const handleEditDeadline = (deadline: Deadline) => {
    setSelectedDeadline(deadline);
    setIsEditing(true);
    setShowDeadlineForm(true);
    setDeadlineValue('deadline_type', deadline.deadline_type);
    setDeadlineValue('deadline_date', deadlineDate(deadline));
    setDeadlineValue('title', deadline.title);
    setDeadlineValue('description', deadline.description || '');
    setDeadlineValue('is_critical', deadline.is_critical);
    setDeadlineValue('notes', deadline.notes || '');
  };

  const handleEditNote = (note: CaseNote) => {
    setSelectedNote(note);
    setIsEditing(true);
    setShowNoteForm(true);
    setNoteValue('note_date', note.note_date);
    setNoteValue('note_type', note.note_type || '');
    setNoteValue('title', note.title || '');
    setNoteValue('content', note.content);
    setNoteValue('tags', note.tags?.join(', ') || '');
  };

  const handleEditMilestone = (milestone: VisaMilestone) => {
    setSelectedMilestone(milestone);
    setIsEditing(true);
    setShowMilestoneForm(true);
    setMilestoneValue('milestone_type', milestone.milestone_type);
    setMilestoneValue('milestone_date', milestone.milestone_date);
    setMilestoneValue('title', milestone.title);
    setMilestoneValue('description', milestone.description || '');
    setMilestoneValue('status', milestone.status);
    setMilestoneValue('next_steps', milestone.next_steps || '');
    setMilestoneValue('notes', milestone.notes || '');
  };

  const onStatusSubmit = ({ custom_status, ...fields }: StatusTimelineForm & { custom_status: string }) => {
    const data = { ...fields, case_type: fields.case_type.trim(),
      current_status: fields.current_status === customStatusOption ? custom_status.trim() : fields.current_status };
    if (selectedStatus) {
      updateStatusMutation.mutate({ id: selectedStatus.id, data });
    } else {
      createStatusMutation.mutate(data);
    }
  };

  const onDocumentSubmit = (data: DocumentChecklistForm) => {
    const payload = { ...data, expiry_date: data.expiry_date || null };
    if (isEditing && selectedDocument) {
      updateDocumentMutation.mutate({ id: selectedDocument.id, data: payload });
    } else {
      createDocumentMutation.mutate(payload);
    }
  };

  const onDeadlineSubmit = (data: DeadlineForm) => {
    if (selectedDeadline) {
      updateDeadlineMutation.mutate({ id: selectedDeadline.id, data });
    } else {
      createDeadlineMutation.mutate(data);
    }
  };

  const onNoteSubmit = (data: CaseNoteForm) => {
    if (isEditing && selectedNote) {
      updateNoteMutation.mutate({ id: selectedNote.id, data });
    } else {
      createNoteMutation.mutate(data);
    }
  };

  const onUploadSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fileInput = e.currentTarget.querySelector('input[type="file"]') as HTMLInputElement;
    
    if (!fileInput?.files?.[0]) {
      setNotice('documents', { error: true, message: 'Please select a file to upload.' });
      return;
    }

    const form = e.currentTarget;
    const uploadData: any = {
      document_type: (form.querySelector('[name="document_type"]') as HTMLInputElement)?.value || '',
      linked_stage: (form.querySelector('[name="linked_stage"]') as HTMLInputElement)?.value || '',
      uploaded_date: (form.querySelector('[name="uploaded_date"]') as HTMLInputElement)?.value || new Date().toISOString().split('T')[0],
      expiry_date: (form.querySelector('[name="expiry_date"]') as HTMLInputElement)?.value || '',
      notes: (form.querySelector('[name="notes"]') as HTMLTextAreaElement)?.value || '',
    };

    const data = new FormData();
    data.append('file', fileInput.files[0]);
    Object.keys(uploadData).forEach(key => {
      if (uploadData[key]) {
        data.append(key, uploadData[key]);
      }
    });

    uploadDocumentMutation.mutate(data);
  };

  const onMilestoneSubmit = (data: VisaMilestoneForm) => {
    if (isEditing && selectedMilestone) {
      updateMilestoneMutation.mutate({ id: selectedMilestone.id, data });
    } else {
      createMilestoneMutation.mutate(data);
    }
  };

  const { active, pending } = getImmigrationStatus(statusTimeline ?? [], today);
  const expirations = getImmigrationExpirations(statusTimeline ?? [], documents ?? [], uploadedDocs ?? [], today);
  const highlightedChecklist = searchParams.get(expirationRecordKey.documents);
  const highlightedUpload = searchParams.get(expirationRecordKey.uploads);
  const visibleStatuses = statusTimeline?.filter(status =>
    active.some(item => item.id === status.id) || pending.some(item => item.id === status.id)
    || isInHistoryYear(year, status.start_date) || (status.end_date !== null && isInHistoryYear(year, status.end_date)));
  const visibleNotes = caseNotes?.filter(note => isInHistoryYear(year, note.note_date));
  const linkedUploads = new Set(documents?.map(doc => doc.uploaded_document_id));
  const visibleUploads = uploadedDocs?.filter(doc => !doc.linked_checklist_id && !linkedUploads.has(doc.id) &&
    (doc.id === highlightedUpload || isInHistoryYear(year, doc.uploaded_date)));
  const visibleMilestones = milestones?.filter(item => isInHistoryYear(year, item.milestone_date));
  const deadlineGroups = useMemo(() => {
    const ordered = [...(allDeadlines ?? [])].sort((a, b) => deadlineDate(a).localeCompare(deadlineDate(b)));
    return {
      upcoming: ordered.filter(deadline => !deadline.completed && deadlineDate(deadline) >= today),
      overdue: ordered.filter(deadline => !deadline.completed && deadlineDate(deadline) < today),
      completed: ordered.filter(deadline => deadline.completed
        && (isInHistoryYear(year, deadline.completed_date ?? deadlineDate(deadline))
          || (viewMode === 'deadlines' && deadline.id === highlightedDeadline)))
        .sort((a, b) => statusDate(b.completed_date ?? deadlineDate(b)).localeCompare(statusDate(a.completed_date ?? deadlineDate(a)))),
    };
  }, [allDeadlines, highlightedDeadline, today, viewMode, year]);
  const upcoming = [
    ...deadlineGroups.upcoming.map(deadline => ({
      source: 'manual' as const, id: `deadline-${deadline.id}`, date: deadlineDate(deadline), title: deadline.title,
      critical: deadline.is_critical, deadline,
    })),
    ...expirations.map(expiration => ({ ...expiration, critical: true })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  const nextCriticalDeadline = upcoming.find(deadline => deadline.critical);
  const nextDeadline = upcoming[0];
  const nextExpiration = upcoming.find(deadline => deadline.source !== 'manual');
  const nextAppointment = appointments.data?.find(item => isUpcomingAppointment(item, today));
  const expirationLink = ({ source, recordId }: ImmigrationExpiration) =>
    viewSearch(source === 'uploads' ? 'documents' : source, { key: expirationRecordKey[source], id: recordId });
  const deadlineLink = (deadline: typeof upcoming[number]) => deadline.source === 'manual'
    ? viewSearch('deadlines', { key: 'deadline', id: deadline.deadline.id })
    : expirationLink(deadline);
  const overdueEvents = deadlineGroups.overdue.slice(0, 3).map(deadline => ({
    id: `deadline-${deadline.id}`, date: deadlineDate(deadline), title: deadline.title,
    type: 'Deadline', urgency: deadline.is_critical ? 'Overdue · Critical' : 'Overdue', time: '',
    to: viewSearch('deadlines', { key: 'deadline', id: deadline.id }),
  }));
  const upcomingEvents = [
    ...[...new Set([nextDeadline, upcoming.find(item => item.source === 'manual'), nextCriticalDeadline, nextExpiration])].flatMap(deadline => deadline ? [{
      id: deadline.id, date: deadline.date, title: deadline.title, type: deadline.source === 'manual' ? 'Deadline' : deadline.source === 'status' ? 'Status expiration' : 'Document expiration',
      urgency: deadline.critical ? 'Critical' : '', time: '', to: deadlineLink(deadline),
    }] : []),
    ...(nextAppointment ? [{
      id: `appointment-${nextAppointment.id}`, date: nextAppointment.appointment_date, title: nextAppointment.title,
      type: 'Appointment', urgency: '', time: formatAppointmentTime(nextAppointment),
      to: viewSearch('appointments', { key: 'appointment', id: nextAppointment.id }),
    }] : []),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  const startDeadline = () => { setShowDeadlineForm(true); setIsEditing(false); setSelectedDeadline(null); resetDeadline(); };
  const recordActions = (record: { id: string }, name: string, title: string | null,
    mutation: { isPending: boolean; mutate: (id: string) => void },
    edit?: () => void, consequence = 'This cannot be undone.') => (
    <CardActions name={title || name}>{close => <>
      {edit && <button type="button" className="btn-secondary" disabled={mutation.isPending}
        onClick={() => { close(); edit(); }}>Edit</button>}
      <ConfirmButton className="btn-secondary" disabled={mutation.isPending}
        confirmationTitle={title ? `Delete ${name} "${title}"?` : `Delete this ${name}?`}
        consequence={consequence} confirmLabel={`Delete ${name}`} onConfirm={() => { close(); mutation.mutate(record.id); }}>
        Delete
      </ConfirmButton>
    </>}</CardActions>
  );
  const availableSteps = [
    ...(appointments.data ?? []).map(item => ({
      id: item.id, kind: 'appointment' as const, title: item.title, date: item.appointment_date,
      time: formatAppointmentTime(item), orderTime: item.appointment_time ?? '', open: isUpcomingAppointment(item, today),
      to: viewSearch('appointments', { key: 'appointment', id: item.id }),
    })),
    ...(allDeadlines ?? []).map(item => ({
      id: item.id, kind: 'deadline' as const, title: item.title, date: deadlineDate(item),
      time: '', orderTime: '', open: !item.completed, to: viewSearch('deadlines', { key: 'deadline', id: item.id }),
    })),
    ...(documents ?? []).map(item => ({
      id: item.id, kind: 'document' as const, title: item.document_name?.trim() || 'Checklist item', date: null,
      time: '', orderTime: '', open: !item.approved && item.status !== 'submitted',
      to: viewSearch('documents', { key: expirationRecordKey.documents, id: item.id }),
    })),
  ].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') ||
    a.orderTime.localeCompare(b.orderTime) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const renderOverviewCase = (status: StatusTimeline, isActive: boolean) => {
    const links = caseSteps.data?.filter(link => link.case_id === status.id) ?? [];
    const linked = availableSteps.filter(item => links.some(link => link.kind === item.kind && link.record_id === item.id));
    const choices = availableSteps.filter(item => item.open && !linked.includes(item));
    const next = linked.find(item => item.open);
    const loading = caseSteps.isPending || appointments.isPending || deadlinesLoading || documentsLoading;
    const loadFailed = caseSteps.isError || appointments.isError || deadlinesQuery.isError || checklistQuery.isError;
    return (
    <li className="immigration-overview-case" key={status.id}>
      <article aria-label={status.case_type}>
        <h3><Link to={viewSearch('status', { key: 'status', id: status.id })}>{status.case_type}</Link></h3>
        <p className="deadline-meta">{status.current_status}{isActive && (status.end_date
          ? ` · Valid through ${calendarLabel(statusDate(status.end_date))}` : ' · No end date recorded')}</p>
        {loadFailed ? <p>Case next steps unavailable.</p> : loading ? <p>Loading case next steps…</p>
          : next ? <p>Next {next.kind}: <Link to={next.to}>{next.title}</Link>
            {next.date && ` · ${calendarLabel(next.date)}`}{next.time && ` · ${next.time}`}</p>
            : <p>No open steps linked to this case.</p>}
        <div className="daily-actions">
        {!loading && !loadFailed && <DetailPanel title={`Steps for ${status.case_type}`} trigger="Manage steps"
          triggerLabel={`Manage steps: ${status.case_type}`}>{close => <div className="immigration-case-steps">
          <h4 tabIndex={-1}>Linked steps</h4>
          {saveCaseStep.variables?.caseId === status.id && notices.dashboard?.error &&
            <ErrorMessage message={notices.dashboard.message} onDismiss={() => setNotice('dashboard')} />}
          {saveCaseStep.variables?.caseId === status.id && saveCaseStep.isSuccess && <p role="status">
            {saveCaseStep.variables.linked ? 'Step linked to this case.' : 'Step unlinked from this case only.'}
          </p>}
          {!linked.length && <p>No steps linked to this case.</p>}
          <DetailPanel title={`New step for ${status.case_type}`} trigger="Add case step">
            {closeForm => <ImmigrationCaseStepForm caseId={status.id} today={today} onSaved={closeForm} />}
          </DetailPanel>
          {linked.map(item => {
            const otherCases = statusTimeline?.filter(other => other.id !== status.id && caseSteps.data?.some(link =>
              link.case_id === other.id && link.kind === item.kind && link.record_id === item.id)) ?? [];
            return <div key={`${item.kind}:${item.id}`} className="immigration-linked-step">
              <p><Link to={item.to} onClick={close}>{item.title}</Link> · {item.kind}
                {item.date && <> · <time dateTime={item.date}>{calendarLabel(item.date)}</time></>}
                {item.time && ` · ${item.time}`}{!item.open && ' · Not upcoming'}
              </p>
              {!!otherCases.length && <>
                <p className="deadline-meta">Also linked to:</p>
                <ul aria-label={`Other cases linked to ${item.title}`}>{otherCases.map(other => <li key={other.id}>
                  <Link to={viewSearch('status', { key: 'status', id: other.id })} onClick={close}>{other.case_type}</Link>
                </li>)}</ul>
              </>}
              <ConfirmButton className="btn-secondary" aria-label={`Unlink ${item.title} from ${status.case_type}`}
                disabled={saveCaseStep.isPending} confirmationTitle={`Unlink ${item.title}?`}
                consequence="This removes the link from this case only. The original record and other case links stay intact."
                confirmLabel="Unlink" onConfirm={() => {
                  document.activeElement?.closest('.immigration-case-steps')?.querySelector('h4')?.focus();
                  saveCaseStep.mutate({ caseId: status.id, kind: item.kind, id: item.id, linked: false });
                }}>Unlink</ConfirmButton>
            </div>;
          })}
          {choices.length ? <form onSubmit={event => {
            event.preventDefault();
            const chosen = new FormData(event.currentTarget).get('step');
            const item = choices.find(choice => `${choice.kind}:${choice.id}` === chosen);
            if (item) saveCaseStep.mutate({ caseId: status.id, kind: item.kind, id: item.id, linked: true });
          }}>
            <label>Existing step <select name="step" defaultValue="" required disabled={saveCaseStep.isPending}>
              <option value="" disabled>Choose an appointment, deadline or document</option>
              {choices.map(item => <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>
                {item.title} · {item.kind}{item.date && ` · ${calendarLabel(item.date)}`}{item.time && ` · ${item.time}`}
              </option>)}
            </select></label>
            <button type="submit" className="btn-secondary" disabled={saveCaseStep.isPending}>Link to this case</button>
          </form> : <p>No other open steps to link.</p>}
        </div>}</DetailPanel>}
        <CardActions name={status.case_type}>{close => (
        <button type="button" className="btn-secondary" onClick={() => {
          close();
          handleEditStatus(status);
          setSearchParams(viewSearch('status', { key: 'status', id: status.id }));
        }}>Edit case</button>
        )}</CardActions>
        </div>
      </article>
    </li>
    );
  };

  const renderExpiration = (expiration: ImmigrationExpiration) => {
    const { id, date, title, source, recordId } = expiration;
    const status = source === 'status' ? statusTimeline?.find(item => item.id === recordId) : undefined;
    const sourceLabel = source === 'status' ? 'Status expiration' : source === 'documents' ? 'Checklist expiration' : 'Upload expiration';
    return (
    <article key={id} className="deadline-card critical">
      <header className="deadline-header">
        <div><h3>{title}</h3>
          <p className="deadline-meta">{sourceLabel} · <time dateTime={date}>{date === today ? 'Today' : calendarLabel(date)}</time></p>
        </div>
        <span className="deadline-critical-label">Critical</span>
      </header>
      <div className="daily-actions deadline-actions">
        <Link className="btn-secondary" to={expirationLink(expiration)}>{source === 'status' ? 'View source status' : 'View source document'}</Link>
        {status && <CardActions name={expiration.title}>{close => <button type="button" className="btn-secondary"
          onClick={() => { close(); handleEditStatus(status, null, true); setSearchParams(expirationLink(expiration)); }}>Edit source status</button>}</CardActions>}
      </div>
    </article>
    );
  };

  const renderDeadline = (deadline: Deadline) => (
    <article key={deadline.id} className={`deadline-card ${deadline.is_critical ? 'critical' : ''} ${deadline.completed ? 'completed' : deadlineDate(deadline) < today ? 'overdue' : ''}`}
      data-highlighted={deadline.id === highlightedDeadline || undefined}
      tabIndex={deadline.id === highlightedDeadline ? -1 : undefined}
      ref={deadline.id === highlightedDeadline ? focusHighlighted : undefined}>
      <header className="deadline-header">
        <div>
          <h3>{deadline.title}</h3>
          <p className="deadline-meta">Manual deadline · {deadline.deadline_type} · <time dateTime={deadlineDate(deadline)}>
            {!deadline.completed && deadlineDate(deadline) === today ? 'Today' : deadlineLabel(deadline)}
          </time></p>
          {deadline.completed_date && deadline.completed && <p className="deadline-meta">
            Completed <time dateTime={statusDate(deadline.completed_date)}>{calendarLabel(statusDate(deadline.completed_date))}</time>
          </p>}
        </div>
        <div className="deadline-badges">
          {deadline.is_critical && <span className="deadline-critical-label">Critical</span>}
          {sharedSteps.has(`deadline:${deadline.id}`) && <span className="deadline-shared-label">Shared step</span>}
        </div>
      </header>
      {deadline.description && <p>{deadline.description}</p>}
      {deadline.notes && <p className="deadline-meta">{deadline.notes}</p>}
      <div className="daily-actions deadline-actions">
        {!deadline.completed && <button type="button" className="btn-secondary" disabled={updateDeadlineMutation.isPending || checkSharedEdit.isPending}
          onClick={() => confirmSharedEdit('deadline', deadline.id, deadline.title,
            () => updateDeadlineMutation.mutate({ id: deadline.id, data: { completed: true, completed_date: today } }))}>Mark complete</button>}
        {recordActions(deadline, 'deadline', deadline.title, deleteDeadlineMutation,
          () => confirmSharedEdit('deadline', deadline.id, deadline.title, () => handleEditDeadline(deadline)), 'This also removes its reminder.')}
      </div>
    </article>
  );
  const manualQueueItem = (deadline: Deadline, status: DeadlineQueueItem['status']): DeadlineQueueItem => ({
    date: deadlineDate(deadline), status, source: 'manual', critical: deadline.is_critical,
    searchText: `${deadline.title} ${deadline.deadline_type}`, content: renderDeadline(deadline),
  });
  const queueItems = viewMode === 'deadlines' ? [
    ...deadlineGroups.overdue.map(item => manualQueueItem(item, 'overdue')),
    ...upcoming.map((item): DeadlineQueueItem => item.source === 'manual' ? manualQueueItem(item.deadline, 'upcoming') : ({
      date: item.date, status: 'upcoming', source: item.source, critical: true, searchText: item.title, content: renderExpiration(item),
    })),
    ...deadlineGroups.completed.map(item => manualQueueItem(item, 'completed')),
  ] : [];

  const attachedDocuments = documents?.filter(isAttached).length ?? 0;
  const submittedDocuments = documents?.filter(doc => doc.status === 'submitted').length ?? 0;
  const approvedDocuments = documents?.filter(doc => doc.approved).length ?? 0;
  const highlightedItem = highlightedChecklist ?? documents?.find(doc => highlightedUpload && doc.uploaded_document_id === highlightedUpload)?.id;
  const privateDocumentView = !highlightedItem && (requestedView === 'uploads' || !!highlightedUpload);
  const documentSection = privateDocumentView ? 'private' : 'checklist';
  const documentKeyword = documentSearch[documentSection].trim().toLowerCase();
  const expiringChecklist = new Set(expirations.filter(item => item.source === 'documents').map(item => item.recordId));
  const matchesDocumentScope = (doc: DocumentChecklist) => {
    if (documentFilter === 'missing') return !isAttached(doc);
    if (documentFilter === 'attached') return isAttached(doc);
    if (documentFilter === 'submitted') return doc.status === 'submitted';
    if (documentFilter === 'approved') return doc.approved;
    if (documentFilter === 'expiring') return expiringChecklist.has(doc.id);
    return true;
  };
  const privateFilesById = new Map(uploadedDocs?.map(doc => [doc.id, doc]));
  const shownChecklist = (documents ?? []).filter(doc => {
    if (doc.id === highlightedItem || doc.id === attachItem) return true;
    const fileName = doc.attachment_name ?? (doc.uploaded_document_id ? privateFilesById.get(doc.uploaded_document_id)?.file_name : '');
    return matchesDocumentScope(doc) &&
      `${doc.document_name} ${doc.required_for_stage ?? ''} ${fileName ?? ''}`.toLowerCase().includes(documentKeyword);
  });
  const shownPrivateFiles = (visibleUploads ?? []).filter(doc => doc.id === highlightedUpload ||
    `${doc.file_name} ${doc.document_type} ${doc.linked_stage ?? ''}`.toLowerCase().includes(documentKeyword));
  const checklistReady = checklistQuery.isSuccess && !checklistQuery.failureCount;
  const uploadsReady = uploadsQuery.isSuccess && !uploadsQuery.failureCount;
  const documentPreview = (id: string, name: string, source: 'documents' | 'uploaded-documents') => (
    <DetailPanel title={name} trigger="Preview file" triggerLabel={`Preview file: ${name}`}>
      {() => <>
        <p className="deadline-meta">{source === 'documents' ? 'Documents library' : 'Private to Immigration'}</p>
        <StoredDocumentPreview id={id} name={name} source={source} />
      </>}
    </DetailPanel>
  );
  const startChecklistItem = () => { setShowDocumentForm(true); setIsEditing(false); setSelectedDocument(null); resetDocument(); };
  const startPrivateUpload = () => { setShowUploadForm(true); resetUpload(); };
  const closeChecklistEditor = () => { setShowDocumentForm(false); setIsEditing(false); setSelectedDocument(null); resetDocument(); setNotice('documents'); };
  const closePrivateUpload = () => { setShowUploadForm(false); resetUpload(); setNotice('documents'); };
  const savingChecklist = createDocumentMutation.isPending || updateDocumentMutation.isPending;
  const documentEditorOpen = viewMode === 'documents' && (privateDocumentView ? showUploadForm : showDocumentForm);

  const overviewCases = showNextUp ? [
    ...(caseFilter === 'pending' ? [] : active.map(status => renderOverviewCase(status, true))),
    ...(caseFilter === 'active' ? [] : pending.map(status => renderOverviewCase(status, false))),
  ] : [];
  const overdueQueue = searchParams.get('queue') === 'overdue';
  const renderOverviewEvents = (events: typeof upcomingEvents, overdue = false) => (
    <ol className="dashboard-card-list immigration-event-list" role="list">
      {events.map(event => <li key={event.id} className={overdue ? 'immigration-overview-overdue' : undefined}>
        <Link to={event.to}>{event.title}</Link>
        <p>{event.type} · <time dateTime={event.date}>{calendarLabel(event.date)}</time>
          {event.time && ` · ${event.time}`}{event.urgency && <> · <strong>{event.urgency}</strong></>}</p>
      </li>)}
    </ol>
  );
  const recentNotes = visibleNotes?.slice(0, 3) ?? [];
  const notice = notices[viewMode];
  const savingStatus = createStatusMutation.isPending || updateStatusMutation.isPending;
  const cancelStatusEditor = () => {
    if (savingStatus) return;
    setNotice('status');
    closeStatusEditor();
  };
  const highlightedStatusId = searchParams.get('status');

  return (
    <div className="immigration">
      <div className="page-header">
        <div><h1>Immigration</h1>
          {viewMode === 'deadlines' && <p className="deadline-meta">See what needs attention and where each due date comes from.</p>}
          {showNextUp && <p className="deadline-meta">See what needs attention and what’s next for each case.</p>}
        </div>
        {showNextUp && <div className="daily-actions">
          <Link className="btn-primary" to={viewSearch('deadlines')}>View deadlines</Link>
          <Link className="btn-secondary" to={viewSearch('appointments')}>View appointments</Link>
        </div>}
        {viewMode === 'deadlines' && !deadlinesQuery.isError && !deadlinesQuery.failureCount &&
          <button type="button" onClick={startDeadline} className="btn-primary deadline-add">Add deadline</button>}
      </div>
      {checkSharedEdit.isPending && <p role="status">Checking linked cases…</p>}
      {sharedEdit?.location === attachmentLocation && <ConfirmationDialog title={`Continue with ${sharedEdit.title}?`}
        consequence={`This is one shared step. Changes affect these cases: ${sharedEdit.cases.join('; ')}.`}
        confirmLabel="Continue" onCancel={() => setSharedEdit(undefined)}
        onConfirm={() => { setSharedEdit(undefined); sharedEdit.apply(); }} />}
      <GroupedViews label="Immigration views" groups={[{ label: 'Immigration', items: immigrationViews }]}
        active={viewMode} onChange={setViewMode} primary={['dashboard', 'deadlines', 'appointments']} />
      <div className="daily-actions">
          {viewMode === 'notes' && !!visibleNotes?.length && !notesQuery.isError && !notesQuery.failureCount && <button onClick={() => { setShowNoteForm(true); setIsEditing(false); setSelectedNote(null); resetNote(); }} className="btn-primary">+ Add Note</button>}
          {viewMode === 'milestones' && !!visibleMilestones?.length && !milestonesQuery.isError && !milestonesQuery.failureCount && <button onClick={() => { setShowMilestoneForm(true); setIsEditing(false); setSelectedMilestone(null); resetMilestone(); }} className="btn-primary">+ Add Milestone</button>}
      </div>

      {!showNextUp && !statusEditorVisible && !documentEditorOpen && notice && (notice.error
        ? <ErrorMessage message={notice.message} onDismiss={() => setNotice(viewMode)} />
        : <p role="status">{notice.message}</p>)}
      {viewMode === 'appointments' && <ImmigrationAppointments key={searchParams.get('appointment') ?? 'appointments'}
        today={today} highlightedId={searchParams.get('appointment')}
        sharedIds={new Set([...sharedSteps].filter(key => key.startsWith('appointment:')).map(key => key.slice('appointment:'.length)))}
        beforeEdit={(id, title, edit) => confirmSharedEdit('appointment', id, title, edit)} />}

      {showNextUp && (
        <div className="immigration-dashboard">
          <div className="immigration-overview-columns">
            <section className="dashboard-section" aria-labelledby="immigration-attention">
              <h2 id="immigration-attention">Needs attention</h2>
              {!!deadlineGroups.overdue.length && <section aria-labelledby="immigration-overdue">
                <h3 id="immigration-overdue">Overdue ({deadlineGroups.overdue.length})</h3>
                {renderOverviewEvents(overdueEvents, true)}
                {deadlineGroups.overdue.length > 3 && <Link to={viewSearch('deadlines', { key: 'queue', id: 'overdue' })}>See all overdue deadlines</Link>}
              </section>}
              <section aria-labelledby="immigration-coming-up">
                <h3 id="immigration-coming-up">Coming up</h3>
                {upcomingEvents.length > 0 && renderOverviewEvents(upcomingEvents)}
                {[deadlinesQuery, statusQuery, checklistQuery, uploadsQuery, appointments].every(query =>
                  query.isSuccess && !query.failureCount) && !upcomingEvents.length &&
                  <p>No upcoming appointments, deadlines or expirations.</p>}
              </section>
              {readError(deadlinesQuery, 'manual deadlines')}
              {readError(statusQuery, 'status expirations')}
              {readError(checklistQuery, 'checklist expirations')}
              {readError(uploadsQuery, 'uploaded document expirations')}
              {readError(appointments, 'appointments')}
              {(deadlinesLoading || statusLoading || documentsLoading || uploadsLoading || appointments.isPending) && <LoadingSpinner size="small" />}
            </section>
            <section className="dashboard-section" aria-labelledby="immigration-overview-documents">
              <h2 id="immigration-overview-documents">Document checklist</h2>
              {readError(checklistQuery, 'the document checklist')}
              {documentsLoading && !checklistQuery.failureCount ? <LoadingSpinner size="small" /> : documents?.length ? <>
                <p id="immigration-attachment-count"><strong>{attachedDocuments} of {documents.length} files attached</strong></p>
                <progress value={attachedDocuments} max={documents.length} aria-labelledby="immigration-attachment-count" />
                <p>{submittedDocuments} submitted · {approvedDocuments} approved</p>
                <p className="deadline-meta">An attached file is not necessarily submitted or approved.</p>
              </> : checklistQuery.isSuccess && !checklistQuery.failureCount && <p>No documents in checklist yet</p>}
              <Link className="btn-secondary" to={viewSearch('documents')}>Open document tracker</Link>
            </section>
          </div>

          <section className="dashboard-section" aria-labelledby="immigration-overview">
            <div className="immigration-overview-bar">
              <h2 id="immigration-overview">Cases and status</h2>
              <Link className="btn-secondary" to={viewSearch('status')}>Open Status Timeline</Link>
            </div>
            <div className="daily-actions immigration-case-filters" role="group" aria-label="Case filter">
              {([['all', 'All open cases'], ['active', 'Active status'], ['pending', 'Pending cases']] as const).map(([id, label]) =>
                <button key={id} type="button" className={caseFilter === id ? 'btn-primary' : 'btn-secondary'}
                  aria-pressed={caseFilter === id} onClick={() => setCaseFilter(id)}>{label}</button>)}
            </div>
            {readError(statusQuery, 'active statuses and pending cases')}
            {readError(caseSteps, 'case step links')}
            {statusLoading && !statusQuery.failureCount && <LoadingSpinner message="Loading status and cases..." size="small" />}
            {overviewCases.length > 0 ? <ul className="immigration-status-summary" role="list">{overviewCases}</ul>
              : statusQuery.isSuccess && !statusQuery.failureCount && <p>{caseFilter === 'active' ? 'No active status recorded.'
                : caseFilter === 'pending' ? 'No pending cases recorded.' : 'No active statuses or pending cases recorded.'}</p>}
          </section>

          <section className="dashboard-section" aria-labelledby="immigration-case-details">
            <h2 id="immigration-case-details">Case details</h2>
            <p className="deadline-meta">Recent activity stays one click away.</p>
            <div className="daily-actions">
            <DetailPanel title="Recent case notes" trigger="Recent case notes">{close => <>
              {readError(notesQuery, 'case notes')}
              {notesLoading && <LoadingSpinner size="small" />}
              {recentNotes.length > 0 ? <ul className="dashboard-card-list" role="list">
                {recentNotes.map(note => <li key={note.id}>
                  <strong>{note.title || 'Case note'}</strong> · {calendarLabel(statusDate(note.note_date))}
                  <p className="immigration-note-preview">{note.content.length > 180 ? `${note.content.slice(0, 180).trimEnd()}…` : note.content}</p>
                </li>)}
              </ul> : notesQuery.isSuccess && <p>No case notes yet for this view.</p>}
              <Link to={viewSearch('notes')} onClick={close}>Open all case notes</Link>
            </>}</DetailPanel>
            <DetailPanel title="Recent milestones" trigger="Recent milestones">{close => <>
              {readError(milestonesQuery, 'milestones')}
              {milestonesLoading && <LoadingSpinner size="small" />}
              {visibleMilestones?.length ? <ul className="dashboard-card-list" role="list">
                {visibleMilestones.slice(0, 3).map(item => <li key={item.id}>
                  <strong>{item.title}</strong> · {calendarLabel(statusDate(item.milestone_date))} · {item.status}
                  {item.description && <p className="immigration-note-preview">{item.description.length > 180 ?
                    `${item.description.slice(0, 180).trimEnd()}…` : item.description}</p>}
                </li>)}
              </ul> : milestonesQuery.isSuccess && <p>No milestones recorded for this view.</p>}
              <Link to={viewSearch('milestones')} onClick={close}>Open all milestones</Link>
            </>}</DetailPanel>
            <DetailPanel title="Uploaded documents" trigger="Uploaded documents">{close => <>
              {readError(uploadsQuery, 'uploaded documents')}
              {uploadsLoading && <LoadingSpinner size="small" />}
              {visibleUploads?.length ? <ul className="dashboard-card-list" role="list">
                {visibleUploads.slice(0, 5).map(doc => <li key={doc.id}>
                  {doc.access_url ? <a href={doc.access_url} target="_blank" rel="noopener noreferrer">{doc.file_name} (opens in a new tab)</a> : doc.file_name}
                  {doc.linked_stage && ` · ${doc.linked_stage}`}
                </li>)}
              </ul> : uploadsQuery.isSuccess && <p>No uploaded documents for this view.</p>}
              <Link to={viewSearch('uploads')} onClick={close}>Open private files</Link>
            </>}</DetailPanel>
            <DetailPanel title="Status history" trigger="Status history">{close => <>
              {readError(statusQuery, 'status history')}
              {statusLoading && <LoadingSpinner size="small" />}
              {visibleStatuses?.length ? <ul className="dashboard-card-list" role="list">
                {visibleStatuses.slice(0, 5).map(status => <li key={status.id}>
                  <Link to={viewSearch('status', { key: 'status', id: status.id })} onClick={close}>{status.case_type}</Link>
                  {' · '}{status.current_status} · {calendarLabel(statusDate(status.start_date))}
                  {status.end_date && ` to ${calendarLabel(statusDate(status.end_date))}`}
                </li>)}
              </ul> : !statusLoading && !statusError && <p>No status records for this view.</p>}
              <Link to={viewSearch('status')} onClick={close}>Open Status Timeline</Link>
            </>}</DetailPanel>
            </div>
          </section>
        </div>
      )}

      {/* Status Timeline View */}
      {viewMode === 'status' && (
        <>
          <ImmigrationStatusTimeline key={highlightedStatusId ?? 'status'}
            records={statusTimeline ?? []} today={today} year={year} highlightedId={highlightedStatusId}
            loading={statusLoading && !statusQuery.failureCount} ready={statusQuery.isSuccess && !statusQuery.failureCount}
            error={readError(statusQuery, 'status history')} calendarLabel={calendarLabel} add={startStatus} edit={handleEditStatus}
            remove={deleteStatusMutation.mutate} deleting={deleteStatusMutation.isPending} />
          {statusEditorVisible && (
            <dialog ref={statusDialog} className="detail-panel detail-panel-centered status-timeline-editor" aria-labelledby="status-editor-title"
              onCancel={event => { event.preventDefault(); cancelStatusEditor(); }}>
              <header className="detail-panel-heading">
                <h3 id="status-editor-title">{selectedStatus ? `Edit ${selectedStatus.case_type}` : 'Add status'}</h3>
              </header>
              <form onSubmit={handleStatusSubmit(onStatusSubmit)} className="detail-panel-content">
              {notice?.error && <ErrorMessage message={notice.message} onDismiss={() => setNotice('status')} />}
              <div className="status-form-grid">
                <div className="form-group">
                  <label htmlFor="immigration-case-type">Case type *</label>
                  <input id="immigration-case-type" data-status-initial={!selectedStatus || undefined} type="text"
                    required aria-invalid={!!statusErrors.case_type} aria-describedby={statusErrors.case_type ? 'immigration-case-type-error' : undefined}
                    {...registerStatus('case_type', { validate: value => !!value.trim() || 'Enter a case type.' })} placeholder="e.g., F-1, OPT, H-1B" />
                  {statusErrors.case_type && <p id="immigration-case-type-error" role="alert">{statusErrors.case_type.message}</p>}
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-case-status">Case status *</label>
                  <select id="immigration-case-status" data-status-initial={!!selectedStatus && !statusEditor?.expiry || undefined}
                    required {...registerStatus('current_status', { required: true })}>
                    <option value="">Select status</option>
                    <optgroup label="Case in progress">
                      {pendingCaseStatuses.map(status => <option key={status}>{status}</option>)}
                    </optgroup>
                    <optgroup label="Status and outcomes">
                      {establishedCaseStatuses.map(status => <option key={status}>{status}</option>)}
                    </optgroup>
                    <option value={customStatusOption}>Other (enter status)</option>
                  </select>
                  {usesCustomStatus && <>
                    <label htmlFor="immigration-custom-status">Custom status *</label>
                    <input id="immigration-custom-status" required maxLength={255}
                      aria-invalid={!!statusErrors.custom_status}
                      aria-describedby={statusErrors.custom_status ? 'immigration-custom-status-error' : undefined}
                      {...registerStatus('custom_status', {
                        validate: (value, form) => form.current_status !== customStatusOption || !!value.trim() || 'Enter a custom status.',
                      })} />
                    {statusErrors.custom_status && <p id="immigration-custom-status-error" role="alert">{statusErrors.custom_status.message}</p>}
                  </>}
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-status-start">Start date *</label>
                  <input id="immigration-status-start" type="date" required {...registerStatus('start_date', { required: true })} />
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-status-end">End date</label>
                  <input id="immigration-status-end" data-status-initial={statusEditor?.expiry || undefined} type="date"
                    aria-invalid={!!statusErrors.end_date} aria-describedby={statusErrors.end_date ? 'immigration-status-end-error' : undefined}
                    {...registerStatus('end_date', { validate: (value, fields) => !value || value >= fields.start_date || 'End date must be on or after the start date.' })} />
                  {statusErrors.end_date && <p id="immigration-status-end-error" role="alert">{statusErrors.end_date.message}</p>}
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="immigration-status-notes">Notes</label>
                <textarea id="immigration-status-notes" rows={3} {...registerStatus('notes')} placeholder="Additional notes per stage" />
              </div>
              <div className="daily-actions">
                <button type="submit" className="btn-primary" disabled={savingStatus}>Save status</button>
                <button type="button" className="btn-secondary" disabled={savingStatus} onClick={cancelStatusEditor}>Cancel</button>
              </div>
              </form>
            </dialog>
          )}
        </>
      )}

      {viewMode === 'documents' && <div className="immigration-document-workspace">
        <header className="status-timeline-bar">
          <div><h2>Document tracker</h2><p className="deadline-meta">See what needs a file, what’s been submitted, and what’s expiring.</p></div>
          {privateDocumentView
            ? uploadsReady && <button type="button" className="btn-primary" onClick={startPrivateUpload}>Upload private file</button>
            : checklistReady && <button type="button" className="btn-primary" onClick={startChecklistItem}>Add checklist item</button>}
        </header>
        <div className="daily-actions" role="group" aria-label="Document view">
          <button type="button" className={!privateDocumentView ? 'btn-primary' : 'btn-secondary'} aria-pressed={!privateDocumentView}
            onClick={() => { if (privateDocumentView) { closePrivateUpload(); setViewMode('documents'); } }}>Checklist</button>
          <button type="button" className={privateDocumentView ? 'btn-primary' : 'btn-secondary'} aria-pressed={privateDocumentView}
            onClick={() => { if (!privateDocumentView) { closeChecklistEditor(); setSearchParams(viewSearch('uploads')); } }}>Private files</button>
        </div>
        {!privateDocumentView && !!documents?.length && <section className="immigration-document-progress" aria-labelledby="checklist-progress-title">
          <h3 id="checklist-progress-title">Checklist progress</h3>
          <p id="checklist-progress-count">{attachedDocuments} of {documents.length} files attached.</p>
          <progress value={attachedDocuments} max={documents.length} aria-labelledby="checklist-progress-count" />
          <div className="immigration-document-shortcuts" role="group" aria-label="Checklist shortcuts">
            {([
              ['attached', 'Files attached', attachedDocuments], ['missing', 'Need a file', documents.length - attachedDocuments],
              ['submitted', 'Submitted', submittedDocuments], ['approved', 'Approved', approvedDocuments],
              ['expiring', 'Expiring soon', expiringChecklist.size],
            ] as const).map(([id, label, count]) => <button key={id} type="button" aria-pressed={documentFilter === id}
              className={documentFilter === id ? 'btn-primary' : 'btn-secondary'}
              onClick={() => setDocumentFilter(previous => previous === id ? 'all' : id)}>
              <strong>{count}</strong> {label}
            </button>)}
          </div>
          <p className="deadline-meta">Attaching a file does not mark the item submitted or approved.</p>
        </section>}
        <section className="immigration-document-controls" aria-labelledby="immigration-document-list-title">
          <div className="status-timeline-bar">
            <h3 id="immigration-document-list-title" tabIndex={-1}>{privateDocumentView ? 'Unlinked private case files' : 'Checklist items'}</h3>
            {privateDocumentView && <HistoryYearPicker label="Upload year" />}
            <div className="daily-actions" role="group" aria-label="Document layout">
              {(['list', 'grid'] as const).map(mode => <button type="button" key={mode} aria-pressed={documentLayout === mode}
                className={documentLayout === mode ? 'btn-primary' : 'btn-secondary'}
                onClick={() => { setDocumentLayout(mode); writeLocalWorkspace(documentLayoutKey, mode); }}>
                {mode === 'list' ? 'List' : 'Grid'}
              </button>)}
            </div>
          </div>
          {privateDocumentView && <p className="deadline-meta">Private case files stay in Immigration. Attach them from a checklist item.</p>}
          <div className="immigration-document-filters">
            <label>Search documents
              <input type="search" value={documentSearch[documentSection]} placeholder="Search by item, stage, or file name"
                onChange={event => {
                  const value = event.target.value;
                  setDocumentSearch(previous => ({ ...previous, [documentSection]: value }));
                }} />
            </label>
            {!privateDocumentView && <label>Show checklist items
              <select value={documentFilter} onChange={event => setDocumentFilter(event.target.value as DocumentFilter)}>
                {documentFilters.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
              </select>
            </label>}
          </div>
        </section>
      </div>}

      {viewMode === 'documents' && !privateDocumentView && (
        <>
          {showDocumentForm && <ImmigrationDocumentEditor title={isEditing ? 'Edit document' : 'Add checklist item'} close={closeChecklistEditor}>
            <form onSubmit={handleDocumentSubmit(onDocumentSubmit)} className="immigration-form" aria-busy={savingChecklist}>
              <h3>{isEditing ? 'Edit Document' : 'Add Document to Checklist'}</h3>
              {notice?.error && <ErrorMessage message={notice.message} onDismiss={() => setNotice('documents')} />}
              <div className="form-group">
                <label htmlFor="immigration-document-name">Document Name *</label>
                <input id="immigration-document-name" autoFocus type="text" {...registerDocument('document_name', { required: true })} placeholder="e.g., Passport, I-20, I-94" />
              </div>
              <div className="status-form-grid">
                <div className="form-group">
                  <label htmlFor="immigration-document-stage">Required For Stage</label>
                  <input id="immigration-document-stage" type="text" {...registerDocument('required_for_stage')} placeholder="e.g., H-1B application" />
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-document-submission">Submission</label>
                  <select id="immigration-document-submission" {...registerDocument('status', { required: true })}>
                    <option value="missing">Not submitted</option>
                    {selectedDocument?.status === 'uploaded' && <option value="uploaded">Not submitted (legacy upload)</option>}
                    <option value="submitted">Submitted</option>
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-document-expiry">Expiry date</label>
                  <input id="immigration-document-expiry" type="date" {...registerDocument('expiry_date')} />
                </div>
                <label><input type="checkbox" {...registerDocument('approved')} /> Approved</label>
              </div>
              <div className="form-group">
                <label htmlFor="immigration-document-notes">Notes</label>
                <textarea id="immigration-document-notes" rows={2} {...registerDocument('notes')} />
              </div>
              <div className="daily-actions">
                <button type="submit" className="btn-primary" disabled={savingChecklist}>
                  {isEditing ? 'Update' : 'Add'} Document
                </button>
                <button type="button" disabled={savingChecklist} onClick={closeChecklistEditor} className="btn-secondary">Cancel</button>
              </div>
            </form>
          </ImmigrationDocumentEditor>}

          {readError(checklistQuery, 'the document checklist')}
          {documentsLoading ? (
            <LoadingSpinner message="Loading document checklist..." size="large" />
          ) : shownChecklist.length > 0 ? (
            <div className="documents-list immigration-document-results" data-layout={documentLayout}>
              {shownChecklist.map((doc) => {
                const attached = isAttached(doc);
                const fileName = doc.attachment_name ?? privateFilesById.get(doc.uploaded_document_id ?? '')?.file_name;
                const attaching = attachItem === doc.id && !attached;
                const describeCases = (links?: CaseStep[], statuses?: StatusTimeline[]) =>
                  [...new Set(links?.filter(link => link.kind === 'document' && link.record_id === doc.id)
                    .map(link => link.case_id))].sort().map(id => ({ id, name: statuses?.find(item => item.id === id)?.case_type }));
                const linkedCases = attaching ? describeCases(caseSteps.data, statusTimeline) : [];
                const caseScope = JSON.stringify(linkedCases);
                const casesLoading = caseSteps.isPending || statusQuery.isPending;
                const casesUnavailable = caseSteps.isError || statusQuery.isError || linkedCases.some(entry => !entry.name);
                return <div key={doc.id} className="document-card" tabIndex={doc.id === highlightedItem ? -1 : undefined}
                  ref={doc.id === highlightedItem ? focusHighlighted : undefined}
                  data-highlighted={doc.id === highlightedItem || undefined}>
                  <div className="document-header">
                    <div>
                      <h3>{doc.document_name}</h3>
                      {doc.required_for_stage && <p className="deadline-meta">{doc.required_for_stage}</p>}
                    </div>
                  </div>
                  <div className="immigration-document-badges">
                    <span>{attached ? 'File attached' : doc.status === 'uploaded' ? 'No file linked (legacy upload)' : 'No file linked'}</span>
                    <span>{doc.status === 'submitted' ? 'Submitted' : 'Not submitted'}</span>
                    <span>{doc.approved ? 'Approved' : 'Not approved'}</span>
                  </div>
                  {attached && <p className="deadline-meta">{fileName && `${fileName} · `}
                    {doc.document_id ? 'Documents library' : 'Private case file'}</p>}
                  {doc.expiry_date && (
                    <p className={`deadline-meta${expiringChecklist.has(doc.id) ? ' status-timeline-expiry' : ''}`}>
                      Expires: {calendarLabel(statusDate(doc.expiry_date))}
                    </p>
                  )}
                  <div className="daily-actions">
                    <DetailPanel title={doc.document_name} trigger="Details" triggerLabel={`Details: ${doc.document_name}`}>
                      {close => <>
                        <dl className="immigration-document-details">
                          <dt>Required for stage</dt><dd>{doc.required_for_stage || 'Not specified'}</dd>
                          <dt>Attachment</dt><dd>{fileName || (attached ? 'File attached' : 'No file linked')}</dd>
                          <dt>Submission</dt><dd>{doc.status === 'submitted' ? 'Submitted' : 'Not submitted'}</dd>
                          <dt>Approval</dt><dd>{doc.approved ? 'Approved' : 'Not approved'}</dd>
                          <dt>Expiry</dt><dd>{doc.expiry_date ? calendarLabel(statusDate(doc.expiry_date)) : 'No expiry recorded'}</dd>
                          <dt>Notes</dt><dd>{doc.notes || 'No notes recorded.'}</dd>
                        </dl>
                        <button className="btn-secondary" type="button" onClick={() => {
                          close();
                          confirmSharedEdit('document', doc.id, doc.document_name, () => handleEditDocument(doc));
                        }}>Edit or renew</button>
                      </>}
                    </DetailPanel>
                    {attached ? <>
                      {doc.document_id && documentPreview(doc.document_id, fileName ?? doc.document_name, 'documents')}
                      {doc.uploaded_document_id && documentPreview(doc.uploaded_document_id, fileName ?? doc.document_name, 'uploaded-documents')}
                      <button className="btn-secondary" type="button" onClick={() =>
                        confirmSharedEdit('document', doc.id, doc.document_name, () => handleEditDocument(doc))}>Edit or renew</button>
                      <ConfirmButton className="btn-secondary" disabled={unlink.isPending} confirmationTitle={`Unlink ${doc.document_name}?`}
                        consequence="The file will remain in its original location. Submission and approval stay unchanged."
                        confirmLabel="Unlink file" onConfirm={() => unlink.mutate(doc.id)}>Unlink</ConfirmButton>
                    </> : <>
                      <button className="btn-secondary" type="button" onClick={() => setAttachItem(doc.id)}>Attach file</button>
                      {recordActions(doc, 'checklist item', doc.document_name, deleteDocumentMutation,
                        () => confirmSharedEdit('document', doc.id, doc.document_name, () => handleEditDocument(doc)))}
                    </>}
                  </div>
                  {attaching && <ImmigrationDocumentEditor title={`Attach to ${doc.document_name}`} close={() => setAttachItem(null)}>
                  {casesLoading || casesUnavailable ? <>
                    {casesLoading ? <p role="status">Checking linked cases…</p>
                      : <ErrorMessage message="Could not verify which cases use this checklist item." onRetry={() => {
                        void caseSteps.refetch();
                        void statusQuery.refetch();
                      }} />}
                    <button type="button" className="btn-secondary" onClick={() => setAttachItem(null)}>Cancel</button>
                  </> : <ImmigrationAttachment key={JSON.stringify([attachmentLocation, doc.id, caseScope])}
                    item={doc} caseNames={linkedCases.flatMap(entry => entry.name ? [entry.name] : [])}
                    verifyCases={async () => {
                      const [{ data: links }, { data: statuses }] = await Promise.all([
                        caseSteps.refetch({ throwOnError: true }), statusQuery.refetch({ throwOnError: true }),
                      ]);
                      return locationRef.current === attachmentLocation && !!links && !!statuses
                        && JSON.stringify(describeCases(links, statuses)) === caseScope;
                    }}
                    privateFiles={(uploadedDocs ?? []).filter(file => !file.linked_checklist_id && !linkedUploads.has(file.id))}
                    close={() => setAttachItem(previous => previous === doc.id ? null : previous)} />}
                  </ImmigrationDocumentEditor>}
                </div>;
              })}
            </div>
          ) : checklistReady && !showDocumentForm && (documents?.length
            ? <p role="status">No checklist items match these filters.</p>
            : <EmptyState compact title="No documents in checklist yet" message="List a document you need to prepare or submit." />)}
        </>
      )}

      {/* Deadlines View */}
      {viewMode === 'deadlines' && (
        <>
          {showDeadlineForm && (
            <form onSubmit={handleDeadlineSubmit(onDeadlineSubmit)} className="immigration-form">
              <h3>{selectedDeadline ? 'Edit Deadline' : 'Add Deadline'}</h3>
              <div className="deadline-form-grid">
                <div className="form-group">
                  <label htmlFor="deadline-type">Deadline type *</label>
                  <input id="deadline-type" type="text" required autoFocus {...registerDeadline('deadline_type', { required: true })} placeholder="e.g., Filing Deadline, Biometrics, Renewal" />
                </div>
                <div className="form-group">
                  <label htmlFor="deadline-date">Deadline date *</label>
                  <input id="deadline-date" type="date" required {...registerDeadline('deadline_date', { required: true })} />
                </div>
                <div className="form-group">
                  <label htmlFor="deadline-title">Title *</label>
                  <input id="deadline-title" type="text" required {...registerDeadline('title', { required: true })} />
                </div>
                <div className="form-group">
                  <label htmlFor="deadline-critical">Critical deadline</label>
                  <input id="deadline-critical" type="checkbox" {...registerDeadline('is_critical')} />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="deadline-description">Description</label>
                <textarea id="deadline-description" rows={3} {...registerDeadline('description')} />
              </div>
              <div className="form-group">
                <label htmlFor="deadline-notes">Notes</label>
                <textarea id="deadline-notes" rows={2} {...registerDeadline('notes')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createDeadlineMutation.isPending || updateDeadlineMutation.isPending}>
                  {selectedDeadline ? 'Update' : 'Add'} Deadline
                </button>
                <button type="button" onClick={() => { setShowDeadlineForm(false); setIsEditing(false); setSelectedDeadline(null); resetDeadline(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {readError(statusQuery, 'status expirations')}
          {readError(deadlinesQuery, 'manual deadlines')}
          {readError(checklistQuery, 'checklist expirations')}
          {readError(uploadsQuery, 'uploaded document expirations')}
          {(deadlinesLoading || statusLoading || (documentsLoading && !checklistQuery.failureCount) ||
            (uploadsLoading && !uploadsQuery.failureCount)) && <LoadingSpinner message="Loading deadlines..." size="small" />}
          <ImmigrationDeadlineQueue key={highlightedDeadline ?? (overdueQueue ? 'overdue' : 'queue')}
            items={queueItems} today={today} linkedOverdue={overdueQueue && !highlightedDeadline}
            ready={[deadlinesQuery, statusQuery, checklistQuery, uploadsQuery].every(query => query.isSuccess && !query.failureCount)}
            linkedCompleted={deadlineGroups.completed.some(item => item.id === highlightedDeadline)} />
        </>
      )}

      {/* Case Notes View */}
      {viewMode === 'notes' && (
        <>
          {showNoteForm && (
            <form onSubmit={handleNoteSubmit(onNoteSubmit)} className="immigration-form">
              <h3>{isEditing ? 'Edit Case Note' : 'Add Case Note'}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Note Date</label>
                  <input type="date" {...registerNote('note_date')} />
                </div>
                <div className="form-group">
                  <label>Note Type</label>
                  <input type="text" {...registerNote('note_type')} placeholder="e.g., Lawyer Advice, Phone Call, USCIS Update" />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="immigration-note-title">Title</label>
                <input id="immigration-note-title" autoFocus={!visibleNotes?.length} type="text" {...registerNote('title')} />
              </div>
              <div className="form-group">
                <label>Content *</label>
                <textarea rows={6} {...registerNote('content', { required: true })} placeholder="Case note content" />
              </div>
              <div className="form-group">
                <label>Tags (comma-separated)</label>
                <input type="text" {...registerNote('tags')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createNoteMutation.isPending || updateNoteMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Note
                </button>
                <button type="button" onClick={() => { setShowNoteForm(false); setIsEditing(false); setSelectedNote(null); resetNote(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {readError(notesQuery, 'case notes')}
          {notesLoading ? (
            <LoadingSpinner message="Loading case notes..." size="large" />
          ) : visibleNotes && visibleNotes.length > 0 ? (
            <div className="notes-list">
              {visibleNotes.map((note) => (
                <div key={note.id} className="note-card">
                  <div className="note-header">
                    <div>
                      {note.title && <h3>{note.title}</h3>}
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>
                        {new Date(note.note_date).toLocaleDateString()}
                        {note.note_type && ` • ${note.note_type}`}
                      </span>
                    </div>
                  </div>
                  <details><summary>Read note</summary><p className="immigration-note-preview">{note.content}</p></details>
                  {note.tags && note.tags.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--text-light)' }}>
                      <strong>Tags:</strong> {note.tags.join(', ')}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(note, 'case note', note.title, deleteNoteMutation, () => handleEditNote(note))}
                  </div>
                </div>
              ))}
            </div>
          ) : notesQuery.isSuccess && !notesQuery.failureCount && !showNoteForm && (
            <EmptyState compact title="No case notes yet" message="Keep track of advice, calls, or case updates." actionLabel="Add Note" onAction={() => { setShowNoteForm(true); setIsEditing(false); setSelectedNote(null); resetNote(); }} />
          )}
        </>
      )}

      {viewMode === 'documents' && privateDocumentView && (
        <section aria-label="Unlinked private case files">
          {showUploadForm && <ImmigrationDocumentEditor title="Upload private file" close={closePrivateUpload}>
            <form ref={uploadFormRef} onSubmit={onUploadSubmit} className="immigration-form" aria-busy={uploadDocumentMutation.isPending}>
              <h3>Upload Document</h3>
              {notice?.error && <ErrorMessage message={notice.message} onDismiss={() => setNotice('documents')} />}
              <div className="form-group">
                <label htmlFor="immigration-private-file">File *</label>
                <input id="immigration-private-file" autoFocus type="file" name="file" required />
              </div>
              <div className="status-form-grid">
                <div className="form-group">
                  <label htmlFor="immigration-private-type">Document Type *</label>
                  <input id="immigration-private-type" type="text" name="document_type" required placeholder="e.g., Passport, I-20, I-94, Receipt, Approval Notice" />
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-private-stage">Linked Stage</label>
                  <input id="immigration-private-stage" type="text" name="linked_stage" placeholder="Which stage/case this document is for" />
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-private-uploaded">Uploaded Date</label>
                  <input id="immigration-private-uploaded" type="date" name="uploaded_date" defaultValue={today} />
                </div>
                <div className="form-group">
                  <label htmlFor="immigration-private-expiry">Expiry Date</label>
                  <input id="immigration-private-expiry" type="date" name="expiry_date" />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="immigration-private-notes">Notes</label>
                <textarea id="immigration-private-notes" rows={2} name="notes" />
              </div>
              <div className="daily-actions">
                <button type="submit" className="btn-primary" disabled={uploadDocumentMutation.isPending}>
                  Upload Document
                </button>
                <button type="button" disabled={uploadDocumentMutation.isPending} onClick={closePrivateUpload} className="btn-secondary">Cancel</button>
              </div>
            </form>
          </ImmigrationDocumentEditor>}

          {readError(uploadsQuery, 'uploaded documents')}
          {uploadsLoading ? (
            <LoadingSpinner message="Loading uploaded documents..." size="large" />
          ) : shownPrivateFiles.length > 0 ? (
            <div className="uploads-list immigration-document-results" data-layout={documentLayout}>
              {shownPrivateFiles.map((doc) => (
                <div key={doc.id} className="upload-card" tabIndex={doc.id === highlightedUpload ? -1 : undefined}
                  ref={doc.id === highlightedUpload ? focusHighlighted : undefined}
                  data-highlighted={doc.id === highlightedUpload || undefined}>
                  <div className="upload-header">
                    <div>
                      <h3>{doc.document_type}</h3>
                      <p style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>{doc.file_name}</p>
                      {doc.linked_stage && <span style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>• {doc.linked_stage}</span>}
                      {doc.expiry_date && (
                        <p style={{ fontSize: '0.75rem', color: 'var(--negative)', marginTop: '0.25rem' }}>
                          Expires: {calendarLabel(statusDate(doc.expiry_date))}
                        </p>
                      )}
                    </div>
                  </div>
                  {doc.notes && <details><summary>Notes</summary><p>{doc.notes}</p></details>}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {documentPreview(doc.id, doc.file_name, 'uploaded-documents')}
                    {recordActions(doc, 'uploaded document', doc.file_name, deleteUploadMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : uploadsReady && !showUploadForm && (documentKeyword
            ? <p role="status">No private files match this search.</p>
            : <EmptyState compact title="No unlinked files in this view" message="Private case uploads stay in Immigration." />)}
        </section>
      )}

      {/* Milestones View */}
      {viewMode === 'milestones' && (
        <>
          {showMilestoneForm && (
            <form onSubmit={handleMilestoneSubmit(onMilestoneSubmit)} className="immigration-form">
              <h3>{isEditing ? 'Edit Milestone' : 'Add Milestone'}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Milestone Type *</label>
                  <input autoFocus={!visibleMilestones?.length} type="text" {...registerMilestone('milestone_type', { required: true })} placeholder="e.g., Filed, Received, Biometrics Completed, Approved" />
                </div>
                <div className="form-group">
                  <label>Milestone Date *</label>
                  <input type="date" {...registerMilestone('milestone_date', { required: true })} />
                </div>
                <div className="form-group">
                  <label>Title *</label>
                  <input type="text" {...registerMilestone('title', { required: true })} />
                </div>
                <div className="form-group">
                  <label>Status</label>
                  <select {...registerMilestone('status')}>
                    <option value="pending">Pending</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea rows={3} {...registerMilestone('description')} />
              </div>
              <div className="form-group">
                <label>Next Steps</label>
                <textarea rows={2} {...registerMilestone('next_steps')} />
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={2} {...registerMilestone('notes')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createMilestoneMutation.isPending || updateMilestoneMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Milestone
                </button>
                <button type="button" onClick={() => { setShowMilestoneForm(false); setIsEditing(false); setSelectedMilestone(null); resetMilestone(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {readError(milestonesQuery, 'milestones')}
          {milestonesLoading ? (
            <LoadingSpinner message="Loading milestones..." size="large" />
          ) : visibleMilestones && visibleMilestones.length > 0 ? (
            <div className="milestones-list">
              {visibleMilestones.map((milestone) => (
                <div key={milestone.id} className="milestone-card">
                  <div className="milestone-header">
                    <div>
                      <h3>{milestone.title}</h3>
                      <p style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>{milestone.milestone_type}</p>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-light)' }}>
                        {new Date(milestone.milestone_date).toLocaleDateString()}
                      </span>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-light)', marginLeft: '0.5rem', padding: '0.25rem 0.5rem', background: milestone.status === 'completed' ? 'var(--positive-bg)' : milestone.status === 'cancelled' ? 'var(--negative-bg)' : 'var(--info-bg)', borderRadius: '4px' }}>
                        {milestone.status}
                      </span>
                    </div>
                  </div>
                  {milestone.next_steps && (
                    <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--info-bg)', borderRadius: '4px' }}>
                      <strong>Next Steps:</strong> {milestone.next_steps}
                    </div>
                  )}
                  {(milestone.description || milestone.notes) && <details><summary>Details</summary>
                    {milestone.description && <p>{milestone.description}</p>}
                    {milestone.notes && <p>{milestone.notes}</p>}
                  </details>}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(milestone, 'milestone', milestone.title, deleteMilestoneMutation, () => handleEditMilestone(milestone))}
                  </div>
                </div>
              ))}
            </div>
          ) : milestonesQuery.isSuccess && !milestonesQuery.failureCount && !showMilestoneForm && (
            <EmptyState compact title="No milestones yet" message="Record a filing, receipt, approval, or other case milestone." actionLabel="Add Milestone" onAction={() => { setShowMilestoneForm(true); setIsEditing(false); setSelectedMilestone(null); resetMilestone(); }} />
          )}
        </>
      )}
    </div>
  );
};

export default Immigration;
