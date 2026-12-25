export const PREDEFINED_HABITS = [
  'Sleep 6.5 - 7 hours',
  'Devotion',
  'Prayer',
  'Eat healthy',
  'Social Media < 90 minutes',
  'Drink 2L Water',
  'Exercise 30 minutes',
  'Read 1 hour',
  'Journal & Reflect',
  'Review 1 technical concept',
  'Listen to a sermon or podcast',
  'Read 1 engineering article',
  'Check in with a friend',
  '3 Hours of Deep Work',
  'Flossing',
];

export const PLANNER_TASK_PRESETS = [
  'Document a lesson', 'Check tax documents', 'Book a health check-up', 'Prepare a quarterly plan',
];

export const PLANNER_REPEAT_PRESETS = [
  { title: 'Plan tomorrow', repeat: 'daily' },
  { title: 'Review calendar', repeat: 'weekly' },
  { title: 'Clean room', repeat: 'weekly' },
  { title: 'Laundry', repeat: 'weekly' },
  { title: 'Review finances or budget', repeat: 'monthly' },
  { title: 'Update investments', repeat: 'monthly' },
  { title: 'Review goals', repeat: 'monthly' },
  { title: 'Weekly review', repeat: 'weekly' },
  { title: 'Monthly review', repeat: 'monthly' },
  { title: 'Quarterly review', repeat: 'quarterly' },
] as const;

export const HABIT_CATEGORIES = [
  'Spiritual Life',
  'Spiritual growth log',
  'Financial',
  'Articles',
  'Fitness',
  'Lifestyle',
  'Christian Life',
  'Career',
  'Hobby',
  'Immigration',
  'Journaling',
  'Deep technical practice (DSA, system design, team\'s tech stack)',
  'Engineering documentation',
  'Engineering win',
  'Health',
  'Relational patterns',
  'Books',
  'Vision',
  'Short-term',
  'Long-term',
  'Reviews',
  'Routine',
  'Identity reminder',
];

export const HABIT_STATUS_OPTIONS = [
  { value: 'completed', label: 'Yes' },
  { value: 'not_completed', label: 'No' },
  { value: 'partial', label: 'Partially complete' },
  { value: 'not_today', label: 'Not today\'s task' },
] as const;
