import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_MAX_CALLS_PER_STEP,
  FOREIGN_TOOLS_ERROR,
  streamAgentRun,
  validateAgentBody,
} from './agentRun.js';

test('validateAgentBody rejects client-supplied tools and blank tasks', () => {
  assert.deepEqual(validateAgentBody({ task: 'Check order', tools: [] }), {
    ok: false,
    status: 400,
    error: FOREIGN_TOOLS_ERROR,
  });
  assert.equal(validateAgentBody({ task: '   ' }).ok, false);
  assert.equal(validateAgentBody({ task: 'Check Maya', maxSteps: 99 }).maxSteps, 6);
  assert.equal(validateAgentBody({ task: 'Check Maya', maxSteps: 0 }).maxSteps, 1);
});

test('streamAgentRun runs a multi-step tool loop and appends role:tool results between rounds', async () => {
  const seenCalls = [];
  const events = [];

  const responses = [
    {
      model: 'gpt-4o-mini-2024-07-18',
      usage: { prompt_tokens: 180, completion_tokens: 24, total_tokens: 204 },
      choices: [{
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_1',
            type: 'function',
            function: { name: 'lookup_account', arguments: JSON.stringify({ query: 'Maya Chen' }) },
          }],
        },
      }],
    },
    {
      model: 'gpt-4o-mini-2024-07-18',
      usage: { prompt_tokens: 290, completion_tokens: 22, total_tokens: 312 },
      choices: [{
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_2',
            type: 'function',
            function: { name: 'lookup_order', arguments: JSON.stringify({ order_id: 'ORD-7712' }) },
          }],
        },
      }],
    },
    {
      model: 'gpt-4o-mini-2024-07-18',
      usage: { prompt_tokens: 420, completion_tokens: 45, total_tokens: 465 },
      choices: [{
        message: {
          role: 'assistant',
          content: 'Maya Chen placed order ORD-7712 containing PART-CLIP-4.',
        },
      }],
    },
  ];

  const outcome = await streamAgentRun(
    { task: 'Check Maya Chen and her order.', maxSteps: 4 },
    {
      emit: (evt) => events.push(evt),
      createCompletion: async (options) => {
        seenCalls.push(options);
        return responses.shift();
      },
    }
  );

  assert.equal(outcome.ok, true);
  assert.equal(outcome.stopReason, 'completed');
  assert.equal(outcome.totalSteps, 3);
  assert.equal(outcome.totalToolCalls, 2);

  // Messages grow across rounds: 2 -> 4 -> 6.
  assert.deepEqual(seenCalls.map((c) => c.messages.length), [2, 4, 6]);
  assert.equal(seenCalls[1].messages[3].role, 'tool');
  assert.equal(seenCalls[1].messages[3].tool_call_id, 'call_1');

  const done = events.find((e) => e.type === 'done');
  assert.ok(done);
  assert.equal(done.totalToolCalls, 2);
  assert.equal(done.usage.rounds.length, 3);
  assert.equal(done.echoedMessages.length, 6);
});

test('streamAgentRun enforces maxSteps with a final tool_choice: none wrap-up', async () => {
  const seenCalls = [];
  const events = [];

  let callNum = 0;
  const outcome = await streamAgentRun(
    { task: 'Keep calling tools.', maxSteps: 2 },
    {
      emit: (evt) => events.push(evt),
      createCompletion: async (options) => {
        seenCalls.push(options);
        callNum += 1;
        if (options.tool_choice === 'none') {
          return {
            model: 'gpt-4o-mini',
            usage: { prompt_tokens: 310, completion_tokens: 30, total_tokens: 340 },
            choices: [{ message: { role: 'assistant', content: 'Wrapped up after 2 steps.' } }],
          };
        }
        return {
          model: 'gpt-4o-mini',
          usage: { prompt_tokens: 150 + callNum * 50, completion_tokens: 20, total_tokens: 170 + callNum * 50 },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: `call_${callNum}`,
                type: 'function',
                function: { name: 'lookup_policy', arguments: JSON.stringify({ topic: 'refund' }) },
              }],
            },
          }],
        };
      },
    }
  );

  assert.equal(outcome.ok, true);
  assert.equal(outcome.stopReason, 'step_cap');
  assert.equal(seenCalls.length, 3);
  assert.equal(seenCalls[2].tool_choice, 'none');

  const answerEvent = events.find((e) => e.type === 'answer');
  assert.equal(answerEvent.truncatedByCap, true);
  assert.equal(answerEvent.text, 'Wrapped up after 2 steps.');
});

test('streamAgentRun caps excess tool calls within a single step', async () => {
  const events = [];
  let round = 0;

  await streamAgentRun(
    { task: 'Run too many tools at once.', maxSteps: 3 },
    {
      emit: (evt) => events.push(evt),
      createCompletion: async () => {
        round += 1;
        if (round === 1) {
          return {
            model: 'gpt-4o-mini',
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: Array.from({ length: AGENT_MAX_CALLS_PER_STEP + 2 }, (_, i) => ({
                  id: `c_${i}`,
                  type: 'function',
                  function: { name: 'calculate', arguments: JSON.stringify({ expression: `${i} + 1` }) },
                })),
              },
            }],
          };
        }
        return {
          model: 'gpt-4o-mini',
          choices: [{ message: { role: 'assistant', content: 'Done.' } }],
        };
      },
    }
  );

  const toolResults = events.filter((e) => e.type === 'tool_result');
  assert.equal(toolResults.length, AGENT_MAX_CALLS_PER_STEP + 2);
  assert.equal(toolResults[AGENT_MAX_CALLS_PER_STEP - 1].ok, true);
  assert.equal(toolResults[AGENT_MAX_CALLS_PER_STEP].ok, false);
  assert.match(toolResults[AGENT_MAX_CALLS_PER_STEP].result.error, /at most/);
});
