import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_TOOL_DOCS,
  AGENT_TOOL_SCHEMAS,
  evaluateExpression,
  executeAgentTool,
  parseToolArguments,
} from './agentTools.js';

test('tool schemas and docs stay aligned and exclude write tools', () => {
  const schemaNames = AGENT_TOOL_SCHEMAS.map((t) => t.function.name);
  const docNames = AGENT_TOOL_DOCS.map((t) => t.name);
  assert.deepEqual(schemaNames, docNames);
  assert.equal(schemaNames.length, 6);
  for (const forbidden of ['issue_refund', 'send_email', 'cancel_subscription', 'update_order']) {
    assert.equal(schemaNames.includes(forbidden), false);
  }
});

test('evaluateExpression handles arithmetic safely and rejects code injection', () => {
  assert.equal(evaluateExpression('(12 * 22) + (6 * 20)').result, 384);
  assert.equal(evaluateExpression('49.00 + 4.04').rounded, 53.04);
  assert.equal(evaluateExpression('-10 + 4 * (3 - 1)').result, -2);
  assert.equal(evaluateExpression('10 / 0').ok, false);
  assert.equal(evaluateExpression('process.exit(1)').ok, false);
  assert.equal(evaluateExpression('(1 + 2').ok, false);
  assert.equal(evaluateExpression('').ok, false);
});

test('parseToolArguments parses JSON objects and rejects arrays or invalid JSON', () => {
  assert.deepEqual(parseToolArguments('{"query":"Maya"}'), { ok: true, value: { query: 'Maya' } });
  assert.equal(parseToolArguments('[1,2]').ok, false);
  assert.equal(parseToolArguments('{bad json').ok, false);
});

test('lookup_account, lookup_order, check_rma_log, lookup_policy, and calculate return deterministic results', async () => {
  const acct = await executeAgentTool('lookup_account', JSON.stringify({ query: 'Maya Chen' }));
  assert.equal(acct.ok, true);
  assert.equal(acct.result.accountId, 'ACCT-1042');
  assert.deepEqual(acct.result.recentOrderIds, ['ORD-7712']);

  const order = await executeAgentTool('lookup_order', JSON.stringify({ order_id: 'ORD-7712' }));
  assert.equal(order.ok, true);
  assert.equal(order.result.items[0].partId, 'PART-CLIP-4');

  const rma = await executeAgentTool('check_rma_log', JSON.stringify({ part_id: 'PART-CLIP-4' }));
  assert.equal(rma.ok, true);
  assert.equal(rma.result.knownDefectBatch, 'LOT-26-W46');

  const policy = await executeAgentTool('lookup_policy', JSON.stringify({ topic: 'duplicate_charge' }));
  assert.equal(policy.ok, true);
  assert.equal(policy.result.topic, 'duplicate_charge');

  const calc = await executeAgentTool('calculate', JSON.stringify({ expression: '49 + 4.04' }));
  assert.equal(calc.ok, true);
  assert.equal(calc.result.rounded, 53.04);
});

test('get_weather uses injected weather runner and unknown tools fail cleanly', async () => {
  const weather = await executeAgentTool(
    'get_weather',
    JSON.stringify({ location: 'Denver' }),
    { weatherFn: async (loc) => ({ location: loc, tempF: 38, condition: 'Snow' }) }
  );
  assert.equal(weather.ok, true);
  assert.equal(weather.result.location, 'Denver');
  // The model is told which place it asked for, and that this is a reading
  // of right now, not of any earlier day.
  assert.equal(weather.result.requested_location, 'Denver');
  assert.equal(weather.result.observed, 'Right now, at the time of this call. This reading says nothing about the weather on any earlier date.');
  assert.equal('match_warning' in weather.result, false);

  // A guessed name the weather service matched to somewhere else (what it
  // really did with "Beacon City") comes back with a warning the model can
  // read, not as if it were the place asked for.
  const guessed = await executeAgentTool(
    'get_weather',
    JSON.stringify({ location: 'Beacon City' }),
    { weatherFn: async () => ({ location: 'Baldy Beacon', region: 'Cayo', country: 'Belize', condition: 'Fog', temp_f: 70.7 }) },
  );
  assert.equal(guessed.ok, true);
  assert.equal(guessed.result.requested_location, 'Beacon City');
  assert.equal(
    guessed.result.match_warning,
    'You asked for "Beacon City". The weather service answered for Baldy Beacon, Cayo, Belize. If that is not the place you meant, this reading is for somewhere else: do not report it as the weather in "Beacon City".',
  );

  // The tool and the standing instruction both say not to guess a city, and
  // to wait for the tool result that names it.
  const schema = AGENT_TOOL_SCHEMAS.find((tool) => tool.function.name === 'get_weather');
  assert.match(schema.function.description, /Only pass a city name that appears in the task or in an earlier tool result, never a company name, a customer name, or a guess/);
  assert.match(schema.function.description, /look it up first and call this tool in a later step/);
  const prompt = readFileSync('lib/agentRun.js', 'utf8');
  assert.match(prompt, /Do not guess account numbers, order items, prices, defect history, cities, locations, or policies/);
  assert.match(prompt, /wait for that earlier result first\. Do not call the two tools in the same step/);
  assert.match(prompt, /Never write that an earlier event was caused by today’s specific conditions \(snow, fog, rain, heat\) unless the record itself names them\. You may say today’s weather is consistent with what the record says; do not state today’s weather as the cause/);

  // The run's signal reaches the lookup, so it can stop when the visitor goes.
  const visitor = new AbortController();
  let handed = null;
  await executeAgentTool('get_weather', JSON.stringify({ location: 'Denver' }), {
    signal: visitor.signal,
    weatherFn: async (loc, options) => {
      handed = options;
      return { location: loc };
    },
  });
  assert.equal(handed.signal, visitor.signal);
  assert.match(readFileSync('lib/agentRun.js', 'utf8'), /await executeTool\(call\.name, call\.arguments, \{ signal \}\)/);

  // A lookup that fails is an error the model can read, not a crash.
  const failed = await executeAgentTool('get_weather', JSON.stringify({ location: 'Denver' }), {
    weatherFn: async () => { throw new Error('WEATHER_API_KEY is not set'); },
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.result.error, 'WEATHER_API_KEY is not set');

  const unknown = await executeAgentTool('issue_refund', JSON.stringify({ order_id: 'ORD-7712' }));
  assert.equal(unknown.ok, false);
  assert.match(unknown.result.error, /Unknown tool/);
});

test('tools reject prototype keys and overly short account queries safely', async () => {
  for (const key of ['constructor', '__proto__', 'toString']) {
    const policy = await executeAgentTool('lookup_policy', JSON.stringify({ topic: key }));
    assert.equal(policy.ok, false);
    assert.match(policy.result.error, /Unknown policy topic/);

    const rma = await executeAgentTool('check_rma_log', JSON.stringify({ part_id: key }));
    assert.equal(rma.ok, false);
    assert.match(rma.result.error, /No returns log entry/);
  }

  const tinyQuery = await executeAgentTool('lookup_account', JSON.stringify({ query: 'a' }));
  assert.equal(tinyQuery.ok, false);
});
