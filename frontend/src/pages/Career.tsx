import { useState } from 'react';
import { isAxiosError } from 'axios';
import { format, parseISO } from 'date-fns';
import { Link, useSearchParams } from 'react-router-dom';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { fetchHistory } from '../utils/history';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import DetailPanel from '../components/DetailPanel';
import CardActions from '../components/CardActions';
import EmptyState from '../components/EmptyState';
import GroupedViews from '../components/GroupedViews';
import './Career.css';

const employmentGroups = [
  { label: 'Career Plan', items: [
    { id: 'dashboard', label: 'Overview' },
    { id: 'goals', label: 'Goals' },
    { id: 'skills', label: 'Skills Roadmap' },
    { id: 'milestones', label: 'Milestones' },
  ] },
  { label: 'Job Search', items: [
    { id: 'applications', label: 'Applications' },
    { id: 'resumes', label: 'Resume Versions' },
    { id: 'interviews', label: 'Interview Prep' },
  ] },
  { label: 'Work Record', items: [
    { id: 'roles', label: 'Role Tracking' },
    { id: 'feedback', label: 'Feedback' },
    { id: 'impact', label: 'Impact Notes' },
  ] },
] as const;
type EmploymentView = typeof employmentGroups[number]['items'][number]['id'];
type MutationNotice = { error: boolean; message: string };
const employmentViews = employmentGroups.flatMap<{ id: EmploymentView }>(group => group.items);

interface CareerGoalForm {
  title: string;
  description: string;
  target_date: string;
  status: 'active' | 'completed' | 'paused' | 'abandoned';
  priority: 'low' | 'medium' | 'high';
  category: string;
}

interface SkillForm {
  name: string;
  category: string;
  proficiency_level: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  target_level: 'beginner' | 'intermediate' | 'advanced' | 'expert' | '';
  notes: string;
  resources: string;
}

interface RoleForm {
  title: string;
  company: string;
  role_type: 'current' | 'next' | 'dream';
  description: string;
  requirements: string;
  salary_range: string;
  location: string;
  status: string;
  start_date: string;
  end_date: string;
  notes: string;
}

interface FeedbackNoteForm {
  source: string;
  feedback_type: 'general' | 'performance' | 'strength' | 'improvement' | 'career';
  content: string;
  received_date: string;
  action_items: string;
  tags: string;
}

interface ResumeVersionForm {
  version_name: string;
  description: string;
  target_role: string;
  last_updated: string;
  is_current: boolean;
  notes: string;
}

interface InterviewPrepForm {
  company: string;
  role: string;
  interview_date: string;
  interview_time: string;
  interview_time_zone: string;
  follow_up_local: string;
  follow_up_time_zone: string;
  interview_type: 'phone' | 'video' | 'onsite' | 'technical' | 'behavioral' | 'panel' | 'final' | '';
  stage: string;
  preparation_notes: string;
  questions_prepared: string;
  answers_prepared: string;
  feedback: string;
  outcome: 'pending' | 'passed' | 'failed' | 'withdrawn' | 'offer';
  follow_up_actions: string;
}

interface MilestoneForm {
  title: string;
  milestone_type: 'promotion' | 'role_change' | 'skill_achievement' | 'certification' | 'project_completion' | 'recognition' | 'other';
  achieved_date: string;
  description: string;
  impact: string;
  skills_gained: string;
  recognition: string;
}

interface CareerGoal {
  id: string;
  title: string;
  description: string | null;
  target_date: string | null;
  status: 'active' | 'completed' | 'paused' | 'abandoned';
  priority: 'low' | 'medium' | 'high';
  category: string | null;
  created_at: string;
  updated_at: string;
}

interface Skill {
  id: string;
  name: string;
  category: string | null;
  proficiency_level: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  target_level: 'beginner' | 'intermediate' | 'advanced' | 'expert' | null;
  notes: string | null;
  resources: string[];
  created_at: string;
  updated_at: string;
}

interface Role {
  id: string;
  title: string;
  company: string | null;
  role_type: 'current' | 'next' | 'dream';
  description: string | null;
  requirements: string[];
  salary_range: string | null;
  location: string | null;
  status: string | null;
  start_date: string | null;
  end_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface FeedbackNote {
  id: string;
  source: string;
  feedback_type: 'general' | 'performance' | 'strength' | 'improvement' | 'career';
  content: string;
  received_date: string;
  action_items: string[];
  tags: string[];
  created_at: string;
  updated_at: string;
}

interface ResumeVersion {
  id: string;
  version_name: string;
  description: string | null;
  file_url: string | null;
  target_role: string | null;
  last_updated: string;
  is_current: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface InterviewPrep {
  id: string;
  company: string;
  role: string;
  interview_date: string | null;
  interview_at?: string | null;
  interview_time_zone?: string | null;
  follow_up_at?: string | null;
  follow_up_completed_at?: string | null;
  follow_up_history?: { scheduled_at: string; time_zone: string | null; completed_at: string | null }[];
  follow_up_time_zone?: string | null;
  interview_type: 'phone' | 'video' | 'onsite' | 'technical' | 'behavioral' | 'panel' | 'final' | null;
  stage: string | null;
  preparation_notes: string | null;
  questions_prepared: string[];
  answers_prepared: string[];
  feedback: string | null;
  outcome: 'pending' | 'passed' | 'failed' | 'withdrawn' | 'offer';
  follow_up_actions: string[];
  created_at: string;
  updated_at: string;
}

interface CareerMilestone {
  id: string;
  title: string;
  milestone_type: 'promotion' | 'role_change' | 'skill_achievement' | 'certification' | 'project_completion' | 'recognition' | 'other';
  achieved_date: string;
  description: string | null;
  impact: string | null;
  skills_gained: string[];
  recognition: string | null;
  created_at: string;
  updated_at: string;
}

interface CareerProfile {
  id: string;
  user_id: string;
  current_theme: string | null;
  current_focus: string | null;
  updated_at: string;
}

interface ImpactNoteForm {
  title: string;
  description: string;
  impact_type: 'project' | 'metric' | 'problem_solved' | 'achievement' | 'recognition' | 'other';
  metrics: string;
  date_achieved: string;
  skills_demonstrated: string;
  tags: string;
}

interface ImpactNote {
  id: string;
  title: string;
  description: string;
  impact_type: 'project' | 'metric' | 'problem_solved' | 'achievement' | 'recognition' | 'other';
  metrics: string | null;
  date_achieved: string;
  skills_demonstrated: string[];
  tags: string[];
  created_at: string;
  updated_at: string;
}

interface ApplicationForm {
  company: string;
  role: string;
  stage: 'applied' | 'screening' | 'interview' | 'final' | 'offer' | 'rejected' | 'withdrawn';
  application_date: string;
  job_url: string;
  notes: string;
  salary_range: string;
  location: string;
}

interface Application {
  id: string;
  company: string;
  role: string;
  stage: 'applied' | 'screening' | 'interview' | 'final' | 'offer' | 'rejected' | 'withdrawn';
  application_date: string;
  job_url: string | null;
  notes: string | null;
  salary_range: string | null;
  location: string | null;
  created_at: string;
  updated_at: string;
}

const focusCareerRecord = (element: HTMLHeadingElement | null) => element?.focus();
function scheduleInput(instant?: string | null, zone?: string | null) {
  if (!instant || !zone) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function CareerScheduleTime({ date, zone }: { date: string; zone?: string | null }) {
  return <time dateTime={date}>{zone
    ? `${new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit' }).format(new Date(date))} (${zone})`
    : format(parseISO(date.slice(0, 10)), 'MMM d')}</time>;
}
const Career = () => {
  const [params] = useSearchParams();
  const resultId = params.get('record');
  const year = useHistoryYear()?.year ?? null;
  const [viewMode, setViewMode] = useUrlView(employmentViews, 'dashboard');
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
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [showRoleForm, setShowRoleForm] = useState(false);
  const [showFeedbackForm, setShowFeedbackForm] = useState(false);
  const [showResumeForm, setShowResumeForm] = useState(false);
  const [showInterviewForm, setShowInterviewForm] = useState(false);
  const [showMilestoneForm, setShowMilestoneForm] = useState(false);
  const [showImpactForm, setShowImpactForm] = useState(false);
  const [showApplicationForm, setShowApplicationForm] = useState(false);
  const [showProfileForm, setShowProfileForm] = useState(false);
  const [showQuickRoleForm, setShowQuickRoleForm] = useState(false);
  const [quickRoleTitle, setQuickRoleTitle] = useState('');
  const [quickRoleCompany, setQuickRoleCompany] = useState('');
  const [selectedGoal, setSelectedGoal] = useState<CareerGoal | null>(null);
  const [selectedSkill, setSelectedSkill] = useState<Skill | null>(null);
  const [selectedRole, setSelectedRole] = useState<Role | null>(null);
  const [selectedFeedback, setSelectedFeedback] = useState<FeedbackNote | null>(null);
  const [selectedResume, setSelectedResume] = useState<ResumeVersion | null>(null);
  const [selectedInterview, setSelectedInterview] = useState<InterviewPrep | null>(null);
  const [selectedMilestone, setSelectedMilestone] = useState<CareerMilestone | null>(null);
  const [selectedImpact, setSelectedImpact] = useState<ImpactNote | null>(null);
  const [selectedApplication, setSelectedApplication] = useState<Application | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const queryClient = useQueryClient();

  // Queries
  const { data: goals, isLoading: goalsLoading, error: goalsError } = useQuery<CareerGoal[]>({
    queryKey: ['career-goals'],
    queryFn: () => api.get('/career-goals').then(res => res.data),
    enabled: viewMode === 'goals',
  });

  const { data: skills, isLoading: skillsLoading, error: skillsError } = useQuery<Skill[]>({
    queryKey: ['skills'],
    queryFn: () => api.get('/skills').then(res => res.data),
    enabled: viewMode === 'skills',
  });

  const { data: roles, isLoading: rolesLoading, error: rolesError } = useQuery<Role[]>({
    queryKey: ['roles'],
    queryFn: () => api.get('/roles').then(res => res.data),
    enabled: viewMode === 'roles',
  });

  const { data: feedbackNotes, isLoading: feedbackLoading, error: feedbackError } = useQuery<FeedbackNote[]>({
    queryKey: ['feedback-notes', year],
    queryFn: ({ signal }) => fetchHistory<FeedbackNote>('/feedback-notes', year, signal),
    enabled: viewMode === 'feedback',
  });

  const { data: resumeVersions, isLoading: resumesLoading, error: resumesError } = useQuery<ResumeVersion[]>({
    queryKey: ['resume-versions', year],
    queryFn: ({ signal }) => fetchHistory<ResumeVersion>('/resume-versions', year, signal),
    enabled: viewMode === 'resumes',
  });

  const { data: interviewHistory, isLoading: interviewHistoryLoading, error: interviewHistoryError } = useQuery<InterviewPrep[]>({
    queryKey: ['interview-prep', year],
    queryFn: ({ signal }) => fetchHistory<InterviewPrep>('/interview-prep', year, signal),
    enabled: viewMode === 'interviews' || viewMode === 'dashboard',
  });
  const linkedInterview = useQuery({
    queryKey: ['interview-prep', 'record', resultId],
    enabled: viewMode === 'interviews' && !!resultId && !!interviewHistory && !interviewHistory.some(item => item.id === resultId),
    queryFn: async ({ signal }) => (await api.get<InterviewPrep>(`/interview-prep/${encodeURIComponent(resultId ?? '')}`, { signal })).data,
    retry: false,
  });
  const interviews = linkedInterview.data && !interviewHistory?.some(item => item.id === linkedInterview.data.id)
    ? [linkedInterview.data, ...(interviewHistory ?? [])] : interviewHistory;
  const interviewsLoading = interviewHistoryLoading || linkedInterview.isFetching && !linkedInterview.data;
  const interviewsError = interviewHistoryError;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const schedule = useQuery({
    queryKey: ['interview-prep', 'next-schedule', zone],
    enabled: viewMode === 'dashboard',
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => (await api.get<{
      interview: InterviewPrep; kind: 'interview' | 'follow-up'; date: string; zone: string | null;
    }[]>('/interview-prep/next-schedule', { signal, params: { zone } })).data[0] ?? null,
  });

  const { data: milestones, isLoading: milestonesLoading, error: milestonesError } = useQuery<CareerMilestone[]>({
    queryKey: ['career-milestones', year],
    queryFn: ({ signal }) => fetchHistory<CareerMilestone>('/career-milestones', year, signal),
    enabled: viewMode === 'milestones' || viewMode === 'dashboard',
  });

  const { data: profile, isLoading: profileLoading, isError: profileError } = useQuery<CareerProfile>({
    queryKey: ['career-profile'],
    queryFn: () => api.get('/career-profile').then(res => res.data),
    enabled: viewMode === 'dashboard',
  });

  const { data: impactNotes, isLoading: impactLoading, error: impactError } = useQuery<ImpactNote[]>({
    queryKey: ['impact-notes', year],
    queryFn: ({ signal }) => fetchHistory<ImpactNote>('/impact-notes', year, signal),
    enabled: viewMode === 'impact' || viewMode === 'dashboard',
  });

  const { data: applications, isLoading: applicationsLoading, error: applicationsError } = useQuery<Application[]>({
    queryKey: year === null ? ['applications'] : ['applications', year],
    queryFn: ({ signal }) => fetchHistory<Application>('/applications', year, signal),
    enabled: viewMode === 'applications' || viewMode === 'dashboard',
  });

  // Dashboard queries - need all data
  const { data: dashboardRoles, isLoading: overviewRolesLoading, error: overviewRolesError } = useQuery<Role[]>({
    queryKey: ['roles'],
    queryFn: () => api.get('/roles').then(res => res.data),
    enabled: viewMode === 'dashboard',
  });

  const { data: dashboardSkills, isLoading: overviewSkillsLoading, error: overviewSkillsError } = useQuery<Skill[]>({
    queryKey: ['skills'],
    queryFn: () => api.get('/skills').then(res => res.data),
    enabled: viewMode === 'dashboard',
  });

  // Forms
  const { register: registerGoal, handleSubmit: handleGoalSubmit, reset: resetGoal, setValue: setGoalValue } = useForm<CareerGoalForm>({
    defaultValues: {
      title: '',
      description: '',
      target_date: '',
      status: 'active',
      priority: 'medium',
      category: '',
    },
  });

  const { register: registerSkill, handleSubmit: handleSkillSubmit, reset: resetSkill, setValue: setSkillValue } = useForm<SkillForm>({
    defaultValues: {
      name: '',
      category: '',
      proficiency_level: 'beginner',
      target_level: '',
      notes: '',
      resources: '',
    },
  });

  const { register: registerRole, handleSubmit: handleRoleSubmit, reset: resetRole, setValue: setRoleValue } = useForm<RoleForm>({
    defaultValues: {
      title: '',
      company: '',
      role_type: 'next',
      description: '',
      requirements: '',
      salary_range: '',
      location: '',
      status: '',
      start_date: '',
      end_date: '',
      notes: '',
    },
  });

  const { register: registerFeedback, handleSubmit: handleFeedbackSubmit, reset: resetFeedback, setValue: setFeedbackValue } = useForm<FeedbackNoteForm>({
    defaultValues: {
      source: '',
      feedback_type: 'general',
      content: '',
      received_date: new Date().toISOString().split('T')[0],
      action_items: '',
      tags: '',
    },
  });

  const { register: registerResume, handleSubmit: handleResumeSubmit, reset: resetResume, setValue: setResumeValue } = useForm<ResumeVersionForm>({
    defaultValues: {
      version_name: '',
      description: '',
      target_role: '',
      last_updated: new Date().toISOString().split('T')[0],
      is_current: false,
      notes: '',
    },
  });

  const { register: registerInterview, handleSubmit: handleInterviewSubmit, reset: resetInterview, setValue: setInterviewValue } = useForm<InterviewPrepForm>({
    defaultValues: {
      company: '',
      role: '',
      interview_date: '',
      interview_time: '',
      interview_time_zone: '',
      follow_up_local: '',
      follow_up_time_zone: '',
      interview_type: '',
      stage: '',
      preparation_notes: '',
      questions_prepared: '',
      answers_prepared: '',
      feedback: '',
      outcome: 'pending',
      follow_up_actions: '',
    },
  });

  const { register: registerMilestone, handleSubmit: handleMilestoneSubmit, reset: resetMilestone, setValue: setMilestoneValue } = useForm<MilestoneForm>({
    defaultValues: {
      title: '',
      milestone_type: 'other',
      achieved_date: new Date().toISOString().split('T')[0],
      description: '',
      impact: '',
      skills_gained: '',
      recognition: '',
    },
  });

  const { register: registerImpact, handleSubmit: handleImpactSubmit, reset: resetImpact, setValue: setImpactValue } = useForm<ImpactNoteForm>({
    defaultValues: {
      title: '',
      description: '',
      impact_type: 'project',
      metrics: '',
      date_achieved: new Date().toISOString().split('T')[0],
      skills_demonstrated: '',
      tags: '',
    },
  });

  const { register: registerApplication, handleSubmit: handleApplicationSubmit, reset: resetApplication, setValue: setApplicationValue } = useForm<ApplicationForm>({
    defaultValues: {
      company: '',
      role: '',
      stage: 'applied',
      application_date: new Date().toISOString().split('T')[0],
      job_url: '',
      notes: '',
      salary_range: '',
      location: '',
    },
  });

  const { register: registerProfile, handleSubmit: handleProfileSubmit, setValue: setProfileValue } = useForm<{ current_theme: string; current_focus: string }>({
    defaultValues: {
      current_theme: '',
      current_focus: '',
    },
  });

  // Mutations
  const createGoalMutation = useMutation({
    mutationFn: (data: CareerGoalForm) => api.post('/career-goals', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['career-goals'] });
      resetGoal();
      setShowGoalForm(false);
    },
    ...mutationFeedback('Failed to create career goal'),
  });

  const updateGoalMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<CareerGoalForm> }) => api.put(`/career-goals/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['career-goals'] });
      resetGoal();
      setShowGoalForm(false);
      setIsEditing(false);
      setSelectedGoal(null);
    },
    ...mutationFeedback('Failed to update career goal'),
  });

  const deleteGoalMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/career-goals/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['career-goals'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Career goal deleted.' });
    },
    ...mutationFeedback('Failed to delete career goal'),
  });

  const createSkillMutation = useMutation({
    mutationFn: (data: SkillForm) => {
      const resourcesArray = data.resources ? data.resources.split(',').map(r => r.trim()).filter(Boolean) : [];
      return api.post('/skills', { ...data, resources: resourcesArray, target_level: data.target_level || null });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['skills'] });
      resetSkill();
      setShowSkillForm(false);
    },
    ...mutationFeedback('Failed to create skill'),
  });

  const updateSkillMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<SkillForm> }) => {
      const payload: any = { ...data };
      if (data.resources) {
        payload.resources = data.resources.split(',').map(r => r.trim()).filter(Boolean);
      }
      if (data.target_level === '') payload.target_level = null;
      return api.put(`/skills/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['skills'] });
      resetSkill();
      setShowSkillForm(false);
      setIsEditing(false);
      setSelectedSkill(null);
    },
    ...mutationFeedback('Failed to update skill'),
  });

  const deleteSkillMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/skills/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['skills'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Skill deleted.' });
    },
    ...mutationFeedback('Failed to delete skill'),
  });

  const createRoleMutation = useMutation({
    mutationFn: (data: RoleForm | any) => {
      // Handle requirements - if it's a string, convert to array; if array, use as is; if empty/undefined, use empty array
      let requirementsArray: string[] = [];
      if (data.requirements) {
        if (typeof data.requirements === 'string') {
          requirementsArray = data.requirements.split(',').map((r: string) => r.trim()).filter(Boolean);
        } else if (Array.isArray(data.requirements)) {
          requirementsArray = data.requirements;
        }
      }
      
      // Clean up the data - remove undefined values and convert empty strings to undefined
      const cleanData: any = {
        title: data.title,
        role_type: data.role_type,
        requirements: requirementsArray,
      };
      
      // Only include optional fields if they have values
      if (data.company) cleanData.company = data.company;
      if (data.description) cleanData.description = data.description;
      if (data.salary_range) cleanData.salary_range = data.salary_range;
      if (data.location) cleanData.location = data.location;
      if (data.status) cleanData.status = data.status;
      if (data.start_date) cleanData.start_date = data.start_date;
      if (data.end_date) cleanData.end_date = data.end_date;
      if (data.notes) cleanData.notes = data.notes;
      
      return api.post('/roles', cleanData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
      resetRole();
      setShowRoleForm(false);
      setShowQuickRoleForm(false);
      setQuickRoleTitle('');
      setQuickRoleCompany('');
    },
    ...mutationFeedback('Failed to create role'),
  });

  const quickCreateCurrentRole = () => {
    if (!quickRoleTitle.trim()) {
      setNotice(viewMode, { error: true, message: 'Please enter a role title.' });
      return;
    }
    // Check if there's already a current role - if so, update it; otherwise create new
    const existingCurrentRole = dashboardRoles?.find(r => r.role_type === 'current');
    const roleData: any = {
      title: quickRoleTitle.trim(),
      role_type: 'current',
      requirements: [],
    };
    
    // Only include company if it has a value
    if (quickRoleCompany.trim()) {
      roleData.company = quickRoleCompany.trim();
    }
    
    if (existingCurrentRole) {
      updateRoleMutation.mutate({
        id: existingCurrentRole.id,
        data: roleData,
      });
    } else {
      createRoleMutation.mutate(roleData);
    }
  };

  const updateRoleMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<RoleForm> | any }) => {
      const payload: any = {};
      
      // Handle requirements
      if (data.requirements !== undefined) {
        if (typeof data.requirements === 'string') {
          payload.requirements = data.requirements.split(',').map((r: string) => r.trim()).filter(Boolean);
        } else if (Array.isArray(data.requirements)) {
          payload.requirements = data.requirements;
        }
      }
      
      // Only include fields that are defined and not empty strings
      if (data.title !== undefined) payload.title = data.title;
      if (data.role_type !== undefined) payload.role_type = data.role_type;
      if (data.company !== undefined && data.company !== '') payload.company = data.company;
      if (data.description !== undefined && data.description !== '') payload.description = data.description;
      if (data.salary_range !== undefined && data.salary_range !== '') payload.salary_range = data.salary_range;
      if (data.location !== undefined && data.location !== '') payload.location = data.location;
      if (data.status !== undefined && data.status !== '') payload.status = data.status;
      if (data.start_date !== undefined && data.start_date !== '') payload.start_date = data.start_date;
      if (data.end_date !== undefined && data.end_date !== '') payload.end_date = data.end_date;
      if (data.notes !== undefined && data.notes !== '') payload.notes = data.notes;
      
      return api.put(`/roles/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
      setShowQuickRoleForm(false);
      setQuickRoleTitle('');
      setQuickRoleCompany('');
      resetRole();
      setShowRoleForm(false);
      setIsEditing(false);
      setSelectedRole(null);
    },
    ...mutationFeedback('Failed to update role'),
  });

  const deleteRoleMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/roles/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Role deleted.' });
    },
    ...mutationFeedback('Failed to delete role'),
  });

  const createFeedbackMutation = useMutation({
    mutationFn: (data: FeedbackNoteForm) => {
      const actionItemsArray = data.action_items ? data.action_items.split(',').map(a => a.trim()).filter(Boolean) : [];
      const tagsArray = data.tags ? data.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
      return api.post('/feedback-notes', { ...data, action_items: actionItemsArray, tags: tagsArray });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['feedback-notes'] });
      resetFeedback();
      setShowFeedbackForm(false);
    },
    ...mutationFeedback('Failed to create feedback note'),
  });

  const updateFeedbackMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<FeedbackNoteForm> }) => {
      const payload: any = { ...data };
      if (data.action_items) {
        payload.action_items = data.action_items.split(',').map(a => a.trim()).filter(Boolean);
      }
      if (data.tags) {
        payload.tags = data.tags.split(',').map(t => t.trim()).filter(Boolean);
      }
      return api.put(`/feedback-notes/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['feedback-notes'] });
      resetFeedback();
      setShowFeedbackForm(false);
      setIsEditing(false);
      setSelectedFeedback(null);
    },
    ...mutationFeedback('Failed to update feedback note'),
  });

  const deleteFeedbackMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/feedback-notes/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['feedback-notes'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Feedback note deleted.' });
    },
    ...mutationFeedback('Failed to delete feedback note'),
  });

  const createResumeMutation = useMutation({
    mutationFn: (data: ResumeVersionForm) => api.post('/resume-versions', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['resume-versions'] });
      resetResume();
      setShowResumeForm(false);
    },
    ...mutationFeedback('Failed to create resume version'),
  });

  const updateResumeMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<ResumeVersionForm> }) => api.put(`/resume-versions/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['resume-versions'] });
      resetResume();
      setShowResumeForm(false);
      setIsEditing(false);
      setSelectedResume(null);
    },
    ...mutationFeedback('Failed to update resume version'),
  });

  const deleteResumeMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/resume-versions/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['resume-versions'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Resume version deleted.' });
    },
    ...mutationFeedback('Failed to delete resume version'),
  });

  const createInterviewMutation = useMutation({
    mutationFn: (data: InterviewPrepForm) => {
      const questionsArray = data.questions_prepared ? data.questions_prepared.split('\n').map(q => q.trim()).filter(Boolean) : [];
      const answersArray = data.answers_prepared ? data.answers_prepared.split('\n').map(a => a.trim()).filter(Boolean) : [];
      const actionsArray = data.follow_up_actions ? data.follow_up_actions.split(',').map(a => a.trim()).filter(Boolean) : [];
      return api.post('/interview-prep', {
        ...data,
        interview_date: data.interview_date || null,
        interview_time: data.interview_time || null,
        interview_time_zone: data.interview_time_zone.trim() || null,
        follow_up_local: data.follow_up_local || null,
        follow_up_time_zone: data.follow_up_time_zone.trim() || null,
        questions_prepared: questionsArray,
        answers_prepared: answersArray,
        follow_up_actions: actionsArray,
        interview_type: data.interview_type || null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['interview-prep'] });
      resetInterview();
      setShowInterviewForm(false);
    },
    ...mutationFeedback('Failed to create interview prep'),
  });

  const updateInterviewMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<InterviewPrepForm> }) => {
      const payload: any = { ...data };
      for (const field of ['interview_date', 'interview_time', 'interview_time_zone', 'follow_up_local', 'follow_up_time_zone'] as const) {
        if (data[field] !== undefined) payload[field] = data[field].trim() || null;
      }
      if (data.questions_prepared) {
        payload.questions_prepared = data.questions_prepared.split('\n').map(q => q.trim()).filter(Boolean);
      }
      if (data.answers_prepared) {
        payload.answers_prepared = data.answers_prepared.split('\n').map(a => a.trim()).filter(Boolean);
      }
      if (data.follow_up_actions) {
        payload.follow_up_actions = data.follow_up_actions.split(',').map(a => a.trim()).filter(Boolean);
      }
      if (data.interview_type === '') payload.interview_type = null;
      return api.put(`/interview-prep/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['interview-prep'] });
      resetInterview();
      setShowInterviewForm(false);
      setIsEditing(false);
      setSelectedInterview(null);
    },
    ...mutationFeedback('Failed to update interview prep'),
  });

  const followUpMutation = useMutation({
    mutationFn: ({ interview, schedule }: { interview: InterviewPrep; schedule?: { local: string; zone: string } }) =>
      api.patch(`/interview-prep/${interview.id}/follow-up`, {
        action: schedule ? 'reschedule' : 'complete',
        scheduled_at: interview.follow_up_at,
        scheduled_zone: interview.follow_up_time_zone ?? null,
        ...(schedule && { follow_up_local: schedule.local, follow_up_time_zone: schedule.zone }),
      }),
    onSuccess: async (_response, { schedule }) => {
      await queryClient.invalidateQueries({ queryKey: ['interview-prep'] });
      setNotice('dashboard', { error: false, message: schedule ? 'Follow-up rescheduled.' : 'Follow-up completed.' });
    },
    ...mutationFeedback('Failed to update follow-up'),
  });

  const deleteInterviewMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/interview-prep/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['interview-prep'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Interview prep deleted.' });
    },
    ...mutationFeedback('Failed to delete interview prep'),
  });

  const createMilestoneMutation = useMutation({
    mutationFn: (data: MilestoneForm) => {
      const skillsArray = data.skills_gained ? data.skills_gained.split(',').map(s => s.trim()).filter(Boolean) : [];
      return api.post('/career-milestones', { ...data, skills_gained: skillsArray });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['career-milestones'] });
      resetMilestone();
      setShowMilestoneForm(false);
    },
    ...mutationFeedback('Failed to create milestone'),
  });

  const updateMilestoneMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<MilestoneForm> }) => {
      const payload: any = { ...data };
      if (data.skills_gained) {
        payload.skills_gained = data.skills_gained.split(',').map(s => s.trim()).filter(Boolean);
      }
      return api.put(`/career-milestones/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['career-milestones'] });
      resetMilestone();
      setShowMilestoneForm(false);
      setIsEditing(false);
      setSelectedMilestone(null);
    },
    ...mutationFeedback('Failed to update milestone'),
  });

  const deleteMilestoneMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/career-milestones/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['career-milestones'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Milestone deleted.' });
    },
    ...mutationFeedback('Failed to delete milestone'),
  });

  const createImpactMutation = useMutation({
    mutationFn: (data: ImpactNoteForm) => {
      const skillsArray = data.skills_demonstrated ? data.skills_demonstrated.split(',').map(s => s.trim()).filter(Boolean) : [];
      const tagsArray = data.tags ? data.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
      return api.post('/impact-notes', { ...data, skills_demonstrated: skillsArray, tags: tagsArray });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['impact-notes'] });
      resetImpact();
      setShowImpactForm(false);
    },
    ...mutationFeedback('Failed to create impact note'),
  });

  const updateImpactMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<ImpactNoteForm> }) => {
      const payload: any = { ...data };
      if (data.skills_demonstrated) {
        payload.skills_demonstrated = data.skills_demonstrated.split(',').map(s => s.trim()).filter(Boolean);
      }
      if (data.tags) {
        payload.tags = data.tags.split(',').map(t => t.trim()).filter(Boolean);
      }
      return api.put(`/impact-notes/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['impact-notes'] });
      resetImpact();
      setShowImpactForm(false);
      setIsEditing(false);
      setSelectedImpact(null);
    },
    ...mutationFeedback('Failed to update impact note'),
  });

  const deleteImpactMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/impact-notes/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['impact-notes'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Impact note deleted.' });
    },
    ...mutationFeedback('Failed to delete impact note'),
  });

  const createApplicationMutation = useMutation({
    mutationFn: (data: ApplicationForm) => api.post('/applications', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['applications'] });
      resetApplication();
      setShowApplicationForm(false);
    },
    ...mutationFeedback('Failed to create application'),
  });

  const updateApplicationMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<ApplicationForm> }) => api.put(`/applications/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['applications'] });
      resetApplication();
      setShowApplicationForm(false);
      setIsEditing(false);
      setSelectedApplication(null);
    },
    ...mutationFeedback('Failed to update application'),
  });

  const deleteApplicationMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/applications/${id}`),
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['applications'] });
      setNotice(origin ?? viewMode, { error: false, message: 'Application deleted.' });
    },
    ...mutationFeedback('Failed to delete application'),
  });

  const updateCareerProfile = useMutation({
    mutationFn: (data: { current_theme: string; current_focus: string }) => api.put('/career-profile', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['career-profile'] });
      setShowProfileForm(false);
    },
    ...mutationFeedback('Failed to update career focus'),
  });

  // Handlers
  const handleCreateGoal = () => {
    setShowGoalForm(true);
    setIsEditing(false);
    setSelectedGoal(null);
    resetGoal({ title: '', description: '', target_date: '', status: 'active', priority: 'medium', category: '' });
  };

  const handleEditGoal = (goal: CareerGoal) => {
    setSelectedGoal(goal);
    setIsEditing(true);
    setShowGoalForm(true);
    setGoalValue('title', goal.title);
    setGoalValue('description', goal.description || '');
    setGoalValue('target_date', goal.target_date || '');
    setGoalValue('status', goal.status);
    setGoalValue('priority', goal.priority);
    setGoalValue('category', goal.category || '');
  };

  const handleCreateSkill = () => {
    setShowSkillForm(true);
    setIsEditing(false);
    setSelectedSkill(null);
    resetSkill({ name: '', category: '', proficiency_level: 'beginner', target_level: '', notes: '', resources: '' });
  };

  const handleEditSkill = (skill: Skill) => {
    setSelectedSkill(skill);
    setIsEditing(true);
    setShowSkillForm(true);
    setSkillValue('name', skill.name);
    setSkillValue('category', skill.category || '');
    setSkillValue('proficiency_level', skill.proficiency_level);
    setSkillValue('target_level', skill.target_level || '');
    setSkillValue('notes', skill.notes || '');
    setSkillValue('resources', skill.resources?.join(', ') || '');
  };

  const handleCreateRole = () => {
    setShowRoleForm(true);
    setIsEditing(false);
    setSelectedRole(null);
    resetRole({ title: '', company: '', role_type: 'next', description: '', requirements: '', salary_range: '', location: '', status: '', start_date: '', end_date: '', notes: '' });
  };

  const handleEditRole = (role: Role) => {
    setSelectedRole(role);
    setIsEditing(true);
    setShowRoleForm(true);
    setRoleValue('title', role.title);
    setRoleValue('company', role.company || '');
    setRoleValue('role_type', role.role_type);
    setRoleValue('description', role.description || '');
    setRoleValue('requirements', role.requirements?.join(', ') || '');
    setRoleValue('salary_range', role.salary_range || '');
    setRoleValue('location', role.location || '');
    setRoleValue('status', role.status || '');
    setRoleValue('start_date', role.start_date || '');
    setRoleValue('end_date', role.end_date || '');
    setRoleValue('notes', role.notes || '');
  };

  const handleCreateFeedback = () => {
    setShowFeedbackForm(true);
    setIsEditing(false);
    setSelectedFeedback(null);
    resetFeedback({ source: '', feedback_type: 'general', content: '', received_date: new Date().toISOString().split('T')[0], action_items: '', tags: '' });
  };

  const handleEditFeedback = (feedback: FeedbackNote) => {
    setSelectedFeedback(feedback);
    setIsEditing(true);
    setShowFeedbackForm(true);
    setFeedbackValue('source', feedback.source);
    setFeedbackValue('feedback_type', feedback.feedback_type);
    setFeedbackValue('content', feedback.content);
    setFeedbackValue('received_date', feedback.received_date);
    setFeedbackValue('action_items', feedback.action_items?.join(', ') || '');
    setFeedbackValue('tags', feedback.tags?.join(', ') || '');
  };

  const handleCreateResume = () => {
    setShowResumeForm(true);
    setIsEditing(false);
    setSelectedResume(null);
    resetResume({ version_name: '', description: '', target_role: '', last_updated: new Date().toISOString().split('T')[0], is_current: false, notes: '' });
  };

  const handleEditResume = (resume: ResumeVersion) => {
    setSelectedResume(resume);
    setIsEditing(true);
    setShowResumeForm(true);
    setResumeValue('version_name', resume.version_name);
    setResumeValue('description', resume.description || '');
    setResumeValue('target_role', resume.target_role || '');
    setResumeValue('last_updated', resume.last_updated);
    setResumeValue('is_current', resume.is_current);
    setResumeValue('notes', resume.notes || '');
  };

  const handleCreateInterview = () => {
    setShowInterviewForm(true);
    setIsEditing(false);
    setSelectedInterview(null);
    resetInterview();
  };

  const handleEditInterview = (interview: InterviewPrep) => {
    setSelectedInterview(interview);
    setIsEditing(true);
    setShowInterviewForm(true);
    setInterviewValue('company', interview.company);
    setInterviewValue('role', interview.role);
    setInterviewValue('interview_date', interview.interview_date?.slice(0, 10) ?? '');
    setInterviewValue('interview_time', scheduleInput(interview.interview_at, interview.interview_time_zone).slice(11));
    setInterviewValue('interview_time_zone', interview.interview_time_zone ?? '');
    setInterviewValue('follow_up_local', scheduleInput(interview.follow_up_at, interview.follow_up_time_zone));
    setInterviewValue('follow_up_time_zone', interview.follow_up_time_zone ?? '');
    setInterviewValue('interview_type', interview.interview_type || '');
    setInterviewValue('stage', interview.stage || '');
    setInterviewValue('preparation_notes', interview.preparation_notes || '');
    setInterviewValue('questions_prepared', interview.questions_prepared?.join('\n') || '');
    setInterviewValue('answers_prepared', interview.answers_prepared?.join('\n') || '');
    setInterviewValue('feedback', interview.feedback || '');
    setInterviewValue('outcome', interview.outcome);
    setInterviewValue('follow_up_actions', interview.follow_up_actions?.join(', ') || '');
  };

  const handleCreateMilestone = () => {
    setShowMilestoneForm(true);
    setIsEditing(false);
    setSelectedMilestone(null);
    resetMilestone({ title: '', milestone_type: 'other', achieved_date: new Date().toISOString().split('T')[0], description: '', impact: '', skills_gained: '', recognition: '' });
  };

  const handleEditMilestone = (milestone: CareerMilestone) => {
    setSelectedMilestone(milestone);
    setIsEditing(true);
    setShowMilestoneForm(true);
    setMilestoneValue('title', milestone.title);
    setMilestoneValue('milestone_type', milestone.milestone_type);
    setMilestoneValue('achieved_date', milestone.achieved_date);
    setMilestoneValue('description', milestone.description || '');
    setMilestoneValue('impact', milestone.impact || '');
    setMilestoneValue('skills_gained', milestone.skills_gained?.join(', ') || '');
    setMilestoneValue('recognition', milestone.recognition || '');
  };

  const handleEditImpact = (impact: ImpactNote) => {
    setSelectedImpact(impact);
    setIsEditing(true);
    setShowImpactForm(true);
    setImpactValue('title', impact.title);
    setImpactValue('description', impact.description);
    setImpactValue('impact_type', impact.impact_type);
    setImpactValue('metrics', impact.metrics || '');
    setImpactValue('date_achieved', impact.date_achieved);
    setImpactValue('skills_demonstrated', impact.skills_demonstrated?.join(', ') || '');
    setImpactValue('tags', impact.tags?.join(', ') || '');
  };

  const handleEditApplication = (application: Application) => {
    setSelectedApplication(application);
    setIsEditing(true);
    setShowApplicationForm(true);
    setApplicationValue('company', application.company);
    setApplicationValue('role', application.role);
    setApplicationValue('stage', application.stage);
    setApplicationValue('application_date', application.application_date);
    setApplicationValue('job_url', application.job_url || '');
    setApplicationValue('notes', application.notes || '');
    setApplicationValue('salary_range', application.salary_range || '');
    setApplicationValue('location', application.location || '');
  };

  const onGoalSubmit = (data: CareerGoalForm) => {
    if (isEditing && selectedGoal) {
      updateGoalMutation.mutate({ id: selectedGoal.id, data });
    } else {
      createGoalMutation.mutate(data);
    }
  };

  const onSkillSubmit = (data: SkillForm) => {
    if (isEditing && selectedSkill) {
      updateSkillMutation.mutate({ id: selectedSkill.id, data });
    } else {
      createSkillMutation.mutate(data);
    }
  };

  const onRoleSubmit = (data: RoleForm) => {
    if (isEditing && selectedRole) {
      updateRoleMutation.mutate({ id: selectedRole.id, data });
    } else {
      createRoleMutation.mutate(data);
    }
  };

  const onFeedbackSubmit = (data: FeedbackNoteForm) => {
    if (isEditing && selectedFeedback) {
      updateFeedbackMutation.mutate({ id: selectedFeedback.id, data });
    } else {
      createFeedbackMutation.mutate(data);
    }
  };

  const onResumeSubmit = (data: ResumeVersionForm) => {
    if (isEditing && selectedResume) {
      updateResumeMutation.mutate({ id: selectedResume.id, data });
    } else {
      createResumeMutation.mutate(data);
    }
  };

  const onInterviewSubmit = (data: InterviewPrepForm) => {
    if (isEditing && selectedInterview) {
      updateInterviewMutation.mutate({ id: selectedInterview.id, data });
    } else {
      createInterviewMutation.mutate(data);
    }
  };

  const onMilestoneSubmit = (data: MilestoneForm) => {
    if (isEditing && selectedMilestone) {
      updateMilestoneMutation.mutate({ id: selectedMilestone.id, data });
    } else {
      createMilestoneMutation.mutate(data);
    }
  };

  const onImpactSubmit = (data: ImpactNoteForm) => {
    if (isEditing && selectedImpact) {
      updateImpactMutation.mutate({ id: selectedImpact.id, data });
    } else {
      createImpactMutation.mutate(data);
    }
  };

  const onApplicationSubmit = (data: ApplicationForm) => {
    if (isEditing && selectedApplication) {
      updateApplicationMutation.mutate({ id: selectedApplication.id, data });
    } else {
      createApplicationMutation.mutate(data);
    }
  };

  const oldestOpenApplication = viewMode === 'dashboard' ? applications
    ?.filter(application => application.stage !== 'rejected' && application.stage !== 'withdrawn')
    .sort((a, b) => a.application_date.localeCompare(b.application_date) || a.id.localeCompare(b.id))[0] : undefined;
  const nextSchedule = schedule.data;
  const currentRole = dashboardRoles?.find(role => role.role_type === 'current');
  const hasFocus = Boolean(profile?.current_theme || profile?.current_focus);
  const addApplication = () => {
    setShowApplicationForm(true);
    setIsEditing(false);
    setSelectedApplication(null);
    resetApplication();
  };
  const editFocus = () => {
    setProfileValue('current_theme', profile?.current_theme || '');
    setProfileValue('current_focus', profile?.current_focus || '');
    setShowProfileForm(true);
  };
  const applicationSearch = new URLSearchParams(params);
  applicationSearch.set('view', 'applications');
  if (oldestOpenApplication) applicationSearch.set('record', oldestOpenApplication.id);
  const scheduleSearch = new URLSearchParams(params);
  scheduleSearch.set('view', 'interviews');
  if (nextSchedule) scheduleSearch.set('record', nextSchedule.interview.id);
  const emptyOverviewViews = ([
    ['roles', 'Roles', dashboardRoles, overviewRolesError],
    ['skills', 'Skills', dashboardSkills, overviewSkillsError],
    ['impact', 'Impact', impactNotes, impactError],
    ['interviews', 'Interviews', interviews, interviewsError],
    ['milestones', 'Milestones', milestones, milestonesError],
  ] as const).filter(([, , entries, error]) => entries && !entries.length && !error);
  const notice = notices[viewMode];
  const history = {
    dashboard: null,
    goals: { key: 'career-goals', label: 'career goals', error: goalsError, records: goals },
    skills: { key: 'skills', label: 'skills', error: skillsError, records: skills },
    roles: { key: 'roles', label: 'roles', error: rolesError, records: roles },
    feedback: { key: 'feedback-notes', label: 'feedback notes', error: feedbackError, records: feedbackNotes },
    resumes: { key: 'resume-versions', label: 'resume versions', error: resumesError, records: resumeVersions },
    interviews: { key: 'interview-prep', label: 'interview prep', error: interviewsError, records: interviews },
    milestones: { key: 'career-milestones', label: 'milestones', error: milestonesError, records: milestones },
    impact: { key: 'impact-notes', label: 'impact notes', error: impactError, records: impactNotes },
    applications: { key: 'applications', label: 'applications', error: applicationsError, records: applications },
  }[viewMode];
  const recordActions = (record: { id: string }, kind: string, name: string,
    edit: () => void, mutation: { isPending: boolean; mutate: (id: string) => void }) => (
    <CardActions name={name}>{close => <>
      <button type="button" className="btn-secondary" disabled={mutation.isPending}
        onClick={() => { close(); edit(); }}>Edit</button>
      <ConfirmButton className="btn-secondary career-delete" disabled={mutation.isPending}
        aria-label={`Delete ${kind}: ${name}`} confirmationTitle={`Delete ${kind} "${name}"?`}
        consequence="This cannot be undone." confirmLabel={`Delete ${kind}`}
        onConfirm={() => { close(); mutation.mutate(record.id); }}>Delete</ConfirmButton>
    </>}</CardActions>
  );

  return (
    <div className="career">
      <div className="page-header history-heading">
        <h1>Employment</h1>
        {viewMode !== 'dashboard' && viewMode !== 'skills' && viewMode !== 'goals' && <HistoryYearPicker />}
      </div>

      <GroupedViews label="Employment views" groups={employmentGroups} active={viewMode} onChange={setViewMode}
        primary={['dashboard', 'applications', 'goals']} />

      {!history?.error && !!history?.records?.length && <div className="grouped-view-actions">
        {viewMode === 'goals' && <button onClick={handleCreateGoal} className="btn-primary">+ New Goal</button>}
        {viewMode === 'skills' && <button onClick={handleCreateSkill} className="btn-primary">+ Add Skill</button>}
        {viewMode === 'roles' && <button onClick={handleCreateRole} className="btn-primary">+ Add Role</button>}
        {viewMode === 'feedback' && <button onClick={handleCreateFeedback} className="btn-primary">+ Add Feedback</button>}
        {viewMode === 'resumes' && <button onClick={handleCreateResume} className="btn-primary">+ New Resume</button>}
        {viewMode === 'interviews' && <button onClick={handleCreateInterview} className="btn-primary">+ New Interview</button>}
        {viewMode === 'milestones' && <button onClick={handleCreateMilestone} className="btn-primary">+ Add Milestone</button>}
        {viewMode === 'impact' && <button onClick={() => { setShowImpactForm(true); setIsEditing(false); setSelectedImpact(null); resetImpact(); }} className="btn-primary">+ Add Impact</button>}
        {viewMode === 'applications' && <button onClick={addApplication} className="btn-primary">+ Add Application</button>}
      </div>}
      {history?.error && <ErrorMessage
        message={`Could not ${history.records?.length ? 'refresh' : 'load'} ${history.label}.${history.records?.length ? ' Showing previously loaded records.' : ''}`}
        onRetry={() => queryClient.invalidateQueries({ queryKey: [history.key] })} />}
      {notice && (notice.error
        ? <ErrorMessage message={notice.message} onDismiss={() => setNotice(viewMode)} />
        : <p role="status">{notice.message}</p>)}

      {/* Dashboard View */}
      {viewMode === 'dashboard' && (
        <>
          <section className="dashboard-section career-follow-up" aria-labelledby="career-follow-up-title">
            <div>
              <h2 id="career-follow-up-title">{nextSchedule ? `Next ${nextSchedule.kind}` : schedule.isSuccess && oldestOpenApplication ? 'Application follow-up' : 'Next step'}</h2>
              {schedule.isPending && <p role="status">Checking scheduled follow-ups…</p>}
              {schedule.isError && <ErrorMessage message={nextSchedule ? 'Could not refresh the schedule. Showing the last loaded item.' : 'Could not load schedule.'}
                onRetry={() => void schedule.refetch()} />}
              {applicationsLoading && <p role="status">Loading applications...</p>}
              {applicationsError && <ErrorMessage message={oldestOpenApplication
                ? 'Could not refresh applications. Showing the last loaded follow-up.'
                : 'Could not load applications.'}
                onRetry={() => queryClient.invalidateQueries({ queryKey: ['applications'] })} />}
              {nextSchedule && <p><strong>{nextSchedule.interview.role} at {nextSchedule.interview.company}</strong>
                {' · '}<CareerScheduleTime date={nextSchedule.date} zone={nextSchedule.zone} />
                {nextSchedule.kind === 'follow-up' && Date.parse(nextSchedule.date) < Date.now() && ' · Overdue'}
                {!nextSchedule.zone && ' · Time not set'}</p>}
              {!nextSchedule && schedule.isSuccess && oldestOpenApplication && (
                <p>Oldest open application: <strong>{oldestOpenApplication.role} at {oldestOpenApplication.company}</strong>
                  {' '}({oldestOpenApplication.stage}, applied <time dateTime={oldestOpenApplication.application_date.slice(0, 10)}>
                    {format(parseISO(oldestOpenApplication.application_date.slice(0, 10)), 'MMM d')}</time>).</p>
              )}
            </div>
            <div className="grouped-view-actions">
              {nextSchedule ? <Link className="btn-primary" to={{ search: scheduleSearch.toString() }}>
                Open {nextSchedule.kind}
              </Link> : !schedule.isSuccess ? null : oldestOpenApplication ? <Link className="btn-primary" to={{ search: applicationSearch.toString() }}>
                Open application
              </Link> : !applicationsLoading && !applicationsError && <button type="button" className="btn-primary" onClick={() => {
                addApplication();
                setViewMode('applications');
              }}>Add application</button>}
              {nextSchedule?.kind === 'follow-up' && <>
                <ConfirmButton className="btn-secondary" disabled={followUpMutation.isPending}
                  confirmationTitle="Mark this follow-up complete?" consequence="The original schedule and interview outcome will be kept."
                  confirmLabel="Mark complete" onConfirm={() => followUpMutation.mutate({ interview: nextSchedule.interview })}>
                  Mark follow-up complete
                </ConfirmButton>
                <DetailPanel title="Reschedule follow-up" trigger="Reschedule follow-up">{close => <form onSubmit={event => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  followUpMutation.mutate({ interview: nextSchedule.interview,
                    schedule: { local: String(data.get('date')), zone: String(data.get('zone')).trim() },
                  }, { onSuccess: close });
                }}>
                  <label>New follow-up date and time <input name="date" type="datetime-local" required
                    defaultValue={scheduleInput(nextSchedule.date, nextSchedule.zone)} /></label>
                  <label>Time zone (for example America/New_York) <input name="zone" required
                    defaultValue={nextSchedule.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} /></label>
                  {followUpMutation.isError && followUpMutation.variables.schedule &&
                    <ErrorMessage message={notices.dashboard?.message ?? 'Could not reschedule this follow-up.'} />}
                  <button type="submit" className="btn-primary" disabled={followUpMutation.isPending}>Save new time</button>
                </form>}</DetailPanel>
              </>}
              {nextSchedule?.kind === 'interview' && <button type="button" className="btn-secondary" onClick={() => {
                handleEditInterview(nextSchedule.interview);
                setViewMode('interviews');
              }}>Reschedule interview</button>}
            </div>
          </section>
          <div className="career-dashboard">
            {(hasFocus || showProfileForm || profileError) && <section className="dashboard-section" aria-labelledby="career-focus-title">
              <div className="career-summary-heading">
                <h2 id="career-focus-title">Career Focus</h2>
                {!profileLoading && !profileError && (hasFocus
                  ? <CardActions name="Career Focus">{close => <button type="button" className="btn-secondary"
                    onClick={() => { close(); editFocus(); }}>Edit career focus</button>}</CardActions>
                  : <button type="button" className="btn-secondary" aria-expanded={showProfileForm} onClick={editFocus}>Set career focus</button>)}
              </div>
              {profileLoading ? <p role="status">Loading career focus…</p> :
                profileError ? <ErrorMessage message="Career focus unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['career-profile'] })} /> :
                  hasFocus ? <>
                    {profile?.current_theme && <p><strong>{profile.current_theme}</strong></p>}
                    {profile?.current_focus && <details><summary>View focus</summary><p>{profile.current_focus}</p></details>}
                  </> : <p>No career focus set.</p>}
              {showProfileForm && (
                <form onSubmit={handleProfileSubmit(data => updateCareerProfile.mutate(data))} className="career-form">
                  <h3>Edit career focus</h3>
                  <div className="form-group">
                    <label htmlFor="career-current-theme">Current Theme</label>
                    <input id="career-current-theme" autoFocus type="text" {...registerProfile('current_theme')} placeholder="e.g., Interview readiness" />
                  </div>
                  <div className="form-group">
                    <label htmlFor="career-current-focus">Current Focus</label>
                    <textarea id="career-current-focus" rows={3} {...registerProfile('current_focus')} placeholder="Description of your current career focus/season" />
                  </div>
                  <div style={{ display: 'flex', gap: '1rem' }}>
                    <button type="submit" className="btn-primary" disabled={updateCareerProfile.isPending}>Save</button>
                    <button type="button" onClick={() => setShowProfileForm(false)} className="btn-secondary">Cancel</button>
                  </div>
                </form>
              )}
            </section>}

              {/* Role Trajectory */}
              {(overviewRolesError || Boolean(dashboardRoles?.length) || showQuickRoleForm) &&
              <div className={`dashboard-section${showQuickRoleForm ? ' career-role-open' : ''}`}>
                <div className="career-summary-heading">
                  <h2>Role Trajectory</h2>
                  {!overviewRolesLoading && !overviewRolesError && <button
                    type="button"
                    aria-expanded={showQuickRoleForm}
                    onClick={() => { 
                      setShowQuickRoleForm(!showQuickRoleForm);
                      if (currentRole) {
                        setQuickRoleTitle(currentRole.title);
                        setQuickRoleCompany(currentRole.company || '');
                      } else {
                        setQuickRoleTitle('');
                        setQuickRoleCompany('');
                      }
                    }} 
                    className="btn-secondary"
                  >
                    {currentRole ? 'Update Current Role' : 'Set Current Role'}
                  </button>}
                </div>
                {overviewRolesLoading ? <p role="status">Loading roles…</p> :
                  overviewRolesError ? <ErrorMessage message="Roles unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['roles'] })} /> :
                    currentRole ? <p><strong>{currentRole.title}</strong>{currentRole.company && ` at ${currentRole.company}`}</p> : <p>No current role set.</p>}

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
                        disabled={createRoleMutation.isPending || updateRoleMutation.isPending}
                        style={{ fontSize: '0.875rem', padding: '0.5rem 1rem' }}
                      >
                        {createRoleMutation.isPending || updateRoleMutation.isPending ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        onClick={() => {
                          setShowQuickRoleForm(false);
                          setQuickRoleTitle('');
                          setQuickRoleCompany('');
                        }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.5rem 1rem' }}
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => {
                          setViewMode('roles');
                          handleCreateRole();
                          setRoleValue('role_type', 'current');
                          if (quickRoleTitle) setRoleValue('title', quickRoleTitle);
                          if (quickRoleCompany) setRoleValue('company', quickRoleCompany);
                        }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.5rem 1rem' }}
                      >
                        More Options
                      </button>
                    </div>
                  </div>
                )}

                {!overviewRolesError && dashboardRoles && dashboardRoles.length > 0 ? (
                  <details><summary>View roles ({dashboardRoles.length})</summary>
                  <div style={{ display: 'grid', gap: '1rem' }}>
                    {dashboardRoles.filter(r => r.role_type === 'current').map(role => (
                        <div key={role.id} style={{ padding: '1rem', background: 'var(--info-bg)', borderRadius: '8px', border: '2px solid var(--primary)' }}>
                          <strong>Current:</strong> {role.title} {role.company && `at ${role.company}`}
                          {role.location && <span style={{ color: 'var(--text-light)', marginLeft: '0.5rem' }}>• {role.location}</span>}
                          <CardActions name={role.title}>{close => <>
                          <button
                            onClick={() => {
                              close();
                              setShowQuickRoleForm(true);
                              setQuickRoleTitle(role.title);
                              setQuickRoleCompany(role.company || '');
                            }}
                            className="btn-secondary"
                            style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem', marginLeft: '1rem' }}
                          >
                            Quick Edit
                          </button>
                          <button
                            onClick={() => {
                              close();
                              setViewMode('roles');
                              handleEditRole(role);
                            }}
                            className="btn-secondary"
                            style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem', marginLeft: '0.5rem' }}
                          >
                            Full Edit
                          </button>
                          </>}</CardActions>
                        </div>
                      ))}
                    {dashboardRoles.filter(r => r.role_type === 'next').map(role => (
                      <div key={role.id}><strong>Next:</strong> {role.title} {role.company && `at ${role.company}`}</div>
                    ))}
                    {dashboardRoles.filter(r => r.role_type === 'dream').map(role => (
                      <div key={role.id}><strong>Dream:</strong> {role.title} {role.company && `at ${role.company}`}</div>
                    ))}
                  </div>
                  </details>
                ) : null}
              </div>}

              {/* Skills Roadmap */}
              {(overviewSkillsError || !!dashboardSkills?.length) && <div className="dashboard-section">
                <h2>Skills Roadmap</h2>
                {overviewSkillsLoading ? <p role="status">Loading skills…</p> :
                  overviewSkillsError ? <ErrorMessage message="Skills unavailable." onRetry={() => queryClient.invalidateQueries({ queryKey: ['skills'] })} /> :
                  dashboardSkills && dashboardSkills.length > 0 ? (
                  <div style={{ display: 'grid', gap: '0.75rem' }}>
                    {dashboardSkills.slice(0, 1).map(skill => {
                      const levels = ['beginner', 'intermediate', 'advanced', 'expert'];
                      const currentLevel = levels.indexOf(skill.proficiency_level);
                      const targetLevel = skill.target_level ? levels.indexOf(skill.target_level) : currentLevel;
                      const progress = targetLevel > currentLevel ? ((currentLevel + 1) / (targetLevel + 1)) * 100 : 100;
                      return (
                        <div key={skill.id}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                            <span>{skill.name}</span>
                            <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>{Math.round(progress)}%</span>
                          </div>
                          <div style={{ width: '100%', height: '8px', background: 'var(--border)', borderRadius: '4px', overflow: 'hidden' }}>
                            <div style={{ width: `${progress}%`, height: '100%', background: 'var(--primary)', transition: 'width 0.3s' }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : <p>No skills tracked yet.</p>}
                <button type="button" className="btn-secondary" onClick={() => setViewMode('skills')}>View skills</button>
              </div>}

              {/* Recent Career Wins */}
              {(impactError || !!impactNotes?.length) && <div className="dashboard-section">
                <h2>Recent Career Wins</h2>
                {impactLoading ? <p role="status">Loading wins…</p> :
                  impactError ? <p role="alert">Wins unavailable.</p> : impactNotes && impactNotes.length > 0 ? (
                  <div style={{ display: 'grid', gap: '0.75rem' }}>
                    {impactNotes.slice(0, 1).map(impact => (
                      <div key={impact.id} style={{ padding: '0.75rem', background: 'var(--info-bg)', borderRadius: '4px' }}>
                        <strong>✔ {impact.title}</strong>
                        {impact.metrics && <span style={{ marginLeft: '0.5rem', color: 'var(--text-light)' }}>({impact.metrics})</span>}
                      </div>
                    ))}
                  </div>
                ) : <p>No wins logged yet.</p>}
                <button type="button" className="btn-secondary" onClick={() => setViewMode('impact')}>View wins</button>
              </div>}

              {/* Interview & Prep Notes */}
              {(interviewsError || !!interviews?.length) && <div className="dashboard-section">
                <h2>Interview & Prep Notes</h2>
                {interviewsLoading ? <p role="status">Loading interviews…</p> :
                  interviewsError ? <p role="alert">Interviews unavailable.</p> : interviews && interviews.length > 0 ? (
                  <div style={{ display: 'grid', gap: '0.75rem' }}>
                    {interviews.slice(0, 1).map(interview => (
                      <div key={interview.id} style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                        • {interview.company} - {interview.role} ({interview.outcome})
                      </div>
                    ))}
                  </div>
                ) : <p>No interviews logged yet.</p>}
                <button type="button" className="btn-secondary" onClick={() => setViewMode('interviews')}>View interviews</button>
              </div>}

              {/* Milestones */}
              {(milestonesError || !!milestones?.length) && <div className="dashboard-section">
                <h2>Milestones</h2>
                {milestonesLoading ? <p role="status">Loading milestones…</p> :
                  milestonesError ? <p role="alert">Milestones unavailable.</p> : milestones && milestones.length > 0 ? (
                  <div style={{ display: 'grid', gap: '0.75rem' }}>
                    {milestones.slice(0, 1).map(milestone => (
                      <div key={milestone.id} style={{ fontSize: '0.875rem' }}>
                        ☐ {milestone.title} ({new Date(milestone.achieved_date).toLocaleDateString()})
                      </div>
                    ))}
                  </div>
                ) : <p>No milestones logged yet.</p>}
                <button type="button" className="btn-secondary" onClick={() => setViewMode('milestones')}>View milestones</button>
              </div>}
            </div>
            {((!hasFocus && !profileLoading && !profileError && !showProfileForm) || emptyOverviewViews.length > 0) &&
              <nav className="career-overview-links" aria-label="Employment setup">
                {!hasFocus && !profileLoading && !profileError && !showProfileForm &&
                  <button type="button" onClick={editFocus}>Set career focus</button>}
                {emptyOverviewViews.map(([id, label]) => <Link key={id} to={{ search: `?view=${id}` }}>{label}</Link>)}
              </nav>}
            {(profileLoading || overviewRolesLoading || overviewSkillsLoading || impactLoading || interviewsLoading || milestonesLoading) &&
              <p role="status">Loading employment summaries…</p>}
        </>
      )}

      {/* Career Goals View */}
      {viewMode === 'goals' && (
        <>
          {showGoalForm && (
            <form onSubmit={handleGoalSubmit(onGoalSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Career Goal' : 'New Career Goal'}</h3>
              <div className="form-group">
                <label htmlFor="career-goal-title">Title *</label>
                <input id="career-goal-title" autoFocus={!goals?.length} type="text" {...registerGoal('title', { required: true })} />
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea rows={3} {...registerGoal('description')} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Target Date</label>
                  <input type="date" {...registerGoal('target_date')} />
                </div>
                <div className="form-group">
                  <label>Status</label>
                  <select {...registerGoal('status')}>
                    <option value="active">Active</option>
                    <option value="completed">Completed</option>
                    <option value="paused">Paused</option>
                    <option value="abandoned">Abandoned</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Priority</label>
                  <select {...registerGoal('priority')}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Category</label>
                  <input type="text" {...registerGoal('category')} placeholder="e.g., Promotion, Skill Development" />
                </div>
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createGoalMutation.isPending || updateGoalMutation.isPending}>
                  {isEditing ? 'Update' : 'Create'} Goal
                </button>
                <button type="button" onClick={() => { setShowGoalForm(false); setIsEditing(false); setSelectedGoal(null); resetGoal(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {goalsLoading ? (
            <LoadingSpinner message="Loading career goals..." size="large" />
          ) : goals && goals.length > 0 ? (
            <div className="goals-list">
              {resultId && !goals.some(goal => goal.id === resultId) && <p role="status">The goal isn’t available in this list.</p>}
              {goals.map((goal) => (
                <div key={goal.id} className="goal-card">
                  <div className="goal-header">
                    <div>
                      <h3 tabIndex={resultId === goal.id ? -1 : undefined}
                        ref={resultId === goal.id ? focusCareerRecord : undefined}>{goal.title}</h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                        {goal.category && `${goal.category} • `}
                        Priority: {goal.priority} • Status: {goal.status}
                        {goal.target_date && ` • Target: ${new Date(goal.target_date).toLocaleDateString()}`}
                      </span>
                    </div>
                  </div>
                  {goal.description && <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{goal.description}</p>}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(goal, 'career goal', goal.title, () => handleEditGoal(goal), deleteGoalMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : goals && !goalsError && !showGoalForm && (
            <EmptyState compact title="No career goals yet" message="Set a goal to track what you want to achieve next." actionLabel="Create Goal" onAction={handleCreateGoal} />
          )}
        </>
      )}

      {/* Skills View */}
      {viewMode === 'skills' && (
        <>
          {showSkillForm && (
            <form onSubmit={handleSkillSubmit(onSkillSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Skill' : 'Add Skill'}</h3>
              <div className="form-group">
                <label>Skill Name *</label>
                <input autoFocus={!skills?.length} type="text" {...registerSkill('name', { required: true })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Category</label>
                  <input type="text" {...registerSkill('category')} placeholder="e.g., Technical, Soft Skills" />
                </div>
                <div className="form-group">
                  <label>Current Proficiency</label>
                  <select {...registerSkill('proficiency_level')}>
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                    <option value="expert">Expert</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Target Level</label>
                  <select {...registerSkill('target_level')}>
                    <option value="">None</option>
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                    <option value="expert">Expert</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={3} {...registerSkill('notes')} />
              </div>
              <div className="form-group">
                <label>Resources (comma-separated)</label>
                <input type="text" {...registerSkill('resources')} placeholder="Links to courses, books, etc." />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createSkillMutation.isPending || updateSkillMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Skill
                </button>
                <button type="button" onClick={() => { setShowSkillForm(false); setIsEditing(false); setSelectedSkill(null); resetSkill(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {/* Skill Gap Analysis & Progress Charts */}
          {skills && skills.length > 0 && (
            <div style={{ background: 'var(--surface)', padding: '1.5rem', borderRadius: '8px', marginBottom: '2rem', border: '1px solid var(--border)' }}>
              <h3>Competency Tracking</h3>
              <div className="career-competency-grid">
                {skills.map((skill) => {
                  const levels = ['beginner', 'intermediate', 'advanced', 'expert'];
                  const currentIndex = levels.indexOf(skill.proficiency_level);
                  const targetIndex = skill.target_level ? levels.indexOf(skill.target_level) : currentIndex;
                  const gap = targetIndex > currentIndex ? targetIndex - currentIndex : 0;
                  const progress = skill.target_level ? ((currentIndex + 1) / (targetIndex + 1)) * 100 : 100;
                  
                  return (
                    <div key={skill.id} style={{ background: 'var(--background)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border)' }}>
                      <h4 style={{ margin: '0 0 0.5rem 0' }}>{skill.name}</h4>
                      <div style={{ marginBottom: '0.75rem' }}>
                        <div className="career-competency-levels">
                          <span>Current: <strong>{skill.proficiency_level}</strong></span>
                          {skill.target_level && <span>Target: <strong>{skill.target_level}</strong></span>}
                        </div>
                        <div style={{ background: 'var(--border)', borderRadius: '4px', height: '8px', marginBottom: '0.5rem' }}>
                          <div style={{ background: gap > 0 ? 'var(--caution)' : 'var(--positive)', height: '100%', borderRadius: '4px', width: `${Math.min(progress, 100)}%` }} />
                        </div>
                        {gap > 0 && (
                          <p style={{ fontSize: '0.75rem', color: 'var(--caution)', margin: 0 }}>
                            Gap: {gap} level{gap > 1 ? 's' : ''} to target
                          </p>
                        )}
                        {gap === 0 && skill.target_level && (
                          <p style={{ fontSize: '0.75rem', color: 'var(--positive)', margin: 0 }}>
                            ✓ Target achieved
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {skillsLoading ? (
            <LoadingSpinner message="Loading skills..." size="large" />
          ) : skills && skills.length > 0 ? (
            <div className="skills-list">
              {resultId && !skills.some(skill => skill.id === resultId) && <p role="status">The skill isn’t available in this list.</p>}
              {skills.map((skill) => {
                const levels = ['beginner', 'intermediate', 'advanced', 'expert'];
                const currentIndex = levels.indexOf(skill.proficiency_level);
                const targetIndex = skill.target_level ? levels.indexOf(skill.target_level) : currentIndex;
                const gap = targetIndex > currentIndex ? targetIndex - currentIndex : 0;
                const progress = skill.target_level ? ((currentIndex + 1) / (targetIndex + 1)) * 100 : 100;
                
                return (
                  <div key={skill.id} className="skill-card">
                    <div className="skill-header">
                      <div>
                        <h3 tabIndex={resultId === skill.id ? -1 : undefined}
                          ref={resultId === skill.id ? focusCareerRecord : undefined}>{skill.name}</h3>
                        <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                          {skill.category && `${skill.category} • `}
                          Current: {skill.proficiency_level}
                          {skill.target_level && ` → Target: ${skill.target_level}`}
                        </span>
                      </div>
                    </div>
                    {skill.target_level && (
                      <div style={{ marginTop: '0.5rem', marginBottom: '0.5rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem', marginBottom: '0.25rem' }}>
                          <span>Progress to target</span>
                          <span>{progress.toFixed(0)}%</span>
                        </div>
                        <div style={{ background: 'var(--border)', borderRadius: '4px', height: '6px' }}>
                          <div style={{ background: gap > 0 ? 'var(--caution)' : 'var(--positive)', height: '100%', borderRadius: '4px', width: `${Math.min(progress, 100)}%` }} />
                        </div>
                        {gap > 0 && (
                          <p style={{ fontSize: '0.75rem', color: 'var(--caution)', margin: '0.25rem 0 0 0' }}>
                            {gap} level{gap > 1 ? 's' : ''} to reach target
                          </p>
                        )}
                      </div>
                    )}
                    {skill.notes && <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{skill.notes}</p>}
                    {skill.resources && skill.resources.length > 0 && (
                      <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                        <strong>Resources:</strong> {skill.resources.join(', ')}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                      {recordActions(skill, 'skill', skill.name, () => handleEditSkill(skill), deleteSkillMutation)}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : skills && !skillsError && !showSkillForm && (
            <EmptyState compact title="No skills yet" message="Add a skill you want to develop or track." actionLabel="Add Skill" onAction={handleCreateSkill} />
          )}
        </>
      )}

      {/* Roles View */}
      {viewMode === 'roles' && (
        <>
          {showRoleForm && (
            <form onSubmit={handleRoleSubmit(onRoleSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Role' : 'Add Role'}</h3>
              <div className="form-group">
                <label>Title *</label>
                <input autoFocus={!roles?.length} type="text" {...registerRole('title', { required: true })} />
              </div>
              <div className="form-group">
                <label>Role Type *</label>
                <select {...registerRole('role_type', { required: true })}>
                  <option value="current">Current</option>
                  <option value="next">Next</option>
                  <option value="dream">Dream</option>
                </select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Company</label>
                  <input type="text" {...registerRole('company')} />
                </div>
                <div className="form-group">
                  <label>Location</label>
                  <input type="text" {...registerRole('location')} />
                </div>
                <div className="form-group">
                  <label>Salary Range</label>
                  <input type="text" {...registerRole('salary_range')} placeholder="e.g., $100k - $150k" />
                </div>
                <div className="form-group">
                  <label>Status</label>
                  <input type="text" {...registerRole('status')} placeholder="e.g., applying, interviewing" />
                </div>
                <div className="form-group">
                  <label>Start Date</label>
                  <input type="date" {...registerRole('start_date')} />
                </div>
                <div className="form-group">
                  <label>End Date</label>
                  <input type="date" {...registerRole('end_date')} />
                </div>
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea rows={3} {...registerRole('description')} />
              </div>
              <div className="form-group">
                <label>Requirements (comma-separated)</label>
                <input type="text" {...registerRole('requirements')} placeholder="Skill 1, Skill 2, ..." />
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={2} {...registerRole('notes')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createRoleMutation.isPending || updateRoleMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Role
                </button>
                <button type="button" onClick={() => { setShowRoleForm(false); setIsEditing(false); setSelectedRole(null); resetRole(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {rolesLoading ? (
            <LoadingSpinner message="Loading roles..." size="large" />
          ) : roles && roles.length > 0 ? (
            <div className="roles-list">
              {roles.map((role) => (
                <div key={role.id} className="role-card">
                  <div className="role-header">
                    <div>
                      <h3>{role.title}</h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)', textTransform: 'capitalize' }}>
                        {role.role_type} Role
                        {role.company && ` • ${role.company}`}
                        {role.location && ` • ${role.location}`}
                        {role.status && ` • ${role.status}`}
                      </span>
                    </div>
                  </div>
                  {role.description && <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{role.description}</p>}
                  {role.requirements && role.requirements.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Requirements:</strong> {role.requirements.join(', ')}
                    </div>
                  )}
                  {role.salary_range && (
                    <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Salary:</strong> {role.salary_range}
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(role, 'role', role.title, () => handleEditRole(role), deleteRoleMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : roles && !rolesError && !showRoleForm && (
            <EmptyState compact title="No roles yet" message="Track your current, next, and dream roles." actionLabel="Add Role" onAction={handleCreateRole} />
          )}
        </>
      )}

      {/* Feedback Notes View */}
      {viewMode === 'feedback' && (
        <>
          {showFeedbackForm && (
            <form onSubmit={handleFeedbackSubmit(onFeedbackSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Feedback Note' : 'Add Feedback Note'}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label htmlFor="career-feedback-source">Source *</label>
                  <input id="career-feedback-source" autoFocus={!feedbackNotes?.length} type="text"
                    {...registerFeedback('source', { required: true })} placeholder="e.g., Manager, Peer" />
                </div>
                <div className="form-group">
                  <label>Feedback Type</label>
                  <select {...registerFeedback('feedback_type')}>
                    <option value="general">General</option>
                    <option value="performance">Performance</option>
                    <option value="strength">Strength</option>
                    <option value="improvement">Improvement</option>
                    <option value="career">Career</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label>Content *</label>
                <textarea rows={5} {...registerFeedback('content', { required: true })} />
              </div>
              <div className="form-group">
                <label>Received Date</label>
                <input type="date" {...registerFeedback('received_date')} />
              </div>
              <div className="form-group">
                <label>Action Items (comma-separated)</label>
                <input type="text" {...registerFeedback('action_items')} placeholder="Action 1, Action 2, ..." />
              </div>
              <div className="form-group">
                <label>Tags (comma-separated)</label>
                <input type="text" {...registerFeedback('tags')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createFeedbackMutation.isPending || updateFeedbackMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Feedback
                </button>
                <button type="button" onClick={() => { setShowFeedbackForm(false); setIsEditing(false); setSelectedFeedback(null); resetFeedback(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {feedbackLoading ? (
            <LoadingSpinner message="Loading feedback notes..." size="large" />
          ) : feedbackNotes && feedbackNotes.length > 0 ? (
            <div className="feedback-list">
              {feedbackNotes.map((feedback) => (
                <div key={feedback.id} className="feedback-card">
                  <div className="feedback-header">
                    <div>
                      <h3>{feedback.source}</h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)', textTransform: 'capitalize' }}>
                        {feedback.feedback_type} • {new Date(feedback.received_date).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{feedback.content}</p>
                  {feedback.action_items && feedback.action_items.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Action Items:</strong> {feedback.action_items.join(', ')}
                    </div>
                  )}
                  {feedback.tags && feedback.tags.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Tags:</strong> {feedback.tags.join(', ')}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(feedback, 'feedback note', feedback.source, () => handleEditFeedback(feedback), deleteFeedbackMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : feedbackNotes && !feedbackError && !showFeedbackForm && (
            <EmptyState compact title="No feedback notes yet" message="Record feedback and any actions you want to follow up on." actionLabel="Add Feedback" onAction={handleCreateFeedback} />
          )}
        </>
      )}

      {/* Resume Versions View */}
      {viewMode === 'resumes' && (
        <>
          {showResumeForm && (
            <form onSubmit={handleResumeSubmit(onResumeSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Resume Version' : 'New Resume Version'}</h3>
              <div className="form-group">
                <label>Version Name *</label>
                <input autoFocus={!resumeVersions?.length} type="text" {...registerResume('version_name', { required: true })} placeholder="e.g., Software Engineer v2" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Target Role</label>
                  <input type="text" {...registerResume('target_role')} placeholder="Role this resume is tailored for" />
                </div>
                <div className="form-group">
                  <label>Last Updated</label>
                  <input type="date" {...registerResume('last_updated')} />
                </div>
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea rows={2} {...registerResume('description')} />
              </div>
              <div className="form-group">
                <label>
                  <input type="checkbox" {...registerResume('is_current')} />
                  Set as current resume
                </label>
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={2} {...registerResume('notes')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createResumeMutation.isPending || updateResumeMutation.isPending}>
                  {isEditing ? 'Update' : 'Create'} Resume
                </button>
                <button type="button" onClick={() => { setShowResumeForm(false); setIsEditing(false); setSelectedResume(null); resetResume(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {resumesLoading ? (
            <LoadingSpinner message="Loading resume versions..." size="large" />
          ) : resumeVersions && resumeVersions.length > 0 ? (
            <div className="resumes-list">
              {resumeVersions.map((resume) => (
                <div key={resume.id} className="resume-card">
                  <div className="resume-header">
                    <div>
                      <h3>
                        {resume.version_name}
                        {resume.is_current && <span style={{ marginLeft: '0.5rem', color: 'var(--positive)' }}>✓ Current</span>}
                      </h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                        {resume.target_role && `${resume.target_role} • `}
                        Updated: {new Date(resume.last_updated).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  {resume.description && <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{resume.description}</p>}
                  {resume.file_url && (
                    <a href={resume.file_url} target="_blank" rel="noopener noreferrer" style={{ marginTop: '0.5rem', display: 'inline-block', color: 'var(--link)' }}>
                      View Resume →
                    </a>
                  )}
                  {resume.notes && <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>{resume.notes}</p>}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(resume, 'resume version', resume.version_name, () => handleEditResume(resume), deleteResumeMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : resumeVersions && !resumesError && !showResumeForm && (
            <EmptyState compact title="No resume versions yet" message="Track the resume versions you use for applications." actionLabel="Create Resume" onAction={handleCreateResume} />
          )}
        </>
      )}

      {/* Interview Prep View */}
      {viewMode === 'interviews' && (
        <>
          {showInterviewForm && (
            <form onSubmit={handleInterviewSubmit(onInterviewSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Interview Prep' : 'New Interview Prep'}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Company *</label>
                  <input autoFocus={!interviews?.length} type="text" {...registerInterview('company', { required: true })} />
                </div>
                <div className="form-group">
                  <label>Role *</label>
                  <input type="text" {...registerInterview('role', { required: true })} />
                </div>
                <div className="form-group">
                  <label>Interview date <input type="date" {...registerInterview('interview_date')} /></label>
                </div>
                <div className="form-group">
                  <label>Interview time <input type="time" {...registerInterview('interview_time')} /></label>
                </div>
                <div className="form-group">
                  <label>Interview time zone <input type="text" list="career-schedule-zones" placeholder="America/New_York"
                    {...registerInterview('interview_time_zone')} /></label>
                </div>
                <div className="form-group">
                  <label>Interview Type</label>
                  <select {...registerInterview('interview_type')}>
                    <option value="">Select type</option>
                    <option value="phone">Phone</option>
                    <option value="video">Video</option>
                    <option value="onsite">Onsite</option>
                    <option value="technical">Technical</option>
                    <option value="behavioral">Behavioral</option>
                    <option value="panel">Panel</option>
                    <option value="final">Final</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Stage</label>
                  <input type="text" {...registerInterview('stage')} placeholder="e.g., initial, technical, final" />
                </div>
                <div className="form-group">
                  <label>Outcome</label>
                  <select {...registerInterview('outcome')}>
                    <option value="pending">Pending</option>
                    <option value="passed">Passed</option>
                    <option value="failed">Failed</option>
                    <option value="withdrawn">Withdrawn</option>
                    <option value="offer">Offer</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label>Preparation Notes</label>
                <textarea rows={4} {...registerInterview('preparation_notes')} />
              </div>
              <div className="form-group">
                <label>Questions Prepared (one per line)</label>
                <textarea rows={5} {...registerInterview('questions_prepared')} placeholder="Question 1&#10;Question 2&#10;..." />
              </div>
              <div className="form-group">
                <label>Answers Prepared (one per line)</label>
                <textarea rows={5} {...registerInterview('answers_prepared')} placeholder="Answer 1&#10;Answer 2&#10;..." />
              </div>
              <div className="form-group">
                <label>Feedback</label>
                <textarea rows={3} {...registerInterview('feedback')} placeholder="Post-interview feedback" />
              </div>
              <div className="form-group">
                <label>Follow-up Actions (comma-separated)</label>
                <input type="text" {...registerInterview('follow_up_actions')} />
              </div>
              <div className="form-group">
                <label>Follow-up date and time <input type="datetime-local" {...registerInterview('follow_up_local')} /></label>
                <label>Follow-up time zone <input type="text" list="career-schedule-zones" placeholder="America/New_York"
                  {...registerInterview('follow_up_time_zone')} /></label>
                <datalist id="career-schedule-zones">
                  {['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London',
                    'Europe/Paris', 'Africa/Accra', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'].map(zone => <option key={zone} value={zone} />)}
                </datalist>
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createInterviewMutation.isPending || updateInterviewMutation.isPending}>
                  {isEditing ? 'Update' : 'Create'} Interview Prep
                </button>
                <button type="button" onClick={() => { setShowInterviewForm(false); setIsEditing(false); setSelectedInterview(null); resetInterview(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {linkedInterview.isError && <ErrorMessage message="Could not open the linked interview."
            onRetry={() => void linkedInterview.refetch()} />}
          {interviewsLoading ? (
            <LoadingSpinner message="Loading interview prep..." size="large" />
          ) : interviews && interviews.length > 0 ? (
            <div className="interviews-list">
              {interviews.map((interview) => (
                <div key={interview.id} className="interview-card">
                  <div className="interview-header">
                    <div>
                      <h3 tabIndex={resultId === interview.id ? -1 : undefined}
                        ref={resultId === interview.id ? focusCareerRecord : undefined}>{interview.company} - {interview.role}</h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                        {interview.interview_type && `${interview.interview_type} • `}
                        {interview.stage && `${interview.stage} • `}
                        {interview.interview_date && <><CareerScheduleTime date={interview.interview_at || interview.interview_date}
                          zone={interview.interview_time_zone} /> {' • '}</>}
                        Outcome: {interview.outcome}
                      </span>
                    </div>
                  </div>
                  {interview.preparation_notes && <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{interview.preparation_notes}</p>}
                  {interview.feedback && (
                    <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--info-bg)', borderRadius: '4px' }}>
                      <strong>Feedback:</strong> {interview.feedback}
                    </div>
                  )}
                  {interview.questions_prepared && interview.questions_prepared.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Questions:</strong> {interview.questions_prepared.length} prepared
                    </div>
                  )}
                  {interview.follow_up_at && <p><strong>Scheduled follow-up:</strong>{' '}
                    <CareerScheduleTime date={interview.follow_up_at} zone={interview.follow_up_time_zone} />
                    {interview.follow_up_completed_at && ' · Completed'}</p>}
                  {!!interview.follow_up_history?.length && <details>
                    <summary>Previous follow-up times</summary>
                    <ul>{interview.follow_up_history.map((item, index) => <li key={`${item.scheduled_at}:${index}`}>
                      <CareerScheduleTime date={item.scheduled_at} zone={item.time_zone} />
                      {item.completed_at ? ' · Completed' : ' · Replaced'}
                    </li>)}</ul>
                  </details>}
                  {interview.follow_up_actions && interview.follow_up_actions.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Follow-up:</strong> {interview.follow_up_actions.join(', ')}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(interview, 'interview prep', `${interview.role} at ${interview.company}`, () => handleEditInterview(interview), deleteInterviewMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : interviews && !interviewsError && !showInterviewForm && (
            <EmptyState compact title="No interview prep yet" message="Prepare for your next interview." actionLabel="Create Interview Prep" onAction={handleCreateInterview} />
          )}
        </>
      )}

      {/* Career Milestones View */}
      {viewMode === 'milestones' && (
        <>
          {showMilestoneForm && (
            <form onSubmit={handleMilestoneSubmit(onMilestoneSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Milestone' : 'Add Milestone'}</h3>
              <div className="form-group">
                <label>Title *</label>
                <input autoFocus={!milestones?.length} type="text" {...registerMilestone('title', { required: true })} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Milestone Type *</label>
                  <select {...registerMilestone('milestone_type', { required: true })}>
                    <option value="promotion">Promotion</option>
                    <option value="role_change">Role Change</option>
                    <option value="skill_achievement">Skill Achievement</option>
                    <option value="certification">Certification</option>
                    <option value="project_completion">Project Completion</option>
                    <option value="recognition">Recognition</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Achieved Date *</label>
                  <input type="date" {...registerMilestone('achieved_date', { required: true })} />
                </div>
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea rows={3} {...registerMilestone('description')} />
              </div>
              <div className="form-group">
                <label>Impact</label>
                <textarea rows={3} {...registerMilestone('impact')} placeholder="Description of impact/achievement" />
              </div>
              <div className="form-group">
                <label>Skills Gained (comma-separated)</label>
                <input type="text" {...registerMilestone('skills_gained')} />
              </div>
              <div className="form-group">
                <label>Recognition</label>
                <input type="text" {...registerMilestone('recognition')} placeholder="Awards, acknowledgments, etc." />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createMilestoneMutation.isPending || updateMilestoneMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Milestone
                </button>
                <button type="button" onClick={() => { setShowMilestoneForm(false); setIsEditing(false); setSelectedMilestone(null); resetMilestone(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {milestonesLoading ? (
            <LoadingSpinner message="Loading milestones..." size="large" />
          ) : milestones && milestones.length > 0 ? (
            <div className="milestones-list">
              {milestones.map((milestone) => (
                <div key={milestone.id} className="milestone-card">
                  <div className="milestone-header">
                    <div>
                      <h3>{milestone.title}</h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)', textTransform: 'capitalize' }}>
                        {milestone.milestone_type.replace('_', ' ')} • {new Date(milestone.achieved_date).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  {milestone.description && <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{milestone.description}</p>}
                  {milestone.impact && (
                    <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--positive-bg)', borderRadius: '4px' }}>
                      <strong>Impact:</strong> {milestone.impact}
                    </div>
                  )}
                  {milestone.skills_gained && milestone.skills_gained.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Skills Gained:</strong> {milestone.skills_gained.join(', ')}
                    </div>
                  )}
                  {milestone.recognition && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Recognition:</strong> {milestone.recognition}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(milestone, 'milestone', milestone.title, () => handleEditMilestone(milestone), deleteMilestoneMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : milestones && !milestonesError && !showMilestoneForm && (
            <EmptyState compact title="No milestones yet" message="Track your career achievements and growth." actionLabel="Add Milestone" onAction={handleCreateMilestone} />
          )}
        </>
      )}

      {/* Impact Notes View */}
      {viewMode === 'impact' && (
        <>
          {showImpactForm && (
            <form onSubmit={handleImpactSubmit(onImpactSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Impact Note' : 'Add Impact Note'}</h3>
              <div className="form-group">
                <label>Title *</label>
                <input autoFocus={!impactNotes?.length} type="text" {...registerImpact('title', { required: true })} placeholder="e.g., Refactored auth flow" />
              </div>
              <div className="form-group">
                <label>Description *</label>
                <textarea rows={4} {...registerImpact('description', { required: true })} placeholder="Describe the project, achievement, or problem solved" />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Impact Type</label>
                  <select {...registerImpact('impact_type')}>
                    <option value="project">Project</option>
                    <option value="metric">Metric</option>
                    <option value="problem_solved">Problem Solved</option>
                    <option value="achievement">Achievement</option>
                    <option value="recognition">Recognition</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Date Achieved</label>
                  <input type="date" {...registerImpact('date_achieved')} />
                </div>
              </div>
              <div className="form-group">
                <label>Metrics</label>
                <input type="text" {...registerImpact('metrics')} placeholder="e.g., -30% bugs, 5 interviews completed" />
              </div>
              <div className="form-group">
                <label>Skills Demonstrated (comma-separated)</label>
                <input type="text" {...registerImpact('skills_demonstrated')} />
              </div>
              <div className="form-group">
                <label>Tags (comma-separated)</label>
                <input type="text" {...registerImpact('tags')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createImpactMutation.isPending || updateImpactMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Impact
                </button>
                <button type="button" onClick={() => { setShowImpactForm(false); setIsEditing(false); setSelectedImpact(null); resetImpact(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {impactLoading ? (
            <LoadingSpinner message="Loading impact notes..." size="large" />
          ) : impactNotes && impactNotes.length > 0 ? (
            <div className="impact-list">
              {impactNotes.map((impact) => (
                <div key={impact.id} className="impact-card">
                  <div className="impact-header">
                    <div>
                      <h3>{impact.title}</h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)', textTransform: 'capitalize' }}>
                        {impact.impact_type.replace('_', ' ')} • {new Date(impact.date_achieved).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{impact.description}</p>
                  {impact.metrics && (
                    <div style={{ marginTop: '0.5rem', padding: '0.75rem', background: 'var(--positive-bg)', borderRadius: '4px' }}>
                      <strong>Metrics:</strong> {impact.metrics}
                    </div>
                  )}
                  {impact.skills_demonstrated && impact.skills_demonstrated.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Skills:</strong> {impact.skills_demonstrated.join(', ')}
                    </div>
                  )}
                  {impact.tags && impact.tags.length > 0 && (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Tags:</strong> {impact.tags.join(', ')}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(impact, 'impact note', impact.title, () => handleEditImpact(impact), deleteImpactMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : impactNotes && !impactError && !showImpactForm && (
            <EmptyState compact title="No impact notes yet" message="Capture a project or achievement to use in your resume or interviews." actionLabel="Add Impact" onAction={() => { setShowImpactForm(true); setIsEditing(false); setSelectedImpact(null); resetImpact(); }} />
          )}
        </>
      )}

      {/* Applications View */}
      {viewMode === 'applications' && (
        <>
          {showApplicationForm && (
            <form onSubmit={handleApplicationSubmit(onApplicationSubmit)} className="career-form">
              <h3>{isEditing ? 'Edit Application' : 'Add Application'}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
                <div className="form-group">
                  <label>Company *</label>
                  <input autoFocus={!applications?.length} type="text" {...registerApplication('company', { required: true })} />
                </div>
                <div className="form-group">
                  <label>Role *</label>
                  <input type="text" {...registerApplication('role', { required: true })} />
                </div>
                <div className="form-group">
                  <label>Stage</label>
                  <select {...registerApplication('stage')}>
                    <option value="applied">Applied</option>
                    <option value="screening">Screening</option>
                    <option value="interview">Interview</option>
                    <option value="final">Final</option>
                    <option value="offer">Offer</option>
                    <option value="rejected">Rejected</option>
                    <option value="withdrawn">Withdrawn</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Application Date</label>
                  <input type="date" {...registerApplication('application_date')} />
                </div>
                <div className="form-group">
                  <label>Location</label>
                  <input type="text" {...registerApplication('location')} />
                </div>
                <div className="form-group">
                  <label>Salary Range</label>
                  <input type="text" {...registerApplication('salary_range')} placeholder="e.g., $100k - $150k" />
                </div>
              </div>
              <div className="form-group">
                <label>Job URL</label>
                <input type="url" {...registerApplication('job_url')} />
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={3} {...registerApplication('notes')} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createApplicationMutation.isPending || updateApplicationMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Application
                </button>
                <button type="button" onClick={() => { setShowApplicationForm(false); setIsEditing(false); setSelectedApplication(null); resetApplication(); }} className="btn-secondary">Cancel</button>
              </div>
            </form>
          )}

          {applicationsLoading ? (
            <LoadingSpinner message="Loading applications..." size="large" />
          ) : applications && applications.length > 0 ? (
            <div className="applications-list">
              {resultId && !applications.some(application => application.id === resultId) &&
                <p role="status">The application isn’t available in this list.</p>}
              {applications.map((application) => (
                <div key={application.id} className="application-card">
                  <div className="application-header">
                    <div>
                      <h3 tabIndex={resultId === application.id ? -1 : undefined}
                        ref={resultId === application.id ? focusCareerRecord : undefined}>{application.company} - {application.role}</h3>
                      <span style={{ fontSize: '0.875rem', color: 'var(--text-light)', textTransform: 'capitalize' }}>
                        {application.stage} • {new Date(application.application_date).toLocaleDateString()}
                        {application.location && ` • ${application.location}`}
                      </span>
                    </div>
                  </div>
                  {application.salary_range && (
                    <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                      <strong>Salary:</strong> {application.salary_range}
                    </p>
                  )}
                  {application.notes && <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{application.notes}</p>}
                  {application.job_url && (
                    <a href={application.job_url} target="_blank" rel="noopener noreferrer" style={{ marginTop: '0.5rem', display: 'inline-block', color: 'var(--link)' }}>
                      View Job Posting →
                    </a>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                    {recordActions(application, 'application', `${application.role} at ${application.company}`, () => handleEditApplication(application), deleteApplicationMutation)}
                  </div>
                </div>
              ))}
            </div>
          ) : applications && !applicationsError && !showApplicationForm && (
            <EmptyState compact title="No applications yet" message="Track your job applications and their progress." actionLabel="Add Application" onAction={addApplication} />
          )}
        </>
      )}
    </div>
  );
};

export default Career;
