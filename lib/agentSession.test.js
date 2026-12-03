import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_SCENARIOS } from './agentScenarios.js';
import {
  applyAgentEvent,
  beginAgentRun,
  failAgentRun,
  initialAgentSession,
  isAgentSessionDirty,
  resetAgentToPicker,
  selectAgentScenario,
  setAgentMaxSteps,
  stopAgentRun,
} from './agentSession.js';

test('initial Agent session starts cleanly on the picker', () => {
  const s = initialAgentSession();
  assert.equal(s.view, 'picker');
  assert.equal(isAgentSessionDirty(s), false);
});

test('Agent session applies streamed loop events and resets back to picker', () => {
  let s = initialAgentSession();
  s = selectAgentScenario(s, AGENT_SCENARIOS[0]);
  assert.equal(s.view, 'task');
  assert.equal(isAgentSessionDirty(s), true);

  s = setAgentMaxSteps(s, 4);
  assert.equal(s.maxSteps, 4);

  s = beginAgentRun(s);
  assert.equal(s.status, 'running');

  s = applyAgentEvent(s, { type: 'start', model: 'gpt-4o-mini', maxSteps: 4 });
  s = applyAgentEvent(s, { type: 'step_start', step: 1, maxSteps: 4, messageCount: 2 });
  s = applyAgentEvent(s, {
    type: 'step_model',
    step: 1,
    durationMs: 210,
    decision: 'tools',
    toolCalls: [{ id: 'c1', name: 'lookup_account', arguments: '{"query":"Maya"}', parsedArgs: { query: 'Maya' } }],
  });
  assert.equal(s.steps[0].status, 'running_tools');

  s = applyAgentEvent(s, {
    type: 'tool_result',
    step: 1,
    callId: 'c1',
    name: 'lookup_account',
    ok: true,
    durationMs: 2,
    result: { accountId: 'ACCT-1042' },
  });
  assert.equal(s.steps[0].status, 'complete');
  assert.equal(s.steps[0].toolCalls[0].ok, true);

  s = applyAgentEvent(s, { type: 'answer', step: 2, text: 'Verified.', truncatedByCap: false });
  s = applyAgentEvent(s, {
    type: 'done',
    model: 'gpt-4o-mini',
    stopReason: 'completed',
    totalSteps: 2,
    totalToolCalls: 1,
    totalMs: 420,
    echoedMessages: [{ role: 'user', content: 'hi' }],
    echoedTools: [],
  });
  assert.equal(s.status, 'done');
  assert.equal(s.answer.text, 'Verified.');
  assert.equal(s.totalToolCalls, 1);

  const reset = resetAgentToPicker(s);
  assert.equal(reset.view, 'picker');
  assert.equal(reset.maxSteps, 4);
  assert.equal(isAgentSessionDirty(reset), false);
});

test('stopAgentRun and failAgentRun settle running state cleanly', () => {
  let s = beginAgentRun(selectAgentScenario(initialAgentSession(), AGENT_SCENARIOS[1]));
  s = applyAgentEvent(s, { type: 'step_start', step: 1, maxSteps: 6, messageCount: 2 });
  const stopped = stopAgentRun(s);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.steps[0].status, 'stopped');

  const failed = failAgentRun(s, 'Network failed');
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'Network failed');
  assert.equal(failed.steps[0].status, 'stopped');

  const errorEvent = applyAgentEvent(s, { type: 'error', message: 'Upstream timeout' });
  assert.equal(errorEvent.status, 'error');
  assert.equal(errorEvent.error, 'Upstream timeout');
  assert.equal(errorEvent.steps[0].status, 'stopped');
});
