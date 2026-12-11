import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialEvalsSession,
  isEvalsSessionDirty,
  selectEvalScenario,
  resetEvalsToPicker,
  toggleEvalModel,
  applyEvalModelPreset,
  setEvalSort,
  selectEvalCell,
  beginEvalRun,
  applyEvalEvent,
  stopEvalRun,
  readEvalsStream,
  cellKey,
} from './evalsSession.js';

test('evals session reducer manages selection, streaming cells, auto-inspecting first failure, and sorting', () => {
  let state = initialEvalsSession();
  assert.equal(isEvalsSessionDirty(state), false);

  state = selectEvalScenario(state, 'dock-extract');
  assert.equal(isEvalsSessionDirty(state), true);
  assert.equal(state.scenarioId, 'dock-extract');
  assert.equal(state.variantId, 'strict');

  state = applyEvalModelPreset(state, ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol']);
  assert.deepEqual(state.selectedModelIds, ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol']);

  // Prevent deselecting the last remaining model.
  state = toggleEvalModel(state, 'openai/gpt-6.2-sol');
  assert.deepEqual(state.selectedModelIds, ['anthropic/claude-haiku-5.5']);
  state = toggleEvalModel(state, 'anthropic/claude-haiku-5.5');
  assert.deepEqual(state.selectedModelIds, ['anthropic/claude-haiku-5.5']);

  state = toggleEvalModel(state, 'openai/gpt-6.2-sol');
  state = beginEvalRun(state);
  assert.equal(state.status, 'running');

  state = applyEvalEvent(state, {
    type: 'start',
    modelIds: ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol'],
    request: { scenarioId: 'dock-extract' },
  });
  state = applyEvalEvent(state, {
    type: 'cell',
    modelId: 'anthropic/claude-haiku-5.5',
    caseId: 'clean',
    ok: true,
    passed: true,
    passedChecks: 4,
    totalChecks: 4,
    checks: [],
  });
  state = applyEvalEvent(state, {
    type: 'cell',
    modelId: 'openai/gpt-6.2-sol',
    caseId: 'clean',
    ok: true,
    passed: false,
    passedChecks: 3,
    totalChecks: 4,
    checks: [],
  });
  assert.ok(state.cells[cellKey('openai/gpt-6.2-sol', 'clean')]);

  state = applyEvalEvent(state, { type: 'done', totals: { completedCells: 2, totalCostUsd: 0.001 } });
  assert.equal(state.status, 'done');
  assert.deepEqual(state.selectedCell, { modelId: 'openai/gpt-6.2-sol', caseId: 'clean' });

  state = selectEvalCell(state, 'anthropic/claude-haiku-5.5', 'clean');
  assert.deepEqual(state.selectedCell, { modelId: 'anthropic/claude-haiku-5.5', caseId: 'clean' });

  state = setEvalSort(state, 'cost');
  assert.equal(state.sortBy, 'cost');

  const stopped = stopEvalRun(beginEvalRun(state));
  assert.equal(stopped.status, 'stopped');

  const reset = resetEvalsToPicker(state);
  assert.equal(reset.scenarioId, null);
  assert.deepEqual(reset.selectedModelIds, ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol']);
});

test('readEvalsStream parses chunked NDJSON events across arbitrary byte boundaries', async () => {
  const payload = [
    JSON.stringify({ type: 'start', modelIds: ['m1'] }),
    JSON.stringify({ type: 'cell', modelId: 'm1', caseId: 'c1', ok: true, passed: true }),
    JSON.stringify({ type: 'done', totals: { completedCells: 1 } }),
  ].join('\n') + '\n';

  const encoder = new TextEncoder();
  const bytes = encoder.encode(payload);
  let offset = 0;
  const fakeStream = {
    getReader() {
      return {
        async read() {
          if (offset >= bytes.length) return { done: true, value: undefined };
          const slice = bytes.slice(offset, offset + 11);
          offset += 11;
          return { done: false, value: slice };
        },
        releaseLock() {},
      };
    },
  };

  const received = [];
  await readEvalsStream(fakeStream, (ev) => received.push(ev));
  assert.deepEqual(received.map((e) => e.type), ['start', 'cell', 'done']);
});
