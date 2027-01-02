import assert from 'node:assert/strict';

const pick = (row, keys) => Object.fromEntries(keys.map(key => [key, row[key]]));

export async function verifyGrowthLogs(request, peer) {
  const prayer = { title: 'Release prayer request', for_whom: 'A friend', scripture: 'Philippians 4:6', notes: 'Rest and support',
    started_on: '2026-03-01' };
  const created = await request('/prayer-requests', 'POST', prayer);
  assert.equal(created.status, 201);
  assert.deepEqual(pick(created.data, ['title', 'for_whom', 'started_on', 'answered_on', 'answer', 'testimony_entry_id']),
    { title: prayer.title, for_whom: prayer.for_whom, started_on: '2026-03-01', answered_on: null, answer: '', testimony_entry_id: null });
  const other = await request('/prayer-requests', 'POST', { title: 'Release open prayer' });
  assert.equal(other.status, 201);
  assert.equal((await request('/prayer-requests', 'POST', { ...prayer, title: '  ' })).status, 400);
  assert.equal((await request('/prayer-requests', 'POST', { ...prayer, started_on: '2026-02-30' })).status, 400);
  const edited = await request(`/prayer-requests/${created.data.id}`, 'PUT', { ...prayer, notes: 'Rest, support, and healing' });
  assert.deepEqual([edited.status, edited.data.notes, edited.data.started_on], [200, 'Rest, support, and healing', '2026-03-01']);
  assert.equal((await request(`/prayer-requests/${created.data.id}/answer`, 'PUT', { answered_on: '2026-13-01', answer: 'x' })).status, 400);
  const answered = await request(`/prayer-requests/${created.data.id}/answer`, 'PUT',
    { answered_on: '2026-04-02', answer: 'A neighbor offered weekly meals.' });
  assert.deepEqual([answered.status, answered.data.answered_on, answered.data.answer], [200, '2026-04-02', 'A neighbor offered weekly meals.']);
  const ids = ({ data }) => data.map(row => row.id).sort();
  assert.deepEqual(ids(await request('/prayer-requests?status=answered')), [created.data.id]);
  assert.deepEqual(ids(await request('/prayer-requests?status=praying')), [other.data.id]);
  assert.deepEqual(ids(await request('/prayer-requests')), [created.data.id, other.data.id].sort());
  assert.deepEqual(ids(await request('/prayer-requests?year=2026')), [created.data.id], 'Year filters answered prayers by answered date');
  assert.deepEqual((await request('/prayer-requests?year=2025')).data, []);
  assert.equal((await request('/prayer-requests?status=later')).status, 400);
  const grace = await request('/stewardship/evidence-of-grace', 'POST',
    { pillar: 'christian_life', title: 'Answered prayer: Release prayer request', description: answered.data.answer, testimony: '' });
  assert.equal(grace.status, 201);
  assert.equal((await request(`/prayer-requests/${other.data.id}/testimony`, 'PUT', { testimony_entry_id: grace.data.id })).status, 404,
    'Only answered prayers can link a testimony');
  const linked = await request(`/prayer-requests/${created.data.id}/testimony`, 'PUT', { testimony_entry_id: grace.data.id });
  assert.deepEqual([linked.status, linked.data.testimony_entry_id], [200, grace.data.id]);
  assert.deepEqual((await peer('/prayer-requests')).data, []);
  for (const [path, method, body] of [
    [`/prayer-requests/${created.data.id}`, 'PUT', prayer],
    [`/prayer-requests/${created.data.id}/answer`, 'PUT', { answered_on: '2026-04-03', answer: '' }],
    [`/prayer-requests/${created.data.id}/reopen`, 'POST'],
    [`/prayer-requests/${created.data.id}`, 'DELETE'],
  ]) assert.equal((await peer(path, method, body)).status, 404, `Another user cannot ${method} ${path}`);
  const peerPrayer = await peer('/prayer-requests', 'POST', { title: 'Peer prayer', started_on: '2026-03-01' });
  await peer(`/prayer-requests/${peerPrayer.data.id}/answer`, 'PUT', { answered_on: '2026-04-02', answer: '' });
  assert.equal((await peer(`/prayer-requests/${peerPrayer.data.id}/testimony`, 'PUT', { testimony_entry_id: grace.data.id })).status, 404,
    'Another user cannot link to this Grace Log entry');
  assert.equal((await peer(`/prayer-requests/${peerPrayer.data.id}`, 'DELETE')).status, 204);
  const reopened = await request(`/prayer-requests/${created.data.id}/reopen`, 'POST');
  assert.deepEqual(pick(reopened.data, ['answered_on', 'answer', 'testimony_entry_id']), { answered_on: null, answer: '', testimony_entry_id: null });
  for (const id of [created.data.id, other.data.id]) assert.equal((await request(`/prayer-requests/${id}`, 'DELETE')).status, 204);
  assert.deepEqual((await request('/prayer-requests')).data, []);

  const book = { entry_type: 'book', title: 'Release reading', source: 'A. Author', status: 'in_progress', progress: '62%',
    key_lesson: 'Plan the first task the night before.', application: '', applied_on: '2026-05-01' };
  const entry = await request('/learning-log', 'POST', book);
  assert.equal(entry.status, 201);
  assert.equal(entry.data.applied_on, null, 'An entry without an application is not applied');
  const course = await request('/learning-log', 'POST', { entry_type: 'course', title: 'Release course', status: 'planned',
    application: 'Used the checklist at work', applied_on: '2025-11-03' });
  assert.deepEqual([course.status, course.data.applied_on], [201, '2025-11-03']);
  for (const invalid of [{ ...book, entry_type: 'podcast' }, { ...book, status: 'paused' }, { ...book, title: '' },
    { ...book, progress: 'x'.repeat(61) }, { ...book, application: 'Applied', applied_on: '2026-02-30' }]) {
    assert.equal((await request('/learning-log', 'POST', invalid)).status, 400);
  }
  const applied = await request(`/learning-log/${entry.data.id}`, 'PUT',
    { ...book, status: 'done', progress: '', application: 'Chose tomorrow’s first task each evening.', applied_on: '2026-05-01' });
  assert.deepEqual(pick(applied.data, ['status', 'progress', 'applied_on']), { status: 'done', progress: '', applied_on: '2026-05-01' });
  const keptDate = await request(`/learning-log/${entry.data.id}`, 'PUT', { ...book, status: 'done', application: 'Still applying it.', applied_on: null });
  assert.equal(keptDate.data.applied_on, '2026-05-01', 'Editing the application keeps its applied date');
  const learningIds = ({ data }) => data.map(row => row.id).sort();
  assert.deepEqual(learningIds(await request('/learning-log?type=course')), [course.data.id]);
  assert.deepEqual(learningIds(await request('/learning-log?year=2026')), [entry.data.id], 'Year filters by applied date');
  assert.deepEqual(learningIds(await request('/learning-log?year=2025')), [course.data.id]);
  assert.equal((await request('/learning-log?type=video')).status, 400);
  const cleared = await request(`/learning-log/${entry.data.id}`, 'PUT', { ...book, application: '   ' });
  assert.equal(cleared.data.applied_on, null, 'Clearing the application clears the applied date');
  assert.deepEqual((await peer('/learning-log')).data, []);
  assert.equal((await peer(`/learning-log/${entry.data.id}`, 'PUT', book)).status, 404);
  assert.equal((await peer(`/learning-log/${entry.data.id}`, 'DELETE')).status, 404);
  for (const id of [entry.data.id, course.data.id]) assert.equal((await request(`/learning-log/${id}`, 'DELETE')).status, 204);
  assert.deepEqual((await request('/learning-log')).data, []);
  console.log('Verified owner-scoped prayer requests with answers and testimony links, and the learning log applied-year filter.');
}
