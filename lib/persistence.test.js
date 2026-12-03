import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pruneForStorage, restoreSavedMessages, toolRoundOf, KEEP_FULL_TURNS } from './persistence.js';
import { offeredTools } from './usage.js';
import { buildOutboundMessages, KEEP_ALL } from './contextWindow.js';
import { toApiMessages } from './chatTurn.js';
import { exampleForConversation, generateChangeChips } from './generateExamples.js';
import { mentionsWeather } from './cutoffRelevance.js';
import { sampledLogprob, confidenceBand, completionStats, findForkIndex } from './completionStats.js';

function makeCompletion(text, { withTopLogprobs = true } = {}) {
  return {
    text,
    tokenProbabilities: [
      {
        token: 'Hello',
        logprob: -0.1,
        ...(withTopLogprobs ? { top_logprobs: { Hello: -0.1, Hi: -1.2 } } : {}),
      },
      {
        token: ' world',
        logprob: -0.2,
        ...(withTopLogprobs ? { top_logprobs: { ' world': -0.2, ' there': -1.5 } } : {}),
      },
    ],
  };
}

function makeAssistantMessage(id, { withCompletions = true } = {}) {
  return {
    role: 'assistant',
    id,
    content: `reply ${id}`,
    completions: withCompletions ? [makeCompletion(`reply ${id}`)] : [],
    usage: { prompt_tokens: 10, completion_tokens: 2 },
    echoedMessages: [{ role: 'user', content: `prompt ${id}` }],
  };
}

function makeUserMessage(id) {
  return { role: 'user', id, content: `prompt ${id}` };
}

function buildConversation(assistantCount) {
  const messages = [];
  for (let i = 0; i < assistantCount; i++) {
    messages.push(makeUserMessage(i));
    messages.push(makeAssistantMessage(i));
  }
  return messages;
}

test('pruneForStorage returns the input unchanged below the threshold', () => {
  const messages = buildConversation(KEEP_FULL_TURNS);
  const result = pruneForStorage(messages);
  assert.equal(result, messages);
});

test('pruneForStorage never mutates its input', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const snapshot = JSON.parse(JSON.stringify(messages));
  pruneForStorage(messages);
  assert.deepEqual(messages, snapshot);
});

test('pruneForStorage keeps the most recent turns intact', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const result = pruneForStorage(messages);

  const assistantIndices = messages.reduce((indices, message, index) => {
    if (message.role === 'assistant' && message.completions.length > 0) indices.push(index);
    return indices;
  }, []);
  const recentIndices = assistantIndices.slice(-KEEP_FULL_TURNS);

  for (const index of recentIndices) {
    assert.equal(result[index], messages[index]);
    for (const completion of result[index].completions) {
      assert.equal(completion.alternativesPruned, undefined);
      for (const tokenData of completion.tokenProbabilities) {
        assert.ok('top_logprobs' in tokenData);
      }
    }
  }
});

test('pruneForStorage strips top_logprobs from older turns', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const result = pruneForStorage(messages);

  const oldestAssistant = result.find(
    (message) => message.role === 'assistant' && message.id === 0
  );
  for (const completion of oldestAssistant.completions) {
    for (const tokenData of completion.tokenProbabilities) {
      assert.equal('top_logprobs' in tokenData, false);
    }
  }
});

test('pruneForStorage keeps token and logprob on pruned turns', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const result = pruneForStorage(messages);

  const oldestAssistant = result.find(
    (message) => message.role === 'assistant' && message.id === 0
  );
  const original = messages.find((message) => message.role === 'assistant' && message.id === 0);

  oldestAssistant.completions[0].tokenProbabilities.forEach((tokenData, i) => {
    assert.equal(tokenData.token, original.completions[0].tokenProbabilities[i].token);
    assert.equal(tokenData.logprob, original.completions[0].tokenProbabilities[i].logprob);
  });
});

test('pruneForStorage marks pruned completions', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const result = pruneForStorage(messages);

  const oldestAssistant = result.find(
    (message) => message.role === 'assistant' && message.id === 0
  );
  for (const completion of oldestAssistant.completions) {
    assert.equal(completion.alternativesPruned, true);
  }

  const recentAssistant = result.find(
    (message) => message.role === 'assistant' && message.id === KEEP_FULL_TURNS + 4
  );
  for (const completion of recentAssistant.completions) {
    assert.equal(completion.alternativesPruned, undefined);
  }
});

test('pruneForStorage leaves user messages untouched', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const result = pruneForStorage(messages);

  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'user') {
      assert.equal(result[i], messages[i]);
    }
  }
});

test('pruneForStorage ignores assistant messages without completions', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const errorPlaceholder = { role: 'assistant', id: 'error', content: 'Something went wrong', completions: [] };
  messages.splice(1, 0, errorPlaceholder);

  const result = pruneForStorage(messages);
  const index = messages.indexOf(errorPlaceholder);
  assert.equal(result[index], errorPlaceholder);
});

test('pruneForStorage preserves message order', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const result = pruneForStorage(messages);

  assert.equal(result.length, messages.length);
  result.forEach((message, i) => {
    assert.equal(message.role, messages[i].role);
    assert.equal(message.id, messages[i].id);
  });
});

test('pruneForStorage preserves usage and echoedMessages on pruned turns', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 5);
  const result = pruneForStorage(messages);

  const oldestAssistant = result.find(
    (message) => message.role === 'assistant' && message.id === 0
  );
  const original = messages.find((message) => message.role === 'assistant' && message.id === 0);

  assert.deepEqual(oldestAssistant.usage, original.usage);
  assert.deepEqual(oldestAssistant.echoedMessages, original.echoedMessages);
});

test('pruneForStorage excludes errored turns from the keep budget but only prunes old ones', () => {
  // 21 successful turns (one over the 20-turn budget) with 2 errored turns
  // interleaved. The errored turns must not consume a keep slot, and only the
  // errored turn OLDER than the keep boundary is pruned — a recent aborted
  // partial must not reload wearing the "old enough" storage-limit copy.
  const messages = [];
  for (let i = 0; i < 21; i++) {
    messages.push(makeUserMessage(i));
    messages.push(makeAssistantMessage(i));
    if (i === 0 || i === 12) {
      messages.push({
        role: 'assistant',
        id: `error-${i}`,
        content: 'partial',
        completions: [makeCompletion('partial')],
        error: true,
        aborted: true,
      });
    }
  }

  const result = pruneForStorage(messages, 20);

  const successfulAssistants = result.filter(
    (message) => message.role === 'assistant' && !message.error
  );
  assert.equal(successfulAssistants.length, 21);

  const prunedSuccessful = successfulAssistants.filter(
    (message) => message.completions[0].alternativesPruned === true
  );
  const keptSuccessful = successfulAssistants.filter(
    (message) => message.completions[0].alternativesPruned === undefined
  );
  assert.equal(prunedSuccessful.length, 1);
  assert.equal(prunedSuccessful[0].id, 0);
  assert.equal(keptSuccessful.length, 20);

  // error-0 sits before the oldest kept successful turn → pruned;
  // error-12 sits inside the kept window → keeps its alternatives.
  const oldErrored = result.find((message) => message.id === 'error-0');
  const recentErrored = result.find((message) => message.id === 'error-12');
  assert.equal(oldErrored.completions[0].alternativesPruned, true);
  assert.equal(recentErrored.completions[0].alternativesPruned, undefined);
  assert.ok(recentErrored.completions[0].tokenProbabilities[0].top_logprobs);
});

test('pruned turns still satisfy the heatmap and fork inputs', () => {
  const messages = buildConversation(KEEP_FULL_TURNS + 1);
  // give the oldest turn two completions so fork detection has something to compare
  messages[1] = {
    ...messages[1],
    completions: [makeCompletion('reply A'), { ...makeCompletion('reply A'), text: 'reply B' }],
  };
  messages[1].completions[1].tokenProbabilities = [
    { token: 'Hello', logprob: -0.1, top_logprobs: { Hello: -0.1 } },
    { token: ' there', logprob: -0.3, top_logprobs: { ' there': -0.3 } },
  ];

  const result = pruneForStorage(messages);
  const prunedTurn = result[1];
  assert.equal(prunedTurn.completions[0].alternativesPruned, true);

  for (const completion of prunedTurn.completions) {
    for (const tokenData of completion.tokenProbabilities) {
      assert.notEqual(sampledLogprob(tokenData), null);
    }
  }

  const stats = completionStats(prunedTurn.completions[0]);
  assert.notEqual(stats, null);
  assert.notEqual(stats.confidence, null);

  const band = confidenceBand(stats.confidence);
  assert.notEqual(band, null);

  const forkIndex = findForkIndex(prunedTurn.completions);
  assert.equal(forkIndex, 1);
});

// --- A conversation saved before Tools was its own lab ----------------------
// The fixture is the exact string the app left in localStorage at 8daeca8,
// the commit before this change: "Ask about today", then the old "Now give
// it the tool" chip. Nothing in it was edited by hand.
const SAVED_WITH_TOOL_TURN = readFileSync(new URL('./fixtures/saved-chat-with-tool-turn.json', import.meta.url), 'utf8');

test('an old saved conversation with a tool turn comes back whole', () => {
  const restored = restoreSavedMessages(SAVED_WITH_TOOL_TURN);
  assert.deepEqual(restored, JSON.parse(SAVED_WITH_TOOL_TURN), 'nothing is dropped or rewritten on the way in');
  assert.deepEqual(restored.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(restored[2].source, 'chip-tool', 'the chip that no longer exists is how this turn was sent');
  assert.equal(restored.some((m) => m.error || m.aborted), false);
});

test('the tool turn in an old saved conversation still has both of its cards', () => {
  const [, declined, , answered] = restoreSavedMessages(SAVED_WITH_TOOL_TURN);

  // The reply before the tool was given has no round trip to show.
  assert.deepEqual(toolRoundOf(declined), { calls: [], results: [], used: false });

  const round = toolRoundOf(answered);
  assert.equal(round.used, true);
  assert.equal(round.calls.length, 1);
  assert.equal(round.results.length, 1);
  // Card 1: the request the model wrote.
  assert.equal(round.calls[0].name, 'get_weather');
  assert.deepEqual(JSON.parse(round.calls[0].arguments), { location: 'Denver' });
  assert.deepEqual(round.calls[0].samples, { total: 3, agreed: 3 });
  // Card 2: what our server got back, unedited.
  assert.equal(round.results[0].ok, true);
  assert.equal(round.results[0].status, 200);
  assert.ok(Number.isFinite(round.results[0].durationMs));
  const weather = JSON.parse(round.results[0].content);
  assert.equal(weather.location, 'Denver');
  assert.ok(Number.isFinite(weather.temp_f));
  // It predates the request line the Tools lab shows; the card must not need it.
  assert.equal('request' in round.results[0], false);
  // The reply under the cards quotes the looked-up number, with its odds.
  assert.equal(answered.completions.length, 3);
  assert.ok(answered.content.includes(String(weather.temp_f)));
  assert.ok(answered.completions.every((completion) => completion.tokenProbabilities.length > 0));
});

test('everything else that reads a saved tool turn still gets what it needs', () => {
  const restored = restoreSavedMessages(SAVED_WITH_TOOL_TURN);
  const [first, declined, asked, answered] = restored;
  // The token line and the cost card: two requests, the tool schema counted.
  assert.equal(offeredTools(answered), true);
  assert.equal(offeredTools(declined), false);
  assert.equal(answered.usage.rounds.length, 2);
  assert.equal(
    answered.usage.rounds[0].prompt_tokens + answered.usage.rounds[1].prompt_tokens,
    answered.usage.prompt_tokens,
  );
  // The exact request of that turn is still on file, tool messages and all.
  assert.deepEqual(answered.echoedMessages.map((m) => m.role), ['system', 'user', 'assistant', 'user', 'assistant', 'tool']);
  assert.equal(answered.echoedTools[0].function.name, 'get_weather');
  // The conversation is still the "Ask about today" example...
  const example = exampleForConversation(restored);
  assert.equal(example?.id, 'today');
  assert.equal(first.exampleId, 'today');
  // ...and its last reply already used a tool, so the chips do not send the
  // visitor off to get one.
  const chips = generateChangeChips({
    example,
    sampling: {},
    replyUsedTool: toolRoundOf(answered).used,
    lastUserContent: asked.content,
    lastMentionsWeather: mentionsWeather(asked.content),
  });
  assert.deepEqual(chips.map((chip) => chip.id), ['paris']);
  // Carrying the conversation on re-sends words only: the old tool exchange
  // is never replayed, and nothing asks for a tool again.
  const posted = buildOutboundMessages([...restored, { role: 'user', content: 'And tomorrow?' }], KEEP_ALL).messages;
  const next = toApiMessages(posted);
  assert.deepEqual(next.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  assert.ok(next.every((m) => Object.keys(m).join() === 'role,content'), 'only a role and the words reach the model');
  assert.equal(next[3].content, answered.content);
  assert.equal(next[4].content, 'And tomorrow?');
});

test('a saved tool turn survives being pruned for storage', () => {
  const restored = restoreSavedMessages(SAVED_WITH_TOOL_TURN);
  const later = [];
  for (let i = 0; i < KEEP_FULL_TURNS; i += 1) later.push(makeUserMessage(i), makeAssistantMessage(i));
  const pruned = pruneForStorage([...restored, ...later]);
  const answered = pruned[3];
  assert.equal(answered.completions[0].alternativesPruned, true, 'old enough to lose its alternatives');
  assert.deepEqual(toolRoundOf(answered), toolRoundOf(restored[3]), 'but not its tool cards');
  // And it reads back the same after another save and reload.
  assert.deepEqual(toolRoundOf(restoreSavedMessages(JSON.stringify(pruned))[3]), toolRoundOf(restored[3]));
});

test('toolRoundOf reads the list form, the older single-call form, and nothing', () => {
  const call = { id: 'call_1', name: 'get_weather', arguments: '{"location":"Paris"}' };
  const result = { ok: false, content: '{"error":"weather lookup failed"}', durationMs: 12 };
  assert.deepEqual(toolRoundOf({ toolCalls: [call], toolResults: [result] }), { calls: [call], results: [result], used: true });
  assert.deepEqual(toolRoundOf({ toolCall: call, toolResult: result }), { calls: [call], results: [result], used: true });
  // Both present (how the route sent them): the list wins, nothing doubles.
  assert.deepEqual(
    toolRoundOf({ toolCall: call, toolResult: result, toolCalls: [call], toolResults: [result] }),
    { calls: [call], results: [result], used: true },
  );
  // A call saved without its result still shows the call.
  assert.deepEqual(toolRoundOf({ toolCalls: [call], toolResults: null }), { calls: [call], results: [], used: true });
  for (const none of [null, undefined, {}, { toolCalls: [] }, { toolCalls: null, toolCall: null }, { toolResults: [result] }]) {
    assert.deepEqual(toolRoundOf(none), { calls: [], results: [], used: false });
  }
});

test('a damaged save never reaches a card: non-objects are dropped, pairs stay paired', () => {
  const call = { id: 'call_1', name: 'get_weather', arguments: '{"location":"Paris"}' };
  const second = { id: 'call_2', name: 'get_weather', arguments: '{"location":"Denver"}' };
  const result = { ok: true, content: '{}', durationMs: 12, status: 200 };
  // A null call takes its result with it; the next pair does not shift.
  assert.deepEqual(
    toolRoundOf({ toolCalls: [null, second], toolResults: [result, result] }),
    { calls: [second], results: [result], used: true },
  );
  // A null result is a missing result, not a crash.
  assert.deepEqual(toolRoundOf({ toolCalls: [call], toolResults: [null] }), { calls: [call], results: [], used: true });
  assert.deepEqual(
    toolRoundOf({ toolCalls: [call, second], toolResults: [null, result] }),
    { calls: [call, second], results: [null, result], used: true },
  );
  assert.deepEqual(toolRoundOf({ toolCalls: [null, 7, 'x'] }), { calls: [], results: [], used: false });

  assert.deepEqual(restoreSavedMessages('[null]'), []);
  assert.deepEqual(
    restoreSavedMessages(JSON.stringify([null, 7, 'x', [1], { role: 'user', content: 'Hello' }])),
    [{ role: 'user', content: 'Hello' }],
  );
});

test('restoreSavedMessages heals a turn that was still arriving and leaves the rest alone', () => {
  assert.equal(restoreSavedMessages(null), null);
  assert.equal(restoreSavedMessages(''), null);
  assert.equal(restoreSavedMessages('{"not":"a list"}'), null);
  assert.throws(() => restoreSavedMessages('not json'));
  assert.deepEqual(restoreSavedMessages('[]'), []);
  const saved = [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'par', isStreaming: true, usage: { prompt_tokens: 3 }, timing: { totalMs: 5 }, completions: [{ text: 'par', tokenProbabilities: [] }] },
  ];
  const [user, partial] = restoreSavedMessages(JSON.stringify(saved));
  assert.deepEqual(user, saved[0]);
  assert.equal('isStreaming' in partial, false);
  assert.deepEqual(
    { error: partial.error, aborted: partial.aborted, usage: partial.usage, timing: partial.timing, content: partial.content },
    { error: true, aborted: true, usage: null, timing: null, content: 'par' },
  );
});

test('the transcript draws saved tool turns through the same reader', () => {
  const message = readFileSync(new URL('../components/Message.js', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../components/ChatInterface.js', import.meta.url), 'utf8');
  assert.match(message, /const toolRound = toolRoundOf\(message\);/);
  assert.match(message, /const \{ calls, results \} = toolRound;/);
  assert.match(message, /\{!bare && <ToolRound calls=\{calls\} results=\{results\} \/>\}/);
  assert.match(shell, /restoreSavedMessages\(localStorage\.getItem\('chatMessages'\)\)/);
  assert.match(shell, /const replyUsedTool = toolRoundOf\(replyAfterLastUser\)\.used;/);
});
