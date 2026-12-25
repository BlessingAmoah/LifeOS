import { format, parseISO } from 'date-fns';
import api from '../services/api';

export const interviewTypes = {
  phone: 'Phone', video: 'Video', onsite: 'Onsite', technical: 'Technical',
  behavioral: 'Behavioral', panel: 'Panel', final: 'Final',
} as const;
export const interviewOutcomes = { pending: 'Pending', passed: 'Passed', failed: 'Did not pass', withdrawn: 'Withdrawn', offer: 'Offer' } as const;

export interface InterviewPrep {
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
  interview_type: keyof typeof interviewTypes | null;
  stage: string | null;
  preparation_notes: string | null;
  questions_prepared: string[];
  answers_prepared: string[];
  feedback: string | null;
  outcome: keyof typeof interviewOutcomes;
  follow_up_actions: string[];
  created_at: string;
  updated_at: string;
}

export function scheduleInput(instant?: string | null, zone?: string | null) {
  if (!instant || !zone) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function CareerScheduleTime({ date, zone, includeYear = false }: { date: string; zone?: string | null; includeYear?: boolean }) {
  return <time dateTime={date}>{zone
    ? `${new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', ...(includeYear && { year: 'numeric' }),
      hour: 'numeric', minute: '2-digit' }).format(new Date(date))} (${zone})`
    : format(parseISO(date.slice(0, 10)), includeYear ? 'PP' : 'MMM d')}</time>;
}

export async function changeInterviewFollowUp(interview: InterviewPrep, schedule?: { local: string; zone: string }) {
  return (await api.patch<InterviewPrep>(`/interview-prep/${interview.id}/follow-up`, {
    action: schedule ? 'reschedule' : 'complete',
    scheduled_at: interview.follow_up_at,
    scheduled_zone: interview.follow_up_time_zone ?? null,
    ...(schedule && { follow_up_local: schedule.local, follow_up_time_zone: schedule.zone }),
  })).data;
}
