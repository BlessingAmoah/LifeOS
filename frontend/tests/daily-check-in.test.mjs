import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { format } from 'date-fns';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StaticRouter } from 'react-router-dom/server.js';

test('Tasks place completed records below open tasks and show resolutions separately', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Tasks } = await server.ssrLoadModule('/src/pages/Tasks.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(['planner-tasks', 'daily', format(new Date(), 'yyyy-MM-dd')], [
    { id: 'done', title: 'Send report', completed_at: '2026-12-01T00:00:00Z' },
    { id: 'open', title: 'Review notes', completed_at: null },
  ]);
  client.setQueryData(['planner-tasks', 'resolution', null], [{ id: 'long', title: 'Read more', completed_at: null }]);
  const render = location => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location }, React.createElement(Tasks))))
    .replace(/<!--.*?-->/g, '');
  assert.match(render('/dashboard/tasks'), /Open \(1\).*Complete Review notes.*Completed \(1\).*Reopen Send report/);
  const resolutions = render('/dashboard/tasks?view=resolution');
  assert.match(resolutions, /New resolution.*Complete Read more/);
  assert.doesNotMatch(resolutions, /Go to date|Send report/);
});

test('Today separates daily, completed, and unscheduled habits', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Habits } = await server.ssrLoadModule('/src/pages/Habits.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  const today = format(new Date(), 'yyyy-MM-dd');
  client.setQueryData(['habits', ''], [
    { id: 'walk', name: 'Walk', frequency: 'daily', calendarDataWithStatus: [{ date: today, status: 'partial' }] },
    { id: 'read', name: 'Read', frequency: 'weekly', calendarDataWithStatus: [] },
    { id: 'rest', name: 'Rest', frequency: 'daily', calendarDataWithStatus: [{ date: today, status: 'not_today' }] },
    { id: 'write', name: 'Write', frequency: 'daily', calendarDataWithStatus: [{ date: today, status: 'completed' }] },
  ]);
  const render = location => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location }, React.createElement(Habits))))
    .replace(/<!--.*?-->/g, '');
  const html = render('/dashboard/habits');
  assert.match(html, /1 daily habit to check in.*Mark Walk done/);
  assert.match(html, /Done today \(1\)<\/summary>.*<strong>Write<\/strong>/);
  assert.match(html, /Other habits \(2\)<\/summary>.*<strong>Read<\/strong>.*<strong>Rest<\/strong>/);
  assert.doesNotMatch(html, /Mark Write done/);
  assert.match(render('/dashboard/habits?view=list'), /aria-pressed="true"[^>]*>All habits<\/button>/);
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
  assert.match(render(), /No log yet.*>Log today<\/button>/);
  client.setQueryData(['health'], [{ id: 'today', logged_on: `${format(new Date(), 'yyyy-MM-dd')}T00:00:00.000Z`, sleep_hours: '7.5', energy_level: 6 }]);
  assert.match(render(), /Sleep: 7\.5 h\. Energy: 6\/10\. .*Edit today’s log/);
});
