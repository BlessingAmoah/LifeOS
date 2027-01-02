import assert from 'node:assert/strict';

export async function verifyImmigrationPaths(request, peer) {
  const created = await request('/status-timeline', 'POST',
    { case_type: 'Release STEM OPT case', current_status: 'Active', start_date: '2026-01-01', end_date: '2027-03-31' });
  assert.equal(created.status, 201);
  const caseId = created.data.id;
  const start = `/immigration-paths/cases/${caseId}`;
  const path = {
    path: 'stem_opt', label: 'STEM OPT extension',
    steps: [
      { step_key: 'signed_i983', title: 'Sign I-983', due_date: null, documents_needed: 'Signed I-983', follow_up: '' },
      { step_key: 'file_i765', title: 'File I-765', due_date: '2027-03-31', documents_needed: 'I-20', follow_up: 'Window', critical: true },
      { step_key: 'receipt_notice', title: 'Receipt notice', due_date: '2027-02-14' },
    ],
  };
  const stepsFor = async (as = request) => (await as('/immigration-paths/steps')).data.filter(step => step.case_id === caseId);
  const deadlines = async () => (await request('/deadlines-reminders')).data.filter(item => item.deadline_type === path.label);

  assert.equal((await peer(start, 'POST', path)).status, 404, 'Another user cannot start a path on this case');
  for (const invalid of [
    { ...path, path: 'Bad key' }, { ...path, steps: [] }, { ...path, label: ' ' },
    { ...path, steps: [{ ...path.steps[1], due_date: '2027-02-30' }] },
    { ...path, steps: [path.steps[0], path.steps[0]] },
    { ...path, steps: [{ ...path.steps[0], title: ' ' }] },
  ]) assert.equal((await request(start, 'POST', invalid)).status, 400);
  assert.equal((await request('/immigration-paths/cases/not-a-case', 'POST', path)).status, 400);
  assert.deepEqual(await stepsFor(), []);

  const started = await request(start, 'POST', path);
  assert.equal(started.status, 201);
  assert.deepEqual(started.data.map(step => [step.step_key, step.position, step.due_date, step.status, step.critical]), [
    ['signed_i983', 0, null, 'open', false], ['file_i765', 1, '2027-03-31', 'open', true], ['receipt_notice', 2, '2027-02-14', 'open', false],
  ]);
  assert.equal(started.data[0].follow_up, null);
  assert.deepEqual((await deadlines()).map(item => [item.title, item.deadline_calendar_date, item.is_critical]),
    [['Receipt notice', '2027-02-14', false], ['File I-765', '2027-03-31', true]], 'Dated steps feed the deadline queue');
  const links = (await request('/status-timeline/case-steps')).data.filter(link => link.case_id === caseId);
  assert.deepEqual(new Set(links.map(link => link.record_id)), new Set(started.data.filter(step => step.deadline_id).map(step => step.deadline_id)));

  const again = await request(start, 'POST', path);
  assert.equal(again.status, 409, 'Starting the same path twice is rejected');
  assert.match(again.data.error, /already has the STEM OPT extension path/);
  assert.equal((await stepsFor()).length, 3);
  assert.equal((await deadlines()).length, 2);
  assert.deepEqual(await stepsFor(peer), []);

  const [undated, filing, receipt] = started.data;
  const step = id => `/immigration-paths/steps/${id}`;
  const addStep = `/immigration-paths/cases/${caseId}/paths/stem_opt/steps`;
  assert.equal((await peer(addStep, 'POST', { title: 'Peer step' })).status, 404, 'Another user cannot add steps to this case');
  assert.equal((await request(`/immigration-paths/cases/${caseId}/paths/h1b/steps`, 'POST', { title: 'No path' })).status, 404,
    'Steps can only be added to a path the case already has');
  for (const invalid of [{ title: ' ' }, { title: 'Bad date', due_date: '2027-02-30' }]) {
    assert.equal((await request(addStep, 'POST', invalid)).status, 400);
  }
  const added = await request(addStep, 'POST', { title: 'Book biometrics', due_date: '2027-03-03' });
  assert.deepEqual([added.status, added.data.title, added.data.path_label, added.data.due_date, added.data.position, added.data.status],
    [201, 'Book biometrics', 'STEM OPT extension', '2027-03-03', 3, 'open']);
  assert.ok((await deadlines()).some(item => item.id === added.data.deadline_id), 'An added dated step joins the deadline queue');
  assert.equal((await request(step(added.data.id), 'DELETE')).status, 204);
  assert.equal((await peer(step(filing.id), 'PUT', { status: 'completed' })).status, 404);
  assert.equal((await peer(step(filing.id), 'DELETE')).status, 404);
  for (const invalid of [{}, { status: 'done' }, { due_date: '2027-13-01' }, { title: '' }, { completed_date: '2027-01-01' }]) {
    assert.equal((await request(step(filing.id), 'PUT', invalid)).status, 400);
  }

  const completed = await request(step(filing.id), 'PUT', { status: 'completed', completed_date: '2027-01-05' });
  assert.deepEqual([completed.status, completed.data.status, completed.data.completed_date], [200, 'completed', '2027-01-05']);
  const filingDeadline = (await request(`/deadlines-reminders/${filing.deadline_id}`)).data;
  assert.equal(filingDeadline.completed, true, 'Completing a dated step completes its deadline');
  assert.equal((await request(`/deadlines-reminders/${receipt.deadline_id}`, 'PUT', { completed: true, completed_date: '2027-02-10' })).status, 200);
  assert.equal((await stepsFor()).find(item => item.id === receipt.id).status, 'completed', 'Completing the deadline completes the step');

  const dated = await request(step(undated.id), 'PUT', { title: 'Sign I-983 with employer', due_date: '2027-01-20', follow_up: 'Keep a copy' });
  assert.deepEqual([dated.status, dated.data.title, dated.data.due_date, dated.data.follow_up], [200, 'Sign I-983 with employer', '2027-01-20', 'Keep a copy']);
  assert.ok((await deadlines()).some(item => item.id === dated.data.deadline_id && item.title === 'Sign I-983 with employer'));
  const skipped = await request(step(undated.id), 'PUT', { status: 'skipped' });
  assert.deepEqual([skipped.data.status, skipped.data.due_date, skipped.data.deadline_id], ['skipped', null, null]);
  assert.equal((await request(`/deadlines-reminders/${dated.data.deadline_id}`)).status, 404, 'Skipping removes the reminder');
  assert.equal((await request(step(undated.id), 'PUT', { status: 'open' })).data.status, 'open');

  assert.equal((await request(step(filing.id), 'DELETE')).status, 204);
  assert.equal((await request(`/deadlines-reminders/${filing.deadline_id}`)).status, 404, 'Deleting a step removes its reminder');
  assert.deepEqual((await stepsFor()).map(item => item.step_key), ['signed_i983', 'receipt_notice']);
  for (const item of await stepsFor()) assert.equal((await request(step(item.id), 'DELETE')).status, 204);
  assert.equal((await request(`/status-timeline/${caseId}`, 'DELETE')).status, 200);
  console.log('Verified owner-scoped immigration path steps, validation, deadline queue sync, and duplicate-start protection.');
}
