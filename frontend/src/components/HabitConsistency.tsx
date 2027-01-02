import ShortHelp from './ShortHelp';
import { format, parseISO, startOfWeek } from 'date-fns';
import { habitConsistency, type ConsistencyState, type ConsistencyTally } from '../utils/habitConsistency';
import type { Habit } from '../hooks/useHabits';

const marks: Record<ConsistencyState, { tone: string; symbol: string; label: string }> = {
  done: { tone: 'yes', symbol: '✓', label: 'done' },
  partial: { tone: 'part', symbol: '◐', label: 'partial' },
  missed: { tone: 'no', symbol: '✕', label: 'missed' },
  skipped: { tone: 'skip', symbol: 'S', label: 'skipped' },
  pending: { tone: 'open', symbol: '', label: 'not logged yet' },
  future: { tone: 'future', symbol: '', label: 'upcoming' },
  off: { tone: 'off', symbol: '', label: 'not counted' },
};
const amount = (score: number) => String(Math.round(score * 10) / 10);
const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const noneDue = 'No check-ins due yet';
const ratio = ({ score, eligible, rate }: ConsistencyTally) =>
  rate === null ? `: ${noneDue}` : ` ${amount(score)} of ${eligible} (${percent(rate)})`;

export default function HabitConsistency({ habit, through, today }: { habit: Habit; through: string; today: string }) {
  const consistency = habitConsistency(habit, habit.calendarDataWithStatus, through);
  if (!consistency) return null;
  const week = through === today ? 'This week'
    : `Week of ${format(startOfWeek(parseISO(through), { weekStartsOn: 1 }), 'MMM d')}`;

  if (consistency.kind === 'weekly') {
    const { thisWeek, weeksMet, target } = consistency;
    return <div className="habit-consistency" aria-label={`Consistency for ${habit.name}`} role="group">
      <p className="habit-consistency-line">
        <span>{week} {amount(thisWeek.score * target)} of {target}{target > 1 ? ' days' : ''}{thisWeek.state === 'skipped' ? ' · skipped' : ''}</span>
        <span className="habit-consistency-weeks">
          <span>{weeksMet.rate === null ? `Weeks met: ${noneDue}` : `${weeksMet.met} of ${weeksMet.eligible} · ${percent(weeksMet.rate)}`}</span>
          <ShortHelp term={`how ${habit.name} consistency is counted`}>{`Full weeks: weeks you hit ${target} of ${target}${weeksMet.rate === null ? '' : ` (${weeksMet.met} of ${weeksMet.eligible})`}. The percentage is all sessions done ÷ sessions planned, so partial weeks count too. It covers weeks since the habit started, up to the last 8; skipped weeks and the unfinished current week are left out.`}</ShortHelp>
        </span>
      </p>
      <Bar rate={weeksMet.rate} />
    </div>;
  }

  const { thisWeek, lastFourWeeks } = consistency;
  return <div className="habit-consistency" aria-label={`Consistency for ${habit.name}`} role="group">
    <ul className="habit-consistency-week" role="list" aria-label={`${week} check-ins`}>
      {consistency.week.map(({ date, state }) => {
        const day = parseISO(date);
        const mark = marks[state];
        const label = `${format(day, 'EEEE, MMM d')}: ${mark.label}`;
        return <li key={date} aria-label={label} title={label}
          aria-current={date === today ? 'date' : undefined}>
          <abbr aria-hidden="true" title={format(day, 'EEEE')}>{format(day, 'EEEEE')}</abbr>
          <span aria-hidden="true" className={`habit-mark habit-mark-${mark.tone}`}>{mark.symbol}</span>
        </li>;
      })}
    </ul>
    <p className="habit-consistency-line">
      <span>{week}{ratio(thisWeek)}</span>
      <span>Last 4 weeks {lastFourWeeks.rate === null ? '—' : percent(lastFourWeeks.rate)}</span>
    </p>
    <Bar rate={lastFourWeeks.rate} />
  </div>;
}

function Bar({ rate }: { rate: number | null }) {
  if (rate === null) return null;
  return <span className="habit-consistency-bar" aria-hidden="true">
    <span style={{ width: `${Math.round(rate * 100)}%` }} />
  </span>;
}
