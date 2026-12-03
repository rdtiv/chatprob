import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TURNS,
  initialCodeSession,
  pickDataset,
  markRunFinished,
  markRunFailed,
  beginRun,
  stopRun,
  historyFromTurns,
  isThreadAtLimit,
  resetToPicker,
} from './codeSession.js';

test('code opens on the picker', () => {
  const session = initialCodeSession();
  assert.equal(session.phase, 'picker');
  assert.equal(session.datasetId, null);
  assert.equal(session.status, 'idle');
});

test('a picked card leaves the picker until reset', () => {
  const picked = pickDataset(initialCodeSession(), 'cancel-cohorts');
  assert.equal(picked.phase, 'dataset');
  assert.equal(picked.datasetId, 'cancel-cohorts');
  assert.equal(picked.status, 'idle');
  const ready = markRunFinished(beginRun(picked, null).session);
  assert.equal(ready.phase, 'dataset');
  assert.equal(ready.status, 'ready');
});

test('a new run aborts the previous controller', () => {
  const first = new AbortController();
  const started = beginRun(pickDataset(initialCodeSession(), 'weather-history'), first);
  assert.equal(first.signal.aborted, true);
  assert.equal(started.session.status, 'loading');
  assert.equal(started.session.datasetId, 'weather-history');
  assert.equal(started.controller.signal.aborted, false);
});

test('reset returns to the picker, clears the thread, and aborts an in-flight run', () => {
  const running = beginRun(pickDataset(initialCodeSession(), 'rma-log'), null);
  running.session.turns = [{ user: 'What piled up?', output: { weeks: '7-9' } }];
  assert.equal(running.session.phase, 'dataset');
  const reset = resetToPicker(running.controller);
  assert.equal(running.controller.signal.aborted, true);
  assert.equal(reset.controller, null);
  assert.equal(reset.session.phase, 'picker');
  assert.equal(reset.session.datasetId, null);
  assert.equal(reset.session.status, 'idle');
  assert.deepEqual(reset.session.turns, []);
  const again = resetToPicker(null);
  assert.equal(again.session.phase, 'picker');
  assert.deepEqual(again.session.turns, []);
});

test('markRunFailed settles any live turn, clears unverified draft, and marks it as an api error', () => {
  const started = beginRun(pickDataset(initialCodeSession(), 'support-weeks'), null);
  started.session.turns = [{ user: 'Which week?', live: true, livePhase: 'markdown', markdown: 'Unchecked 999', error: '' }];
  const failed = markRunFailed(started.session, 'Stream cut short.');
  assert.equal(failed.status, 'error');
  assert.equal(failed.turns[0].live, false);
  assert.equal(failed.turns[0].markdown, '');
  assert.equal(failed.turns[0].error, 'Stream cut short.');
  assert.equal(failed.turns[0].errorKind, 'api');
});

test('stopRun aborts the live run, drops unverified draft, and keeps earlier turns', () => {
  const started = beginRun(pickDataset(initialCodeSession(), 'support-weeks'), null);
  started.session.turns = [
    { user: 'First?', output: { week: 8 }, live: false, markdown: 'Verified', markdownSource: 'model' },
    { user: 'Second?', output: { week: 8 }, live: true, livePhase: 'markdown', markdown: 'Unverified 999' },
  ];
  const stopped = stopRun(started.session, started.controller);
  assert.equal(started.controller.signal.aborted, true);
  assert.equal(stopped.controller, null);
  assert.equal(stopped.session.status, 'ready');
  assert.equal(stopped.session.turns.length, 2);
  assert.equal(stopped.session.turns[0].markdown, 'Verified');
  assert.equal(stopped.session.turns[1].live, false);
  assert.equal(stopped.session.turns[1].stopped, true);
  assert.equal(stopped.session.turns[1].markdown, '');
  // Stopped and API-errored turns are left out of follow-up history.
  const history = historyFromTurns([
    ...stopped.session.turns,
    { user: 'Failed?', output: null, error: 'The model did not answer.', errorKind: 'api' },
  ]);
  assert.equal(history.length, 2);
  assert.equal(history[0].content, 'First?');
});

test('isThreadAtLimit activates after MAX_TURNS completed turns', () => {
  const four = Array.from({ length: MAX_TURNS - 1 }, (_, i) => ({
    user: `Q${i + 1}`,
    output: { n: i + 1 },
  }));
  assert.equal(isThreadAtLimit(four), false);
  const five = [...four, { user: `Q${MAX_TURNS}`, output: { n: MAX_TURNS } }];
  assert.equal(isThreadAtLimit(five), true);
});
