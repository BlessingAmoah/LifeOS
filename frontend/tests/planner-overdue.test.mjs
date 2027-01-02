import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';

test('overdue repeats share one row and Home shows the overdue count', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { overdueCount } = await server.ssrLoadModule('/src/utils/planner.ts');
  const { overdueTasks, firstOccurrences } = await server.ssrLoadModule('/src/utils/plannerOverdue.ts');
  const series = '10000000-0000-4000-8000-000000000001';
  const repeat = date => ({ id: `${series}.${date}`, title: 'Water plants', due_on: date, completed_at: null, repeat_rule: 'weekly' });
  const tasks = [
    repeat('2026-12-09'), repeat('2026-12-16'), repeat('2026-12-23'), repeat('2026-12-30'),
    { id: 'late', title: 'File forms', due_on: '2026-12-20', completed_at: null },
    { id: 'done', title: 'Paid bill', due_on: '2026-12-01', completed_at: '2026-12-02T00:00:00Z' },
  ];

  const rows = overdueTasks(tasks, '2026-12-24');
  assert.deepEqual(rows.map(row => [row.task.id, row.earlier.map(task => task.due_on)]), [
    [`${series}.2026-12-23`, ['2026-12-09', '2026-12-16']],
    ['late', []],
  ]);
  assert.equal(overdueCount(tasks, '2026-12-24'), rows.length);
  assert.deepEqual(firstOccurrences(tasks).map(task => task.id), [`${series}.2026-12-09`, 'late', 'done']);

  const { default: DashboardReminders } = await server.ssrLoadModule('/src/components/DashboardReminders.tsx');
  const render = overdue => renderToString(React.createElement(StaticRouter, { location: '/dashboard' },
    React.createElement(DashboardReminders, {
      items: [], overdue, snoozed: [], allowSnooze: false, ready: true, error: false,
      save: () => {}, restore: () => {},
    }))).replace(/<!--.*?-->/g, '');
  assert.match(render(rows.length), /2 overdue<\/span> Planner tasks.*href="\/dashboard\/planner"[^>]*>Open Today/);
  assert.doesNotMatch(render(0), /overdue<\/span>/);
});

test('lower-is-better health goals count down from their starting value', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { healthGoalProgress } = await server.ssrLoadModule('/src/utils/healthGoalPeriods.ts');
  const weight = current => healthGoalProgress({ current_value: current, target_value: 80, start_value: 90, lower_is_better: true });
  assert.deepEqual(weight(85), { ratio: 0.5, done: false, remaining: 5 });
  assert.deepEqual(weight(95), { ratio: 0, done: false, remaining: 15 });
  assert.deepEqual(weight(79), { ratio: 1, done: true, remaining: 0 });
  assert.deepEqual(healthGoalProgress({ current_value: 85, target_value: 80 }), { ratio: 85 / 80, done: true, remaining: 0 });
});
