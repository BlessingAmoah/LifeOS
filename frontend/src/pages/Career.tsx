import { useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { format, parseISO } from 'date-fns';
import { Link, useSearchParams } from 'react-router-dom';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import DetailPanel from '../components/DetailPanel';
import CardActions from '../components/CardActions';
import { GroupedViews } from '../components/MoreMenu';
import CareerGoals, { careerGoalsQuery } from './CareerGoals';
import CareerSkills, { careerSkillsQuery, needsSkillDevelopment } from './CareerSkills';
import CareerApplications, { careerApplicationsQuery, pipelineStages } from './CareerApplications';
import CareerMilestones, { careerMilestonesQuery } from './CareerMilestones';
import CareerResumes from './CareerResumes';
import CareerInterviews from './CareerInterviews';
import CareerRoles, { careerRolesQuery, CurrentRoleStatusOptions, isActiveCurrentRole, roleStatusLabel, type RoleDraft } from './CareerRoles';
import CareerFeedback, { useCareerFeedback } from './CareerFeedback';
import CareerImpact, { useCareerImpact } from './CareerImpact';
import CareerPromotion from './CareerPromotion';
import { CareerScheduleTime, changeInterviewFollowUp, scheduleInput, type InterviewPrep } from './careerInterviewSchedule';
import './Career.css';

const employmentGroups = [
  { label: 'Career plan', items: [
    { id: 'dashboard', label: 'Overview' },
    { id: 'goals', label: 'Goals' },
    { id: 'skills', label: 'Skills roadmap' },
    { id: 'milestones', label: 'Milestones' },
    { id: 'promotion', label: 'Promotion' },
  ] },
  { label: 'Job search', items: [
    { id: 'applications', label: 'Applications' },
    { id: 'resumes', label: 'Resume versions' },
    { id: 'interviews', label: 'Interview prep' },
  ] },
  { label: 'Work record', items: [
    { id: 'roles', label: 'Role tracking' },
    { id: 'feedback', label: 'Feedback' },
    { id: 'impact', label: 'Impact notes' },
  ] },
] as const;
type EmploymentView = typeof employmentGroups[number]['items'][number]['id'];
type MutationNotice = { error: boolean; message: string };
const employmentPhoneViews: readonly EmploymentView[] = ['dashboard', 'applications', 'goals'];
const employmentViews = employmentGroups.flatMap<{ id: EmploymentView }>(group => group.items);
const redesignedPages: Partial<Record<EmploymentView, { title: string; className: string; description: string }>> = {
  goals: { title: 'Career goals', className: 'career-goals-page', description: 'See what you’re working toward and what needs attention.' },
  skills: { title: 'Skills roadmap', className: 'career-skills-page', description: 'Track what you know today and what you want to learn next.' },
  applications: { title: 'Applications', className: 'career-applications-page', description: 'See where each application stands and update its stage as things move forward.' },
  milestones: { title: 'Milestones', className: 'career-milestones-page', description: 'Remember what you achieved, how it helped, and what you learned along the way.' },
  resumes: { title: 'Resume versions', className: 'career-resumes-page', description: 'Keep your current resume easy to find and save tailored versions for different roles.' },
  interviews: { title: 'Interview prep', className: 'career-interviews-page', description: 'Know what’s next, practice for each round, and follow up on time.' },
  roles: { title: 'Role tracking', className: 'career-role-page', description: 'Keep track of where you work now, what you’re targeting next, and where you want to go.' },
  feedback: { title: 'Feedback', className: 'career-feedback-page', description: 'Keep what people said and what you want to do with it in one place.' },
  promotion: { title: 'Promotion tracker', className: 'career-promotion-page', description: 'Track your current and expected level, competencies, engineering impact, feedback, and accomplishments.' },
  impact: { title: 'Impact notes', className: 'career-impact-page', description: 'Remember what you did, what changed, and how you can show it.' },
};

interface CareerProfile {
  id: string;
  user_id: string;
  current_theme: string | null;
  current_focus: string | null;
  updated_at: string;
}

const Career = () => {
  const [params, setParams] = useSearchParams();
  const resultId = params.get('record');
  const interviewPanel = params.get('interviewPanel');
  const year = useHistoryYear()?.year ?? null;
  const today = useLocalCalendarDate();
  const viewMode = employmentViews.find(view => view.id === params.get('view'))?.id ?? 'dashboard';
  const setViewMode = (view: EmploymentView) => {
    if (view === viewMode) return;
    const next = new URLSearchParams(params);
    next.set('view', view);
    next.delete('record');
    next.delete('interviewPanel');
    setParams(next);
  };
  const [notices, setNotices] = useState<Partial<Record<EmploymentView, MutationNotice>>>({});
  const setNotice = (view: EmploymentView, notice?: MutationNotice) => {
    setNotices(previous => ({ ...previous, [view]: notice }));
  };
  const mutationFeedback = (fallback: string) => ({
    onMutate: () => { setNotice(viewMode); return viewMode; },
    onError: (error: unknown, _variables: unknown, origin: EmploymentView | undefined) => {
      const message = isAxiosError<{ error?: unknown }>(error) ? error.response?.data?.error : null;
      setNotice(origin ?? viewMode, { error: true, message: typeof message === 'string' && message.trim() ? message : fallback });
    },
  });
  const [showRoleForm, setShowRoleForm] = useState(false);
  const addRoleButton = useRef<HTMLButtonElement>(null);
  const [showFeedbackForm, setShowFeedbackForm] = useState(false);
  const addFeedbackButton = useRef<HTMLButtonElement>(null);
  const [showResumeForm, setShowResumeForm] = useState(false);
  const addResumeButton = useRef<HTMLButtonElement>(null);
  const [showInterviewForm, setShowInterviewForm] = useState(false);
  const addInterviewButton = useRef<HTMLButtonElement>(null);
  const [showMilestoneForm, setShowMilestoneForm] = useState(false);
  const addMilestoneButton = useRef<HTMLButtonElement>(null);
  const [showImpactForm, setShowImpactForm] = useState(false);
  const addImpactButton = useRef<HTMLButtonElement>(null);
  const [showApplicationForm, setShowApplicationForm] = useState(false);
  const addApplicationButton = useRef<HTMLButtonElement>(null);
  const [showProfileForm, setShowProfileForm] = useState(false);
  const [showQuickRoleForm, setShowQuickRoleForm] = useState(false);
  const [quickRoleTitle, setQuickRoleTitle] = useState('');
  const [quickRoleCompany, setQuickRoleCompany] = useState('');
  const [quickRoleStatus, setQuickRoleStatus] = useState('');
  const [overviewRoleDraft, setOverviewRoleDraft] = useState<RoleDraft | null>(null);
  const [overviewInterviewEdit, setOverviewInterviewEdit] = useState<InterviewPrep | null>(null);
  const actionQueueTitle = useRef<HTMLHeadingElement>(null);
  const queryClient = useQueryClient();

  // Queries
  const { data: goals, isLoading: goalsLoading, error: goalsError } = useQuery({
    ...careerGoalsQuery,
    enabled: viewMode === 'dashboard',
  });

  const feedback = useCareerFeedback(year, viewMode === 'feedback');

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const schedule = useQuery({
    queryKey: ['interview-prep', 'schedule-queue', zone],
    enabled: viewMode === 'dashboard',
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => (await api.get<{
      interview: InterviewPrep; kind: 'interview' | 'follow-up'; date: string; zone: string | null;
    }[]>('/interview-prep/next-schedule', { signal, params: { zone, mode: 'queue' } })).data,
  });

  const { data: milestones, isLoading: milestonesLoading, error: milestonesError } = useQuery({
    ...careerMilestonesQuery(year),
    enabled: viewMode === 'dashboard',
  });

  const { data: profile, isLoading: profileLoading, isError: profileError } = useQuery<CareerProfile>({
    queryKey: ['career-profile'],
    queryFn: () => api.get('/career-profile').then(res => res.data),
    enabled: viewMode === 'dashboard',
  });

  const impact = useCareerImpact(year, viewMode === 'impact' || viewMode === 'dashboard');
  const { data: impactNotes, isLoading: impactLoading, error: impactError } = impact;

  const { data: applications, isLoading: applicationsLoading, error: applicationsError } = useQuery({
    ...careerApplicationsQuery(year),
    enabled: viewMode === 'dashboard',
  });

  // Dashboard queries - need all data
  const { data: dashboardRoles, isLoading: overviewRolesLoading, error: overviewRolesError } = useQuery({
    ...careerRolesQuery,
    enabled: viewMode === 'dashboard',
  });

  const { data: dashboardSkills, isLoading: overviewSkillsLoading, error: overviewSkillsError } = useQuery({
    ...careerSkillsQuery,
    enabled: viewMode === 'dashboard',
  });

  // Forms
  const { register: registerProfile, handleSubmit: handleProfileSubmit, setValue: setProfileValue } = useForm<{ current_theme: string; current_focus: string }>({
    defaultValues: {
      current_theme: '',
      current_focus: '',
    },
  });

  // Mutations
  const quickRoleMutation = useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: RoleDraft['values'] }) => {
      const { title, company, status } = values;
      const patch = { title, role_type: 'current', ...(company && { company }), ...(id || status ? { status } : {}) };
      if (id) await api.put(`/roles/${id}`, patch);
      else await api.post('/roles', { ...patch, requirements: [] });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
      setShowQuickRoleForm(false);
      setQuickRoleTitle('');
      setQuickRoleCompany('');
      setQuickRoleStatus('');
    },
    ...mutationFeedback('Failed to save current role'),
  });

  const quickCreateCurrentRole = () => {
    if (!quickRoleTitle.trim()) {
      setNotice(viewMode, { error: true, message: 'Please enter a role title.' });
      return;
    }
    quickRoleMutation.mutate({ id: currentRole?.id,
      values: { title: quickRoleTitle.trim(), company: quickRoleCompany.trim(), status: quickRoleStatus } });
  };

  const followUpMutation = useMutation({
    mutationFn: ({ interview, schedule }: { interview: InterviewPrep; schedule?: { local: string; zone: string } }) =>
      changeInterviewFollowUp(interview, schedule),
    onSuccess: async (_response, { schedule }) => {
      await queryClient.invalidateQueries({ queryKey: ['interview-prep'] });
      setNotice('dashboard', { error: false, message: schedule ? 'Follow-up rescheduled.' : 'Follow-up completed.' });
      if (!schedule && document.activeElement === document.body) actionQueueTitle.current?.focus({ preventScroll: true });
    },
    ...mutationFeedback('Failed to update follow-up'),
  });


  const updateCareerProfile = useMutation({
    mutationFn: (data: { current_theme: string; current_focus: string }) => api.put('/career-profile', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['career-profile'] });
      setShowProfileForm(false);
    },
    ...mutationFeedback('Failed to update career focus'),
  });

  const overview = viewMode === 'dashboard';
  const openApplications = overview ? (applications ?? [])
    .filter(application => application.stage !== 'rejected' && application.stage !== 'withdrawn')
    .sort((a, b) => a.application_date.localeCompare(b.application_date) || a.id.localeCompare(b.id)) : [];
  const oldestOpenApplication = openApplications[0];
  const recentApplications = openApplications.slice(-3).reverse();
  const nextInterview = schedule.data?.find(item => item.kind === 'interview');
  const nextFollowUp = schedule.data?.find(item => item.kind === 'follow-up');
  const overdueFollowUp = !!nextFollowUp && Date.parse(nextFollowUp.date) < Date.now();
  const actionQueue = overdueFollowUp ? [nextFollowUp, nextInterview] : [nextInterview, nextFollowUp];
  const hasSchedule = !!(nextInterview || nextFollowUp);
  const currentRole = dashboardRoles?.find(role => isActiveCurrentRole(role, today));
  const overviewSkill = dashboardSkills?.find(needsSkillDevelopment) ?? dashboardSkills?.[0];
  const overviewGoal = goals?.find(goal => goal.status === 'active');
  const hasFocus = Boolean(profile?.current_theme || profile?.current_focus);
  const editFocus = () => {
    setProfileValue('current_theme', profile?.current_theme || '');
    setProfileValue('current_focus', profile?.current_focus || '');
    setShowProfileForm(true);
  };
  const overviewSearch = (view: EmploymentView, record?: string, panel?: 'prep' | 'followup') => {
    const search = new URLSearchParams(params);
    search.set('view', view);
    if (record) search.set('record', record);
    else search.delete('record');
    if (panel) search.set('interviewPanel', panel);
    else search.delete('interviewPanel');
    return `?${search}`;
  };
  const notice = notices[viewMode];
  const redesignedPage = redesignedPages[viewMode];

  return (
    <div className={`career${overview ? ' career-overview' : redesignedPage ? ` ${redesignedPage.className}` : ''}`}>
      <div className="page-header history-heading">
        <div><h1>{redesignedPage?.title ?? 'Employment'}</h1>
          {overview && <p>See what needs attention and where your work is heading.</p>}
          {redesignedPage && <p>{redesignedPage.description}</p>}
        </div>
        {overview || viewMode === 'applications' ? <button ref={addApplicationButton} type="button" className="btn-primary" onClick={() => {
          setShowApplicationForm(true);
          if (overview) setViewMode('applications');
        }}>Add application</button> : viewMode === 'milestones' ?
          <button ref={addMilestoneButton} type="button" className="btn-primary" onClick={() => setShowMilestoneForm(true)}>Add milestone</button> :
          viewMode === 'resumes' ? <button ref={addResumeButton} type="button" className="btn-primary"
            onClick={() => setShowResumeForm(true)}>Add resume version</button> :
          viewMode === 'interviews' ? <button ref={addInterviewButton} type="button" className="btn-primary"
            onClick={() => setShowInterviewForm(true)}>Add interview</button> :
          viewMode === 'roles' ? <button ref={addRoleButton} type="button" className="btn-primary"
            onClick={() => setShowRoleForm(true)}>Add role</button> :
          viewMode === 'feedback' ? feedback.isSuccess && <button ref={addFeedbackButton} type="button" className="btn-primary"
            onClick={() => setShowFeedbackForm(true)}>Add feedback</button> :
          viewMode === 'impact' && impact.isSuccess && <button ref={addImpactButton} type="button" className="btn-primary"
            onClick={() => setShowImpactForm(true)}>Add impact note</button>}
      </div>

      <GroupedViews label="Employment views" groups={employmentGroups} active={viewMode} onChange={view => {
        setShowApplicationForm(false);
        setShowMilestoneForm(false);
        setShowResumeForm(false);
        setShowInterviewForm(false);
        setOverviewInterviewEdit(null);
        setShowRoleForm(false);
        setShowFeedbackForm(false);
        setShowImpactForm(false);
        setOverviewRoleDraft(null);
        setViewMode(view);
      }}
        primary={['dashboard', 'applications', 'goals', 'promotion']} phonePrimary={employmentPhoneViews} />

      {notice && (notice.error
        ? <ErrorMessage message={notice.message} onDismiss={() => setNotice(viewMode)} />
        : <p role="status">{notice.message}</p>)}

      {/* Dashboard View */}
      {overview && (
        <>
          <section className="dashboard-section career-follow-up" aria-labelledby="career-follow-up-title">
            <h2 id="career-follow-up-title" ref={actionQueueTitle} tabIndex={-1}>Action queue</h2>
            {schedule.isPending && <p role="status">Checking interviews and follow-ups…</p>}
            {schedule.isError && <ErrorMessage message={hasSchedule ? 'Could not refresh the schedule. Showing the last loaded items.' : 'Could not load schedule.'}
              onRetry={() => void schedule.refetch()} />}
            {hasSchedule && <ul className="career-action-queue" role="list">
              {actionQueue.map(item => {
                if (!item) return null;
                const { interview, kind, date, zone } = item;
                const followUp = kind === 'follow-up';
                const overdue = followUp && overdueFollowUp;
                return <li key={kind} className="career-priority" data-overdue={overdue || undefined}>
                  <h3 className="career-overview-badge" data-overdue={overdue || undefined}>
                    {overdue ? 'Overdue follow-up' : `Next ${kind}`}
                  </h3>
                  <p><strong>{interview.role} at {interview.company}</strong></p>
                  <p className="career-overview-muted"><CareerScheduleTime date={date} zone={zone} />
                    {!zone && ' · Time not set'}{!followUp && interview.stage && ` · ${interview.stage}`}</p>
                  <div className="career-overview-actions">
                    <Link className="btn-primary" to={{ search: overviewSearch('interviews', interview.id, followUp ? 'followup' : 'prep') }}>
                      {followUp ? 'Open follow-up' : 'Open interview prep'}
                    </Link>
                    <CardActions name={`${followUp ? 'follow-up' : 'interview'}: ${interview.role} at ${interview.company}`}>{closeActions => followUp ? <>
                      <ConfirmButton className="btn-secondary" disabled={followUpMutation.isPending}
                        confirmationTitle="Mark this follow-up complete?" consequence="The original schedule and interview outcome will be kept."
                        confirmLabel="Mark complete" onConfirm={() => { closeActions(); followUpMutation.mutate({ interview }); }}>
                        Mark follow-up complete
                      </ConfirmButton>
                      <DetailPanel key={interview.id} title="Reschedule follow-up" trigger="Reschedule follow-up">{close => <form onSubmit={event => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        followUpMutation.mutate({ interview, schedule: { local: String(data.get('date')), zone: String(data.get('zone')).trim() } },
                          { onSuccess: () => { close(); closeActions(); } });
                      }}>
                        <label>New follow-up date and time <input name="date" type="datetime-local" required defaultValue={scheduleInput(date, zone)} /></label>
                        <label>Time zone (for example America/New_York) <input name="zone" required
                          defaultValue={zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} /></label>
                        {followUpMutation.isError && followUpMutation.variables.schedule &&
                          <ErrorMessage message={notices.dashboard?.message ?? 'Could not reschedule this follow-up.'} />}
                        <button type="submit" className="btn-primary" disabled={followUpMutation.isPending}>Save new time</button>
                      </form>}</DetailPanel>
                    </> : <button type="button" className="btn-secondary" onClick={() => {
                      closeActions();
                      setOverviewInterviewEdit(interview);
                      setViewMode('interviews');
                    }}>Reschedule interview</button>}</CardActions>
                  </div>
                </li>;
              })}
            </ul>}
            {!hasSchedule && schedule.isSuccess && (oldestOpenApplication
              ? <div className="career-priority">
                  <h3 className="career-overview-badge">Application follow-up</h3>
                  <p><strong>{oldestOpenApplication.role} at {oldestOpenApplication.company}</strong></p>
                  <p>Oldest open application · {pipelineStages[oldestOpenApplication.stage]} · Applied{' '}
                    <time dateTime={oldestOpenApplication.application_date.slice(0, 10)}>
                      {format(parseISO(oldestOpenApplication.application_date.slice(0, 10)), 'MMM d')}
                    </time>
                  </p>
                  <Link className="btn-primary" to={{ search: overviewSearch('applications', oldestOpenApplication.id) }}>Open application</Link>
                </div>
              : <p>{applicationsLoading ? 'Checking open applications…' : applicationsError ? 'Open applications are unavailable.' : 'No interviews or follow-ups scheduled.'}</p>)}
          </section>
          <div className="career-dashboard">
            <section className="dashboard-section" aria-labelledby="career-pipeline-title">
              <div className="career-summary-heading">
                <h2 id="career-pipeline-title">Application pipeline</h2>
                <Link className="btn-secondary" to={{ search: overviewSearch('applications') }}>View applications</Link>
              </div>
              {year !== null && <p className="career-overview-muted">Applications from {year}</p>}
              {applicationsLoading && <p role="status">Loading applications…</p>}
              {applicationsError && <ErrorMessage message={applications ? 'Could not refresh applications. Showing previously loaded records.' : 'Could not load applications.'}
                onRetry={() => queryClient.invalidateQueries({ queryKey: ['applications'] })} />}
              {applications && <>
                <dl className="career-pipeline-counts">
                  {[['Open', openApplications.length], ['Interviewing', openApplications.filter(app => app.stage === 'interview' || app.stage === 'final').length],
                    ['Offers', openApplications.filter(app => app.stage === 'offer').length]].map(([label, count]) =>
                    <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}
                </dl>
                {recentApplications.length ? <ul className="career-overview-rows">
                  {recentApplications.map(app => <li key={app.id}>
                    <div>
                      <Link to={{ search: overviewSearch('applications', app.id) }} aria-label={`${app.role} at ${app.company}`}>{app.role}</Link>
                      <p className="career-overview-muted">{app.company}</p>
                    </div>
                    <span className="career-overview-badge">{pipelineStages[app.stage]}</span>
                  </li>)}
                </ul> : <p>No open applications.</p>}
              </>}
            </section>
            <section className="dashboard-section" aria-labelledby="career-focus-title">
              <div className="career-summary-heading">
                <h2 id="career-focus-title">Current role &amp; focus</h2>
                {!profileLoading && !profileError && <button type="button" className="btn-secondary"
                  aria-expanded={showProfileForm} onClick={editFocus}>{hasFocus ? 'Edit career focus' : 'Set career focus'}</button>}
              </div>
              {overviewRolesLoading ? <p role="status">Loading roles…</p> :
                overviewRolesError ? <ErrorMessage message="Roles unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['roles'] })} /> :
                  currentRole ? <div><h3>{currentRole.title}</h3>
                    {currentRole.company && <p className="career-overview-muted">{currentRole.company}</p>}
                    {currentRole.status && <p className="career-overview-muted">Status: {roleStatusLabel(currentRole.status)}</p>}
                  </div> :
                    <p className="career-overview-muted">No current role set.</p>}
              {profileLoading ? <p role="status">Loading career focus…</p> :
                profileError ? <ErrorMessage message="Career focus unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['career-profile'] })} /> :
                  hasFocus ? <>
                    {profile?.current_theme && <p><strong>{profile.current_theme}</strong></p>}
                    {profile?.current_focus && <p className="career-overview-muted career-focus-text">{profile.current_focus}</p>}
                  </> : <p>No career focus set.</p>}
              {showProfileForm && (
                <form onSubmit={handleProfileSubmit(data => updateCareerProfile.mutate(data))} className="career-form">
                  <h3>Edit career focus</h3>
                  <div className="form-group">
                    <label htmlFor="career-current-theme">Current theme</label>
                    <input id="career-current-theme" autoFocus type="text" {...registerProfile('current_theme')} placeholder="e.g., Interview readiness" />
                  </div>
                  <div className="form-group">
                    <label htmlFor="career-current-focus">Current focus</label>
                    <textarea id="career-current-focus" rows={3} {...registerProfile('current_focus')} placeholder="Description of your current career focus/season" />
                  </div>
                  <div className="career-overview-actions">
                    <button type="submit" className="btn-primary" disabled={updateCareerProfile.isPending}>Save</button>
                    <button type="button" onClick={() => setShowProfileForm(false)} className="btn-secondary">Cancel</button>
                  </div>
                </form>
              )}

                <div className="career-overview-actions">
                  <Link className="btn-secondary" to={{ search: overviewSearch('roles') }}>View roles</Link>
                  {!overviewRolesLoading && !overviewRolesError && <button
                    type="button"
                    aria-expanded={showQuickRoleForm}
                    onClick={() => {
                      setShowQuickRoleForm(!showQuickRoleForm);
                      setQuickRoleTitle(currentRole?.title ?? '');
                      setQuickRoleCompany(currentRole?.company ?? '');
                      setQuickRoleStatus(currentRole?.status ?? '');
                    }}
                    className="btn-secondary"
                  >
                    {currentRole ? 'Update current role' : 'Set current role'}
                  </button>}
                </div>

                {/* Quick Role Form */}
                {showQuickRoleForm && (
                  <div style={{ padding: '1rem', background: 'var(--muted-bg)', borderRadius: '8px', marginBottom: '1rem', border: '1px solid var(--border)' }}>
                    <div className="career-role-fields">
                      <div>
                        <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 500, marginBottom: '0.25rem' }}>
                          Role Title *
                        </label>
                        <input
                          autoFocus
                          aria-label="Role title"
                          type="text"
                          value={quickRoleTitle}
                          onChange={(e) => setQuickRoleTitle(e.target.value)}
                          placeholder="e.g., Software Engineer"
                          style={{ width: '100%', padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border)' }}
                        />
                      </div>
                      <div className="career-role-status-field">
                        <label htmlFor="career-quick-role-status">Status</label>
                        <select id="career-quick-role-status" value={quickRoleStatus} onChange={event => setQuickRoleStatus(event.target.value)}>
                          <CurrentRoleStatusOptions value={quickRoleStatus} />
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 500, marginBottom: '0.25rem' }}>
                          Company (optional)
                        </label>
                        <input
                          aria-label="Company"
                          type="text"
                          value={quickRoleCompany}
                          onChange={(e) => setQuickRoleCompany(e.target.value)}
                          placeholder="e.g., Tech Corp"
                          style={{ width: '100%', padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border)' }}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <button
                        onClick={quickCreateCurrentRole}
                        className="btn-primary"
                        disabled={quickRoleMutation.isPending}
                        style={{ fontSize: '0.875rem', padding: '0.5rem 1rem' }}
                      >
                        {quickRoleMutation.isPending ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        onClick={() => {
                          setShowQuickRoleForm(false);
                          setQuickRoleTitle('');
                          setQuickRoleCompany('');
                          setQuickRoleStatus('');
                        }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.5rem 1rem' }}
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => {
                          setOverviewRoleDraft({ row: currentRole,
                            values: { title: quickRoleTitle, company: quickRoleCompany, status: quickRoleStatus } });
                          setViewMode('roles');
                          setShowQuickRoleForm(false);
                        }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.5rem 1rem' }}
                      >
                        More Options
                      </button>
                    </div>
                  </div>
                )}

              </section>
              <section className="dashboard-section" aria-labelledby="career-development-title">
                <h2 id="career-development-title">Career development</h2>
                <ul className="career-overview-rows">
                  <li><div>
                    <h3>{overviewSkill?.name ?? 'Skills roadmap'}</h3>
                    {overviewSkillsLoading ? <p role="status">Loading skills…</p> : overviewSkillsError ?
                      <ErrorMessage message="Skills unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['skills'] })} /> :
                      overviewSkill ? <p className="career-overview-muted career-skill-level">{overviewSkill.proficiency_level}
                        {overviewSkill.target_level && ` → ${overviewSkill.target_level}`}</p> : <p>No skills tracked yet.</p>}
                  </div><Link className="btn-secondary" to={{ search: overviewSearch('skills') }}>View skills</Link></li>
                  <li><div>
                    <h3>{overviewGoal?.title ?? 'Career goals'}</h3>
                    {goalsLoading ? <p role="status">Loading goals…</p> : goalsError ?
                      <ErrorMessage message="Career goals unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['career-goals'] })} /> :
                      <p className="career-overview-muted">{overviewGoal ? 'Active goal' : 'No active career goals.'}</p>}
                  </div><Link className="btn-secondary" to={{ search: overviewSearch('goals') }}>View goals</Link></li>
                </ul>
              </section>
              <section className="dashboard-section" aria-labelledby="career-work-record-title">
                <h2 id="career-work-record-title">Recent work record</h2>
                {year !== null && <p className="career-overview-muted">Records from {year}</p>}
                <ul className="career-overview-rows">
                  <li><div>
                    <h3>{impactNotes?.[0]?.title ?? 'Impact notes'}</h3>
                    {impactLoading ? <p role="status">Loading impact notes…</p> : impactError ?
                      <ErrorMessage message="Impact notes unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['impact-notes'] })} /> :
                      <p className="career-overview-muted">{impactNotes?.length ? impactNotes[0].metrics || 'Impact note' : 'No impact notes yet.'}</p>}
                  </div><Link className="btn-secondary" to={{ search: overviewSearch('impact') }}>View impact</Link></li>
                  <li><div>
                    <h3>{milestones?.[0]?.title ?? 'Milestones'}</h3>
                    {milestonesLoading ? <p role="status">Loading milestones…</p> : milestonesError ?
                      <ErrorMessage message="Milestones unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['career-milestones'] })} /> :
                      milestones?.length ? <p className="career-overview-muted">Milestone · <CareerScheduleTime date={milestones[0].achieved_date} /></p> :
                        <p>No milestones logged yet.</p>}
                  </div><Link className="btn-secondary" to={{ search: overviewSearch('milestones') }}>View milestones</Link></li>
                </ul>
              </section>
            </div>
        </>
      )}

      {viewMode === 'goals' && <CareerGoals linkedId={resultId} />}

      {viewMode === 'skills' && <CareerSkills linkedId={resultId} />}

      {viewMode === 'promotion' && <CareerPromotion />}

      {viewMode === 'roles' && <CareerRoles linkedId={resultId} adding={showRoleForm} addButton={addRoleButton}
        onCloseAdd={() => setShowRoleForm(false)} draft={overviewRoleDraft} onCloseDraft={() => setOverviewRoleDraft(null)} />}

      {viewMode === 'feedback' && <CareerFeedback library={feedback} year={year} linkedId={resultId} adding={showFeedbackForm}
        addButton={addFeedbackButton} onCloseAdd={() => setShowFeedbackForm(false)} />}

      {viewMode === 'resumes' && <CareerResumes linkedId={resultId} adding={showResumeForm}
        onCloseAdd={() => setShowResumeForm(false)} addButton={addResumeButton} />}

      {viewMode === 'interviews' && <CareerInterviews linkedId={resultId} linkedPanel={interviewPanel === 'prep' || interviewPanel === 'followup' ? interviewPanel : undefined} adding={showInterviewForm}
        onCloseAdd={() => setShowInterviewForm(false)} addButton={addInterviewButton}
        editFromOverview={overviewInterviewEdit} onCloseOverviewEdit={() => setOverviewInterviewEdit(null)} />}

      {viewMode === 'milestones' && <CareerMilestones linkedId={resultId} adding={showMilestoneForm}
        onCloseAdd={() => setShowMilestoneForm(false)} addButton={addMilestoneButton} />}

      {viewMode === 'impact' && <CareerImpact library={impact} year={year} linkedId={resultId} adding={showImpactForm}
        addButton={addImpactButton} onCloseAdd={() => setShowImpactForm(false)} />}

      {viewMode === 'applications' && <CareerApplications linkedId={resultId} adding={showApplicationForm}
        onCloseAdd={() => setShowApplicationForm(false)} addButton={addApplicationButton} />}
    </div>
  );
};

export default Career;
