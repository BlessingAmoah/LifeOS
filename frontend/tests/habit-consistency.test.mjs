import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const load = async t => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  return server.ssrLoadModule('/src/utils/habitConsistency.ts');
};
const log = (date, status = 'completed') => ({ date, status });

test('Daily consistency counts partial check-ins as half and leaves today and later days open', async t => {
  const { habitConsistency } = await load(t);
  // Wednesday, December 23, 2026; the habit started the Monday before.
  const result = habitConsistency({ frequency: 'daily', scheduled_on: '2026-12-21' },
    [log('2026-12-21'), log('2026-12-22', 'partial')], '2026-12-23');
  assert.deepEqual(result.week.map(day => day.state),
    ['done', 'partial', 'pending', 'future', 'future', 'future', 'future']);
  assert.deepEqual(result.thisWeek, { score: 1.5, eligible: 2, rate: .75 });
  assert.deepEqual(result.lastFourWeeks, { score: 1.5, eligible: 2, rate: .75 });
  const answered = habitConsistency({ frequency: 'daily', scheduled_on: '2026-12-21' },
    [log('2026-12-21'), log('2026-12-22', 'partial'), log('2026-12-23', 'not_completed')], '2026-12-23');
  assert.deepEqual(answered.thisWeek, { score: 1.5, eligible: 3, rate: .5 });
});

test('Daily consistency excludes days before the local creation date and skipped days', async t => {
  const { habitConsistency } = await load(t);
  const created = new Date(2026, 11, 22, 9).toISOString();
  const result = habitConsistency({ frequency: 'daily', created_at: created },
    [log('2026-12-23', 'not_today'), log('2026-12-24')], '2026-12-25');
  assert.deepEqual(result.week.map(day => day.state),
    ['off', 'missed', 'skipped', 'done', 'pending', 'future', 'future']);
  assert.deepEqual(result.thisWeek, { score: 1, eligible: 2, rate: .5 });
  assert.equal(result.lastFourWeeks.eligible, 2);
  assert.deepEqual(habitConsistency({ frequency: 'daily', created_at: created }, [], '2026-12-22').thisWeek,
    { score: 0, eligible: 0, rate: null });
});

test('Weekday habits only count scheduled Monday-to-Friday dates', async t => {
  const { habitConsistency } = await load(t);
  const logs = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-26'].map(date => log(date));
  const result = habitConsistency({ frequency: 'weekdays', scheduled_on: '2026-12-21' }, logs, '2026-12-27');
  assert.deepEqual(result.week.map(day => day.state), ['done', 'done', 'done', 'done', 'missed', 'off', 'off']);
  assert.deepEqual(result.thisWeek, { score: 4, eligible: 5, rate: .8 });
});

test('Weekly consistency tracks this week against its target and the last eight weeks met', async t => {
  const { habitConsistency } = await load(t);
  const habit = { frequency: 'weekly', scheduled_on: '2026-11-09' };
  const logs = [log('2026-11-03'), log('2026-11-10', 'partial'), log('2026-11-16', 'not_today'),
    log('2026-11-23'), log('2026-12-07'), log('2026-12-14')];
  const open = habitConsistency(habit, logs, '2026-12-23');
  assert.deepEqual(open.thisWeek, { score: 0, state: 'pending' });
  // Nov 2 predates the start, Nov 16 was skipped, Nov 30 was missed, and this week is still open.
  assert.deepEqual(open.weeksMet, { score: 3.5, eligible: 5, rate: .7, met: 3 });
  const met = habitConsistency(habit, [...logs, log('2026-12-22')], '2026-12-23');
  assert.deepEqual(met.thisWeek, { score: 1, state: 'done' });
  assert.deepEqual(met.weeksMet, { score: 4.5, eligible: 6, rate: .75, met: 4 });
  const partial = habitConsistency(habit, [...logs, log('2026-12-22', 'partial')], '2026-12-23');
  assert.deepEqual(partial.thisWeek, { score: .5, state: 'partial' });
  const unmet = habitConsistency({ frequency: 'weekly', scheduled_on: '2026-12-10' },
    [log('2026-12-10', 'not_completed')], '2026-12-23');
  assert.deepEqual(unmet.thisWeek, { score: 0, state: 'future' });
  assert.deepEqual(unmet.weeksMet, { score: 0, eligible: 2, rate: 0, met: 0 });
  const created = new Date(2026, 11, 16, 9).toISOString();
  assert.equal(habitConsistency({ frequency: 'weekly', created_at: created }, [], '2026-12-23').weeksMet.eligible, 0,
    'a week due before the habit was created is excluded');
  assert.deepEqual(habitConsistency({ frequency: 'weekly', created_at: created }, [log('2026-12-17')], '2026-12-23').weeksMet,
    { score: 1, eligible: 1, rate: 1, met: 1 });
  assert.equal(habitConsistency({ frequency: 'monthly' }, logs, '2026-12-23'), null);
  assert.equal(habitConsistency({ frequency: 'daily', recurring: false, scheduled_on: '2026-12-23' }, [], '2026-12-23'), null);
});

test('A times-per-week habit is met by completed days, with partial days counting half toward consistency', async t => {
  const { habitConsistency } = await load(t);
  const gym = { frequency: 'weekly', weekly_target: 3, scheduled_on: '2026-11-30' };
  const logs = [log('2026-11-30'), log('2026-12-02'), log('2026-12-04'),
    log('2026-12-07'), log('2026-12-08'), log('2026-12-10', 'partial'), log('2026-12-15', 'not_today'),
    log('2026-12-21'), log('2026-12-22', 'partial')];
  const open = habitConsistency(gym, logs, '2026-12-23');
  assert.equal(open.target, 3);
  assert.deepEqual(open.thisWeek, { score: .5, state: 'pending' });
  // Met, 2.5 of 3, skipped, and this open week; weeks before the start are not counted.
  // Only the whole week counts as met; the 2.5-of-3 week adds partial credit to the rate only.
  assert.deepEqual(open.weeksMet, { score: 1.5, eligible: 2, rate: .75, met: 1 });
  const met = habitConsistency(gym, [...logs.slice(0, -1), log('2026-12-22'), log('2026-12-23')], '2026-12-23');
  assert.deepEqual(met.thisWeek, { score: 1, state: 'done' });
  assert.deepEqual(met.weeksMet, { score: 2.5, eligible: 3, rate: 2.5 / 3, met: 2 });
  assert.deepEqual(habitConsistency({ ...gym, frequency: 'daily' }, [], '2026-12-23').kind, 'daily',
    'a stale target is ignored outside weekly habits');
});

test('A times-per-week habit offers each day until met and streaks count met weeks', async t => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { habitCheckIn } = await server.ssrLoadModule('/src/utils/habitSchedule.ts');
  const { habitExportStats, habitStreak } = await server.ssrLoadModule('/src/utils/habitStats.ts');
  const gym = { frequency: 'weekly', weekly_target: 3 };
  const week = [log('2026-12-21'), log('2026-12-22')];
  assert.deepEqual(habitCheckIn(gym, week.slice(0, 1), '2026-12-22'),
    { dueOn: '2026-12-22', log: undefined, done: false, skipped: false, week: { done: 1, target: 3 } });
  assert.deepEqual(habitCheckIn(gym, week, '2026-12-22'),
    { dueOn: '2026-12-22', log: week[1], done: true, skipped: false, week: { done: 2, target: 3 } });
  assert.equal(habitCheckIn(gym, week, '2026-12-23').done, false, 'the next day is offered until the target is met');
  const met = [...week, log('2026-12-23')];
  assert.deepEqual(habitCheckIn(gym, met, '2026-12-25'),
    { dueOn: '2026-12-25', log: met[2], done: true, skipped: false, week: { done: 3, target: 3 } });
  const once = habitCheckIn({ frequency: 'weekly' }, week, '2026-12-23');
  assert.equal(once.dueOn, '2026-12-21');
  assert.equal(once.week, undefined);

  const history = [log('2026-12-01'), log('2026-12-03'), log('2026-12-07'), log('2026-12-09'), log('2026-12-11'),
    log('2026-12-14'), log('2026-12-15'), log('2026-12-19'), ...week];
  assert.equal(habitStreak(gym, history, '2026-12-23'), 2, 'the open week does not break the streak');
  assert.equal(habitStreak(gym, [...history, log('2026-12-23')], '2026-12-23'), 3);
  assert.equal(habitStreak({ frequency: 'weekly' }, history, '2026-12-23'), 4);
  assert.deepEqual(habitExportStats(gym, history, '2026-12-23'), { weeklySuccessRate: '67%', totalCompletions: 10 });
});
