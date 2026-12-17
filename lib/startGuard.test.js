import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStartGuard, START_GUARD_MS } from './startGuard.js';

test('the first start goes through and a double-click does not', () => {
  let clock = 1000;
  const allow = createStartGuard({ now: () => clock });
  assert.equal(allow(), true);
  assert.equal(allow(), false);
  clock += START_GUARD_MS - 1;
  assert.equal(allow(), false);
});

test('a later start goes through again', () => {
  let clock = 0;
  const allow = createStartGuard({ now: () => clock });
  assert.equal(allow(), true);
  clock += START_GUARD_MS;
  assert.equal(allow(), true);
});

test('a refused click does not extend the window', () => {
  let clock = 0;
  const allow = createStartGuard({ windowMs: 100, now: () => clock });
  assert.equal(allow(), true);
  clock = 60;
  assert.equal(allow(), false);
  clock = 100;
  assert.equal(allow(), true);
});

test('every lab that starts a paid request from a button uses the guard', () => {
  // Call costs nothing to run, but its routes count requests per address, so
  // a double click must not spend two of them either.
  for (const file of ['components/CallWorkbench.js', 'components/PromptWorkbench.js', 'components/ToolsWorkbench.js', 'components/DecisionWorkbench.js', 'components/CodeWorkbench.js', 'components/AgentWorkbench.js']) {
    const source = readFileSync(file, 'utf8');
    assert.match(source, /useState\(\(\) => createStartGuard\(\)\)/, `${file} creates one guard for its lifetime`);
    assert.match(source, /if \(!allowStart\(\)\) return;/, `${file} asks the guard before it starts`);
  }
});
