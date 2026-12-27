import type { JSONContent } from '@tiptap/react';
import type { JournalEntry } from '../api/journal';
import type { ReviewPeriod } from './plannerReview';

const periods: Record<ReviewPeriod, { title: string; when: string; purpose: string; prompts: [string, string][] }> = {
  daily: {
    title: 'Daily Check-in', when: 'At the end of the day', purpose: 'Notice what helped without judging the day.',
    prompts: [['Daily reflection', 'In 1–3 lines: What helped? What got in the way? What small adjustment will I try tomorrow?']],
  },
  weekly: {
    title: 'Weekly Review', when: 'Saturday · 45–60 minutes', purpose: 'Close the week and course-correct. Presence over perfection.',
    prompts: [
      ['Core reflection', 'What happened? What surprised, drained, or energized me? Record wins, lessons, what did not work, and one system adjustment.'],
      ['Spiritual life', 'Where was I aligned? Where did I drift? What am I grateful for? Choose one spiritual focus.'],
      ['Career', 'What did I contribute or learn? What blocked me? Choose a relationship or skill to invest in.'],
      ['Personal development & learning', 'What did I learn, practice, or read? What needs more attention?'],
      ['Health & relationships', 'Notice sleep, movement, and energy. Who did I invest in? What follow-up or adjustment is needed?'],
      ['Finances', 'What did I spend or save? What obligations are coming? Choose one adjustment.'],
      ['Integrity & identity', 'Where did I live in alignment or drift? Choose one identity-aligned adjustment.'],
      ['Direction & next week', 'Did I move toward a yearly theme? Name one small step and the top three priorities for next week.'],
    ],
  },
  monthly: {
    title: 'Monthly Life Performance Review', when: 'Last week of the month', purpose: 'Evaluate effectiveness and realign with yearly goals. Choose one theme.',
    prompts: [
      ['Core performance & feedback', 'What went well or poorly? What evidence stands out? Record key outcomes, optional overall score, and next month’s theme.'],
      ['Spiritual rhythms', 'Review prayer, Scripture, community, and character. Choose one refinement.'],
      ['Career', 'Review output, feedback, growth edges, and visibility.'],
      ['Personal development', 'Which habits supported my identity? What weakened it? Note learning highlights and one upgrade.'],
      ['Health & relationships', 'What patterns showed up? What needs attention?'],
      ['Finances', 'Review category trends and savings progress. Choose one adjustment.'],
      ['Integrity & identity', 'Who am I becoming? Where did I live in alignment or compromise? What should shift?'],
      ['Direction', 'What advanced my yearly themes? What deserves more or less attention?'],
      ['Decision review', 'Choose one decision. What did I know and expect at the time? What are the early signals? Write one insight or “Too early to tell.”'],
      ['Gratitude & prayer', 'Where did I notice grace? What am I thankful for? Close with a prayer or intention if helpful.'],
    ],
  },
  quarterly: {
    title: 'Quarterly Review', when: 'End of the quarter · 2–3 hours', purpose: 'Evaluate identity, systems, and stewardship. Choose one to three strategic priorities.',
    prompts: [
      ['Identity & vision reset', 'Who am I becoming? Which habits served that identity, and where did I drift?'],
      ['Quarterly data snapshot', 'Record evidence from work, physical health, finances, spiritual life, relationships, growth, and discipline before interpreting it.'],
      ['Highlights & lessons', 'Name wins, challenges, blessings, a breakthrough, and one lesson. What worked? What did I tolerate that needs to change?'],
      ['Career trajectory', 'Review scope, ownership, technical growth, collaboration, and visibility. Choose one strategic shift.'],
      ['Systems audit', 'Review routines, planning, fitness, budgeting, task management, environment, and digital and spiritual habits. What should stay, improve, or go?'],
      ['Financial position', 'Summarize goal progress and course corrections. Reference your Statement of Financial Position.'],
      ['Next quarter', 'Choose one theme, the strategic priorities, one key outcome, and one thing to simplify.'],
    ],
  },
  yearly: {
    title: 'Annual Review', when: 'Last week of the year', purpose: 'Learn from the year and set direction without over-planning.',
    prompts: [
      ['Perspective & learning', 'What went well? What did not? What did I learn? Include milestones or habits only if useful.'],
      ['Integrity & identity', 'Which values drove my life and work? Where did I live by them? What higher standard matters next year?'],
      ['Decision review', 'For three to five major decisions, compare what I believed at the time with what happened. Where was my judgment strong? What assumption failed? Carry forward one principle.'],
      ['Habit & systems review', 'Which habits compounded, went stale, felt forced, or fit naturally? Decide what to keep, simplify, replace, or remove.'],
      ['Direction & vision', 'What season am I entering? Name one to three themes, what deserves more or less attention, and what a good year looks like in character.'],
      ['Boundaries & alignment', 'What am I saying no to? What pace can I sustain? What needs to change so my systems support that direction?'],
      ['Closing intention', 'Write one sentence of intention and, if helpful, a prayer or Scripture reference to anchor it.'],
    ],
  },
};

const domains = [
  ['Spiritual Life', 'One intentional practice: devotion, prayer, Scripture, worship, or giving.'],
  ['Mind', 'One practice that brings clarity: journaling, reflection, reading, or quiet thinking.'],
  ['Physical Health', 'Enough sleep plus one action: movement, nutrition, hydration, or dental care.'],
  ['Career', 'Focused work that moved something forward, not just a busy day.'],
  ['Learning', 'Something outside routine work that stretched my understanding.'],
  ['Finance', 'Track expenses today; review the budget weekly and savings or investments monthly.'],
  ['Environment & Order', 'Make my space or schedule clearer.'],
  ['Relationships', 'One intentional conversation or moment of connection.'],
];
const text = (value: string): JSONContent[] => value ? [{ type: 'text', text: value }] : [];
const paragraph = (value = ''): JSONContent => ({ type: 'paragraph', content: text(value) });
const heading = (value: string): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content: text(value) });
const table = (columns: string[], rows: string[][]): JSONContent => ({
  type: 'table',
  content: [columns, ...rows].map((row, index) => ({
    type: 'tableRow',
    content: row.map(value => ({ type: index === 0 ? 'tableHeader' : 'tableCell', content: [paragraph(value)] })),
  })),
});

export function reviewGuide(period: ReviewPeriod) {
  const legend = period === 'daily'
    ? '✔ Intentional presence · ⚠ Neutral or partial (not failure) · ✕ Signal to adjust the system'
    : period === 'weekly'
      ? '✔ Intentional presence at least 3–4 days · ⚠ Inconsistent presence · ✕ Neglected. No daily details needed.'
      : period === 'yearly' ? null
        : '1 Broken · 2 Not stable · 3 Stable · 4 Thriving · 5 Exceptional. A 3 is a solid baseline. Use evidence for 4–5; use 1–2 to identify system fixes.';
  return { ...periods[period], legend, criteria: period === 'daily' ? domains : [] };
}

export const reviewScorecardTitle = (period: ReviewPeriod) => period === 'quarterly' ? 'Pillar-by-pillar audit' : 'Life areas scorecard';
export const reviewScorecardColumn = (period: ReviewPeriod) => period === 'daily' || period === 'weekly' ? 'Mark' : 'Score (1–5)';

function scorecard(period: ReviewPeriod): JSONContent[] {
  if (period === 'yearly') return [];
  return [heading(reviewScorecardTitle(period)), table(['Life area', reviewScorecardColumn(period)], domains.map(([domain]) => [domain, '']))];
}

const nodeText = (node: JSONContent | undefined): string =>
  node?.text ?? node?.content?.map(nodeText).join('') ?? '';

export function separateEarlierScorecardNotes(period: ReviewPeriod, doc: JSONContent): JSONContent {
  const legacyColumns = period === 'quarterly' ? ['Vision & reality', 'Gap & root cause', 'Evidence of grace']
    : period === 'weekly' || period === 'monthly' ? ['Evidence / notes'] : [];
  if (!legacyColumns.length || !doc.content) return doc;
  const expected = ['Life area', reviewScorecardColumn(period), ...legacyColumns];
  const index = doc.content.findIndex((node, index, blocks) => node.type === 'table'
    && blocks[index - 1]?.type === 'heading' && nodeText(blocks[index - 1]) === reviewScorecardTitle(period)
    && node.content?.[0]?.content?.length === expected.length
    && node.content[0].content.every((cell, column) => cell.type === 'tableHeader' && nodeText(cell) === expected[column]));
  if (index === -1) return doc;
  const source = doc.content[index];
  const rows = source.content!;
  if (!rows.every((row, rowIndex) => row.content?.length === expected.length && row.content.every(cell =>
    cell.type === (rowIndex === 0 ? 'tableHeader' : 'tableCell')
    && (cell.attrs?.rowspan ?? 1) === 1 && (cell.attrs?.colspan ?? 1) === 1))) return doc;

  const notes = rows.slice(1).filter(row => row.content!.slice(2).some(cell =>
    cell.content?.some(block => block.type !== 'paragraph' || block.content?.length)));
  const ratingTable = { ...source, content: rows.map(row => ({ ...row, content: row.content!.slice(0, 2) })) };
  const content = doc.content.map((node, position) => position === index ? ratingTable : node);
  if (notes.length) content.push(heading('Earlier scorecard notes'), {
    ...source, content: [rows[0], ...notes].map(row => ({ ...row, content: [row.content![0], ...row.content!.slice(2)] })),
  });
  return { ...doc, content };
}

const reviewCodes = { daily: 1, weekly: 2, monthly: 3, quarterly: 4, yearly: 5 };
const reviewPrefix = 'd1c925bd-e338-431f-8467-0';
// Journal IDs are unique per account. Reserve a namespace for canonical period starts.
export function reviewWriteupId(period: ReviewPeriod, start: string) {
  return `${reviewPrefix}${reviewCodes[period]}00${start.replace(/-/g, '')}`;
}

export function reviewWriteupPeriod(id: string) {
  if (!id.startsWith(reviewPrefix) || !/^[1-5]00\d{8}$/.test(id.slice(reviewPrefix.length))) return undefined;
  return (Object.keys(reviewCodes) as ReviewPeriod[]).find(period => reviewCodes[period] === Number(id[reviewPrefix.length]));
}

export function reviewWriteupDraft(period: ReviewPeriod, start: string, end: string): JournalEntry {
  const { title, prompts } = periods[period];
  const sections = prompts.map(([section]) => [heading(section), paragraph()]);
  sections.splice(period === 'quarterly' ? 2 : 0, 0, scorecard(period));
  return {
    id: reviewWriteupId(period, start), title: `${title} · ${start}`, subtitle: start === end ? start : `${start} to ${end}`,
    kind: 'reflection', folder_id: null, revision: 0, created_at: '', updated_at: '', trashed_at: null,
    content: { type: 'doc', content: [
      paragraph('Done on date: '), ...sections.flat(), heading('One decision'), paragraph(),
    ] },
  };
}
