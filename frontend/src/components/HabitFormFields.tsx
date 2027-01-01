import { useId } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import type { UseFormReturn } from 'react-hook-form';
import { HABIT_CATEGORIES, PREDEFINED_HABITS } from '../data/predefinedHabits';
import type { HabitFrequency } from '../utils/habitSchedule';

export type HabitForm = {
  name: string;
  category: string;
  frequency: HabitFrequency;
  identity_link: string;
  recurring: boolean;
  scheduled_on: string;
  weekly_target: number;
};

export const frequencyGroups = [
  { id: 'daily', label: 'Daily', period: 'today', defaultDate: 'Every day' },
  { id: 'weekdays', label: 'Weekdays', period: 'today', defaultDate: 'Monday to Friday' },
  { id: 'weekly', label: 'Weekly', period: 'this week', defaultDate: 'Monday' },
  { id: 'monthly', label: 'Monthly', period: 'this month', defaultDate: 'The 1st of each month' },
  { id: 'quarterly', label: 'Quarterly', period: 'this quarter', defaultDate: 'January 1, April 1, July 1, and October 1' },
  { id: 'yearly', label: 'Yearly', period: 'this year', defaultDate: 'January 1' },
] as const;
export const emptyHabit: HabitForm = { name: '', category: '', frequency: 'daily', identity_link: '', recurring: true, scheduled_on: '', weekly_target: 1 };
const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekdayIndex = (day: Date) => (day.getDay() + 6) % 7;

export default function HabitFormFields({ form: { register, setValue, watch }, today, existing = false }: {
  form: UseFormReturn<HabitForm>;
  today: string;
  existing?: boolean;
}) {
  const id = useId();
  const recurring = watch('recurring');
  const frequency = watch('frequency');
  const scheduledOn = watch('scheduled_on');
  const category = watch('category');
  const savedCategory = existing && category && !HABIT_CATEGORIES.includes(category);
  const weekly = recurring && frequency === 'weekly';
  const target = Number(watch('weekly_target')) || 1;
  return <>
    <div className="form-group">
      <label htmlFor={`${id}-preset`}>Select from predefined habits or type custom:</label>
      <select id={`${id}-preset`} className="predefined-habits-select" onChange={event => {
        if (event.currentTarget.value) {
          setValue('name', event.currentTarget.value, { shouldDirty: true });
          if (event.currentTarget.value === 'Devotion' && !category) setValue('category', 'Spiritual Life', { shouldDirty: true });
          event.currentTarget.value = '';
        }
      }}>
        <option value="">Select a predefined habit...</option>
        {PREDEFINED_HABITS.map(habit => <option key={habit} value={habit}>{habit}</option>)}
      </select>
      <input type="text" aria-label="Habit name" placeholder="Or type custom habit name"
        required maxLength={255} {...register('name', { required: true, maxLength: 255 })} />
    </div>
    {existing && <label className="habit-repeat-toggle"><input type="checkbox" {...register('recurring')} /> Recurring</label>}
    {recurring && <div className="form-group">
      <label htmlFor={`${id}-frequency`}>Frequency *</label>
      <select id={`${id}-frequency`} {...register('frequency', { required: true })}>
        {frequencyGroups.map(group => <option key={group.id} value={group.id}>
          {group.id === 'weekdays' ? 'Every weekday (Mon–Fri)' : group.label}
        </option>)}
      </select>
    </div>}
    {weekly && <div className="form-group">
      <label htmlFor={`${id}-target`}>Times per week</label>
      <select id={`${id}-target`} {...register('weekly_target', { valueAsNumber: true })}>
        {[1, 2, 3, 4, 5, 6, 7].map(count => <option key={count} value={count}>{count === 1 ? 'Once' : `${count} times`}</option>)}
      </select>
    </div>}
    {weekly && target === 1 && <div className="form-group">
      <label htmlFor={`${id}-weekday`}>Repeat on</label>
      <select id={`${id}-weekday`} value={scheduledOn ? weekdayIndex(parseISO(scheduledOn)) : 0}
        onChange={event => {
          const start = parseISO(scheduledOn && scheduledOn > today ? scheduledOn : today);
          const offset = (Number(event.currentTarget.value) - weekdayIndex(start) + 7) % 7;
          setValue('scheduled_on', format(addDays(start, offset), 'yyyy-MM-dd'), { shouldDirty: true });
        }}>
        {daysOfWeek.map((day, index) => <option key={day} value={index}>{day}</option>)}
      </select>
    </div>}
    <div className="form-group">
      <label htmlFor={`${id}-date`}>{recurring ? 'Start date (optional)' : 'Scheduled date *'}</label>
      <input id={`${id}-date`} type="date" min="0001-01-01" max="9998-12-31"
        required={!recurring} aria-describedby={`${id}-help`} {...register('scheduled_on')} />
      <small id={`${id}-help`}>{weekly && target > 1
        ? `Check in on any ${target} days from Monday to Sunday, once per day. The optional start date is the first day you can check in.`
        : weekly
        ? 'The start date is the first check-in and sets the day this habit repeats each week.'
        : recurring && frequency === 'weekdays'
          ? 'Repeats Monday to Friday on or after the optional start date.'
          : recurring
            ? `Default: ${frequencyGroups.find(group => group.id === frequency)?.defaultDate}. Set a date to start and anchor the repeat pattern. Shorter months use their last day.`
            : 'This habit appears only on the date you choose.'}</small>
    </div>
    <div className="form-group">
      <label htmlFor={`${id}-category`}>Category</label>
      <select id={`${id}-category`} {...register('category')}>
        <option value="">Select category (optional)</option>
        {savedCategory && <option value={category}>{category} (saved)</option>}
        {HABIT_CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
      </select>
    </div>
    <div className="form-group">
      <label htmlFor={`${id}-identity`}>Identity link (optional)</label>
      <textarea id={`${id}-identity`} rows={3} placeholder="How does this habit connect to your identity?"
        {...register('identity_link')} />
    </div>
  </>;
}
