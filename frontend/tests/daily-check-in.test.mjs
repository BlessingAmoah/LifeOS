import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { format, subDays } from 'date-fns';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StaticRouter } from 'react-router-dom';

test('Tasks place completed records below open tasks and show resolutions separately', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Tasks } = await server.ssrLoadModule('/src/pages/Tasks.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(['planner-tasks', 'daily', format(new Date(), 'yyyy-MM-dd'), undefined], [
    { id: 'done', title: 'Send report', completed_at: '2026-12-01T00:00:00Z' },
    { id: 'open', title: 'Review notes', completed_at: null },
  ]);
  client.setQueryData(['planner-tasks', 'resolution', null, undefined], [{ id: 'long', title: 'Read more', completed_at: null }]);
  const render = location => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location }, React.createElement(Tasks))))
    .replace(/<!--.*?-->/g, '');
  assert.match(render('/dashboard/tasks'), /Open \(1\).*Complete Review notes.*Completed \(1\).*Reopen Send report/);
  const resolutions = render('/dashboard/tasks?view=resolution');
  assert.match(resolutions, /<h2>Resolutions<\/h2>.*Long-term commitments without a daily due date.*Complete Read more/);
  assert.doesNotMatch(resolutions, /Go to date|Send report/);
});

test('Planner habits group check-ins by due state and keep legacy period links filtered', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 22, 12) });
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { PlannerHabits } = await server.ssrLoadModule('/src/pages/Habits.tsx');
  const { DailyActivityProvider } = await server.ssrLoadModule('/src/components/DailyActivityFeedback.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  const now = new Date();
  const today = format(now, 'yyyy-MM-dd');
  client.setQueryData(['habits', '', undefined], [
    { id: 'walk', name: 'Walk', frequency: 'daily', calendarDataWithStatus: [{ date: today, status: 'partial' }] },
    { id: 'read', name: 'Read', frequency: 'weekly', calendarDataWithStatus: [] },
    { id: 'stretch', name: 'Stretch', frequency: 'weekly', scheduled_on: '2026-12-21', calendarDataWithStatus: [] },
    { id: 'future', name: 'Call on Friday', frequency: 'weekly', scheduled_on: '2026-12-25', calendarDataWithStatus: [] },
    { id: 'rest', name: 'Rest', frequency: 'daily', calendarDataWithStatus: [{ date: today, status: 'not_today' }] },
    { id: 'write', name: 'Write', frequency: 'daily', calendarDataWithStatus: [{ date: today, status: 'completed' }] },
    { id: 'review', name: 'Review goals', frequency: 'quarterly', calendarDataWithStatus: [
      { date: today, status: 'completed' },
      { date: format(subDays(now, 1), 'yyyy-MM-dd'), status: 'completed' },
    ] },
  ]);
  const render = location => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location }, React.createElement(DailyActivityProvider, null,
      React.createElement(PlannerHabits))))).replace(/<!--.*?-->/g, '');
  const html = render('/dashboard/planner/habits');
  const group = id => html.match(new RegExp(`<(section|details)[^>]*data-habit-group="${id}"[^>]*>.*?</\\1>`))?.[0] ?? '';
  assert.match(html, /<h2[^>]*id="planner-habits-heading"[^>]*>Habits<\/h2>/);
  assert.match(html, /aria-label="Habits layout"/);
  assert.match(group('due'), /Walk.*Partially complete today/);
  assert.match(group('earlier'), /Read.*0 of 1 · by Sun.*About when Read is due/);
  assert.match(group('earlier'), /Stretch.*Overdue · Dec 21/);
  assert.match(group('checked-in'), /Checked in or skipped \(3\).*Rest.*Write.*Review goals/);
  assert.match(group('not-due'), /Call on Friday/);
  const quarterly = render('/dashboard/planner/habits?view=quarterly');
  assert.match(quarterly, /<option value="quarterly" selected="">/);
  assert.match(quarterly, /Review goals/);
  assert.doesNotMatch(quarterly, /Walk|Call on Friday/);
});

test('Habit dates follow calendar periods, custom anchors, and short-month boundaries', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { habitOccurrence, habitOccurrenceLog } = await server.ssrLoadModule('/src/utils/habitSchedule.ts');
  const occurrence = (frequency, day, scheduled_on = null, recurring = true) =>
    habitOccurrence({ frequency, recurring, scheduled_on }, new Date(`${day}T12:00:00`));
  assert.equal(occurrence('weekly', '2027-01-03').dueOn, '2026-12-28');
  assert.equal(occurrence('weekly', '2027-01-09', '2026-12-31').dueOn, '2027-01-07');
  assert.equal(occurrence('quarterly', '2027-06-30').dueOn, '2027-04-01');
  assert.equal(occurrence('quarterly', '2027-06-30', '2027-02-20').dueOn, '2027-05-20');
  assert.equal(occurrence('monthly', '2027-02-28', '2027-01-31').dueOn, '2027-02-28');
  assert.equal(occurrence('monthly', '2027-03-31', '2027-01-31').dueOn, '2027-03-31');
  assert.equal(occurrence('yearly', '2029-03-01', '2028-02-29').dueOn, '2029-02-28');
  assert.equal(occurrence('daily', '2027-02-27', '2027-02-28'), null);
  assert.equal(occurrence('daily', '2027-03-01', '2027-02-28', false), null);
  assert.equal(occurrence('weekdays', '2027-01-08', '2027-01-09'), null);
  assert.equal(occurrence('weekdays', '2027-01-09', '2027-01-09'), null);
  assert.equal(occurrence('weekdays', '2027-01-10'), null);
  assert.equal(occurrence('weekdays', '2027-01-11', '2027-01-09').dueOn, '2027-01-11');
  assert.equal(occurrence('weekdays', '2027-01-09', '2027-01-09', false).dueOn, '2027-01-09');
  assert.deepEqual(habitOccurrenceLog([
    { date: '2027-01-10', status: 'completed' }, { date: '2027-01-11', status: 'completed' },
  ], occurrence('weekly', '2027-01-05')), { date: '2027-01-10', status: 'completed' });
  assert.equal(habitOccurrenceLog([{ date: '2027-01-01', status: 'completed' }],
    occurrence('monthly', '2027-01-15', '2026-01-15')), undefined);
});

test('Habit streaks count consecutive completed schedule periods, not individual log dates', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { habitStreak } = await server.ssrLoadModule('/src/utils/habitStats.ts');
  const logs = [
    { date: '2026-12-09', status: 'completed' },
    { date: '2026-12-16', status: 'completed' },
    { date: '2026-12-19', status: 'completed' },
    { date: '2026-12-21', status: 'not_today' },
    { date: '2026-12-28', status: 'completed' },
  ];
  assert.equal(habitStreak({ frequency: 'weekly' }, logs, '2026-12-22'), 2);
  assert.equal(habitStreak({ frequency: 'weekly' }, logs, '2026-12-28'), 1);
  assert.equal(habitStreak({ frequency: 'daily' }, logs, '2026-12-22'), 0);
  const weekdayLogs = ['2027-01-08', '2027-01-09', '2027-01-11'].map(date => ({ date, status: 'completed' }));
  assert.equal(habitStreak({ frequency: 'weekdays' }, weekdayLogs, '2027-01-10'), 1);
  assert.equal(habitStreak({ frequency: 'weekdays' }, weekdayLogs, '2027-01-11'), 2);
  assert.equal(habitStreak({ frequency: 'weekdays' }, weekdayLogs, '2027-01-13'), 0);
});

test('Health Today offers a new log or an edit based on the local calendar date', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Health } = await server.ssrLoadModule('/src/pages/Health.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  const render = () => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location: '/dashboard/health' }, React.createElement(Health))))
    .replace(/<!--.*?-->/g, '');
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  client.setQueryData(['health'], [{ id: 'past', logged_on: format(yesterday, 'yyyy-MM-dd'), sleep_hours: 5 }]);
  assert.match(render(), /Not logged yet.*>Log today<\/button>/);
  client.setQueryData(['health'], [{ id: 'today', logged_on: `${format(new Date(), 'yyyy-MM-dd')}T00:00:00.000Z`, sleep_hours: '7.5', energy_level: 6 }]);
  const saved = render().match(/<section[^>]*health-today-title[^>]*>.*?<\/section>/)?.[0] ?? '';
  assert.match(saved, /<dt>Sleep<\/dt><dd>7\.5 h<\/dd>.*<dt>Energy<\/dt><dd>6\/10<\/dd>.*>Update today’s log<\/button>/);
  assert.doesNotMatch(saved, /Not recorded|More recorded details/);
});
