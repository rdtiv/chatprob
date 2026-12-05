import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NO_TOOL_LINE,
  SKIPPED_LINE,
  TOOLS_EXAMPLES,
  TOOL_FACTS,
  applyToolsEvent,
  closeRun,
  failRun,
  getToolsExample,
  STANDING_INSTRUCTION_LINE,
  toldCaption,
  lookupBadge,
  lookupCaption,
  lookupDurationMs,
  lookupKind,
  lookupNote,
  lookupStatus,
  modelAsked,
  replyMessage,
  requestLineParts,
  runReceipt,
  runVerdict,
  sameRequestLine,
  firstRequestIndex,
  samplesLine,
  stageStates,
  startRun,
  statedReading,
  saysItCannot,
  lookupNotes,
  answeringCaption,
  savedCallNote,
  shownExample,
  plainRunError,
  REQUEST_2_LABEL,
  stopRun,
  swapCity,
  tokensLine,
  toolsChanges,
} from './toolsLab.js';
import { WEATHER_TOOL } from './weatherTool.js';
import { weatherRequestLine } from './weather.js';
import { labRef } from './coachCopy.js';

const CHANCE_GAME_WORDS = /\b(dice|die|coin|coin-flips?|toss(-| )?ups?|long(-| )shots?|roll(ed|s|ing)?|gambl\w*|bet(s|ting)?|lotter\w*)\b/i;
const read = (path) => readFileSync(path, 'utf8');

const DENVER = 'What’s the weather in Denver right now?';
const CALL = { id: 'call_1', name: 'get_weather', arguments: '{"location":"Denver"}', samples: { total: 3, agreed: 3 } };
const OK_RESULT = {
  ok: true,
  status: 200,
  durationMs: 240,
  request: 'GET https://api.weatherapi.com/v1/current.json?q=Denver',
  content: '{"location":"Denver","region":"Colorado","temp_f":40.6,"temp_c":4.8,"condition":"Light rain","wind_mph":9.6,"humidity":80,"feels_like_f":34.5}',
};
const FAILED_RESULT = {
  ok: false,
  durationMs: 120,
  request: 'GET https://api.weatherapi.com/v1/current.json?q=Denver',
  content: '{"error":"Weather API returned 401 for \\"Denver\\": API key is invalid."}',
};
const NO_KEY_RESULT = { ok: false, durationMs: 0, content: '{"error":"WEATHER_API_KEY is not set"}' };
const REFUSED_RESULT = { ok: false, durationMs: 0, content: '{"error":"The model sent an empty location"}' };

const reply = (text) => ({ text, tokenProbabilities: [{ token: text, logprob: -0.1, top_logprobs: {} }] });
const usage1 = { prompt_tokens: 150, completion_tokens: 24, cached_tokens: 0, model: 'gpt-4o-mini-2024-07-18', sampling: { temperature: 1 }, tools: true };
const usage2 = {
  ...usage1,
  prompt_tokens: 376,
  completion_tokens: 185,
  rounds: [
    { prompt_tokens: 152, completion_tokens: 45, cached_tokens: 0 },
    { prompt_tokens: 224, completion_tokens: 140, cached_tokens: 0 },
  ],
};

const run = (events, start = { question: DENVER, tool: true, exampleId: 'with' }) => (
  events.reduce((value, event) => applyToolsEvent(value, event), startRun(start))
);
const directDone = (texts, extra = {}) => ({
  type: 'done',
  model: 'gpt-4o-mini-2024-07-18',
  completions: texts.map(reply),
  usage: usage1,
  requests: [{ model: 'gpt-4o-mini', messages: [] }],
  stageTiming: { firstMs: 596 },
  ...extra,
});
const roundTripDone = (results, texts = ['It is 40.6°F in Denver with light rain.']) => ({
  type: 'done',
  model: 'gpt-4o-mini-2024-07-18',
  completions: texts.map(reply),
  usage: usage2,
  toolCalls: [CALL],
  toolResults: results,
  requests: [{ n: 1 }, { n: 2 }],
  stageTiming: { firstMs: 900, toolMs: 271, secondMs: 1900 },
});

test('the four examples are the approved ones, in order', () => {
  assert.deepEqual(TOOLS_EXAMPLES.map(({ id, title, blurb, question, tool }) => [id, title, blurb, question, tool]), [
    ['without', 'Ask without the tool', 'The model says it cannot know.', DENVER, false],
    ['with', 'Ask with the tool', `It writes the ${labRef('call')} request. Our server runs it. The model reads the data and answers.`, DENVER, true],
    ['no-need', 'Ask something that needs no tool', 'It answers directly. Having a tool is not the same as using it.', 'What is the capital of Colorado?', true],
    ['missing', 'Ask for a tool it doesn’t have', 'It cannot invent one. It says so, or guesses, and you can see which.', 'What is Denver’s air quality index right now?', true],
  ]);
  assert.equal(getToolsExample('with').tool, true);
  assert.equal(getToolsExample('nope'), null);
});

test('stage 3 marks the blank in the request our server made, without rewriting it', () => {
  // The same shape the learner filled in by hand in the Call lab: a method,
  // an address, one blank.
  assert.deepEqual(requestLineParts(OK_RESULT.request), {
    before: 'GET https://api.weatherapi.com/v1/current.json?q=',
    blank: 'Denver',
    after: '',
  });
  // The pieces are the line, character for character: encoded text stays
  // encoded, and nothing is added.
  for (const location of ['Denver', 'New York', 'São Paulo', 'Paris, France', 'a&b=c', '  Reno  ']) {
    const line = weatherRequestLine(location, { apiKey: 'test-key' });
    assert.doesNotMatch(line, /test-key/);
    const parts = requestLineParts(line);
    assert.equal(`${parts.before}${parts.blank}${parts.after}`, line, location);
    assert.equal(parts.before, 'GET https://api.weatherapi.com/v1/current.json?q=');
    assert.equal(parts.after, '');
  }
  assert.equal(requestLineParts('GET https://example.test/v1?q=Denver&days=2').after, '&days=2');
  for (const bad of [null, undefined, '', 'GET https://example.test/v1', 'POST https://example.test/v1?q=Denver', 'GET https://example.test/v1?q=', 7]) {
    assert.equal(requestLineParts(bad), null, String(bad));
  }
  // The card draws the three pieces and nothing else inside the request line.
  const card = read('components/ToolCards.js');
  assert.match(card, /\{requestParts\.before\}<mark className="request-blank">\{requestParts\.blank\}<\/mark>\{requestParts\.after\}/);
  const lab = read('components/ToolsWorkbench.js');
  assert.match(lab, /requestParts=\{requestLineParts\(result\.request\)\}/);
  // The line relating it to lab 1 goes under the first request that was
  // really sent, which is not always the first tool call.
  assert.match(lab, /requestNote=\{index === firstRequestIndex\(run\.toolResults\) \? sameRequestLine\(result\) : null\}/);
  assert.equal(firstRequestIndex([OK_RESULT, OK_RESULT]), 0);
  assert.equal(firstRequestIndex([REFUSED_RESULT, OK_RESULT]), 1);
  assert.equal(firstRequestIndex([NO_KEY_RESULT, REFUSED_RESULT]), -1);
  assert.equal(firstRequestIndex(null), -1);
  // One style for a blank, in both labs.
  assert.match(read('styles/call.css'), /\.request-blank \{[^}]*background: var\(--accent-soft\);[^}]*color: var\(--accent-text\);/);
  assert.match(read('components/CallWorkbench.js'), /className="call-blank request-blank"/);
});

test('stage 3 says in one line how its request relates to the one sent by hand, only when a call was made', () => {
  const line = sameRequestLine(OK_RESULT);
  const call = labRef('call');
  assert.equal(
    line,
    `The same kind of request you sent by hand in ${call}: an address with one blank. This time the model filled in the blank. In ${call} you sent it to our server, which passed it on to this same weather API.`,
  );
  // It does not claim the two addresses are the same address.
  assert.doesNotMatch(line, /same address|identical|exact same/i);
  assert.equal(sameRequestLine(FAILED_RESULT), line);
  // No call left our server: there is no request to compare.
  assert.equal(sameRequestLine(NO_KEY_RESULT), null);
  assert.equal(sameRequestLine(REFUSED_RESULT), null);
  assert.equal(sameRequestLine(null), null);
  assert.equal(sameRequestLine({ ...OK_RESULT, request: undefined }), null);
});

test('the tool is described from the schema the model is sent, not from a copy', () => {
  assert.equal(TOOL_FACTS.name, WEATHER_TOOL.function.name);
  assert.equal(TOOL_FACTS.description, WEATHER_TOOL.function.description);
  assert.deepEqual(TOOL_FACTS.needs, ['location']);
});

test('the chips toggle the tool and swap the city, and only offer what applies', () => {
  assert.deepEqual(toolsChanges({ question: DENVER, tool: true }), [
    { id: 'tool-off', label: 'Take the tool away', tool: false, question: DENVER },
    { id: 'city', label: 'Ask about Paris instead', tool: true, question: 'What’s the weather in Paris right now?' },
  ]);
  assert.deepEqual(toolsChanges({ question: 'What’s the weather in Paris right now?', tool: false }), [
    { id: 'tool-on', label: 'Give it the tool', tool: true, question: 'What’s the weather in Paris right now?' },
    { id: 'city', label: 'Ask about Denver instead', tool: false, question: DENVER },
  ]);
  // No city in the question: only the tool chip.
  assert.deepEqual(toolsChanges({ question: 'What is the capital of Colorado?', tool: true }).map((c) => c.id), ['tool-off']);
  assert.equal(swapCity('Is it raining?'), null);
  assert.equal(swapCity('Denver’s air, Denver’s sky').question, 'Paris’s air, Paris’s sky');
});

test('stages appear in order as the events arrive', () => {
  let value = startRun({ question: DENVER, tool: true });
  assert.deepEqual(stageStates(value), { told: 'active', asks: 'waiting', runs: 'waiting', answers: 'waiting' });
  value = applyToolsEvent(value, { type: 'told', request: { model: 'm' }, tools: [WEATHER_TOOL] });
  assert.deepEqual(stageStates(value), { told: 'done', asks: 'active', runs: 'waiting', answers: 'waiting' });
  value = applyToolsEvent(value, { type: 'asked', toolCalls: [CALL] });
  assert.equal(modelAsked(value), true);
  assert.deepEqual(value.samples, { total: 3, agreed: 3 });
  assert.deepEqual(stageStates(value), { told: 'done', asks: 'done', runs: 'active', answers: 'waiting' });
  value = applyToolsEvent(value, { type: 'ran', toolResults: [OK_RESULT] });
  assert.deepEqual(stageStates(value), { told: 'done', asks: 'done', runs: 'done', answers: 'active' });
  value = applyToolsEvent(value, roundTripDone([OK_RESULT]));
  assert.equal(value.status, 'done');
  assert.deepEqual(stageStates(value), { told: 'done', asks: 'done', runs: 'done', answers: 'done' });
  assert.deepEqual(stageStates(null), { told: 'waiting', asks: 'waiting', runs: 'waiting', answers: 'waiting' });
});

test('a reply written without asking skips stages 2 and 3', () => {
  const value = run([
    { type: 'told', request: {} },
    { type: 'direct', samples: { total: 3 } },
  ]);
  assert.equal(modelAsked(value), false);
  assert.deepEqual(stageStates(value), { told: 'done', asks: 'skipped', runs: 'skipped', answers: 'active' });
  const done = applyToolsEvent(value, directDone(['The capital of Colorado is Denver.']));
  assert.deepEqual(stageStates(done), { told: 'done', asks: 'skipped', runs: 'skipped', answers: 'done' });
});

test('a stopped or failed run halts where it was and takes nothing more', () => {
  const midway = run([{ type: 'told', request: {} }, { type: 'asked', toolCalls: [CALL] }]);
  const stopped = stopRun(midway);
  assert.equal(stopped.status, 'stopped');
  assert.deepEqual(stageStates(stopped), { told: 'done', asks: 'done', runs: 'halted', answers: 'waiting' });
  // Late events from the request that was stopped change nothing.
  assert.equal(applyToolsEvent(stopped, { type: 'ran', toolResults: [OK_RESULT] }), stopped);
  assert.equal(applyToolsEvent(stopped, roundTripDone([OK_RESULT])), stopped);
  assert.equal(runReceipt(stopped), null);
  assert.equal(runVerdict(stopped, 'anything'), null);
  assert.equal(replyMessage(stopped), null);

  const failed = applyToolsEvent(midway, { type: 'error', message: 'The model call failed.' });
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'The model call failed.');
  assert.equal(runReceipt(failed), null);
  assert.equal(runVerdict(failed, ''), null);
  assert.equal(failRun(failed, 'again'), failed);

  // A stream that ends without `done` did not finish; one that did is left alone.
  assert.equal(closeRun(midway).status, 'error');
  const done = applyToolsEvent(applyToolsEvent(midway, { type: 'ran', toolResults: [OK_RESULT] }), roundTripDone([OK_RESULT]));
  assert.equal(closeRun(done), done);
  // A finished turn with no replies is a failure, not an empty answer.
  assert.equal(applyToolsEvent(midway, { type: 'done', completions: [] }).status, 'error');
});

test('each kind of lookup is named for what really happened', () => {
  assert.equal(lookupKind(OK_RESULT), 'ok');
  assert.equal(lookupKind(FAILED_RESULT), 'failed');
  assert.equal(lookupKind(NO_KEY_RESULT), 'no-key');
  assert.equal(lookupKind(REFUSED_RESULT), 'refused');
  assert.equal(lookupKind(null), null);

  assert.equal(lookupBadge(OK_RESULT), 'our server called the weather API');
  assert.equal(lookupBadge(FAILED_RESULT), 'our server called the weather API');
  // No key, or a request our server would not run: no call was made, so the
  // card must not say one was.
  assert.equal(lookupBadge(NO_KEY_RESULT), 'our server made no API call');
  assert.equal(lookupBadge(REFUSED_RESULT), 'our server made no API call');
  assert.equal(lookupStatus(OK_RESULT), '200');
  assert.equal(lookupStatus(FAILED_RESULT), 'failed');
  assert.equal(lookupStatus(NO_KEY_RESULT), 'not run');
  // Stage 3 never says a call was made when none was.
  assert.match(lookupCaption([OK_RESULT]), /made the API call itself/);
  assert.match(lookupCaption([FAILED_RESULT]), /made the API call itself/);
  assert.match(lookupCaption([NO_KEY_RESULT]), /no key for the weather API\. Nothing was called\./);
  assert.match(lookupCaption([REFUSED_RESULT]), /decided not to run it\. Nothing was called\./);
  assert.doesNotMatch(lookupCaption([NO_KEY_RESULT]), /made the API call/);
  // A time is shown only for a call that was made.
  assert.equal(lookupDurationMs({ ...OK_RESULT, durationMs: 271 }), 271);
  assert.equal(lookupDurationMs({ ...FAILED_RESULT, durationMs: 281 }), 281);
  assert.equal(lookupDurationMs({ ...NO_KEY_RESULT, durationMs: 0 }), null);
  assert.equal(lookupDurationMs({ ...REFUSED_RESULT, durationMs: 0 }), null);

  assert.match(lookupNote(OK_RESULT), /^Unedited, exactly as it came back\./);
  assert.match(lookupNote(FAILED_RESULT), /^The API call failed\./);
  assert.match(lookupNote(NO_KEY_RESULT), /no key for the weather API, so it made no API call/);
  assert.match(lookupNote(REFUSED_RESULT), /did not run this request, so no API call was made/);
});

test('the samples line counts replies, and says the call ran once', () => {
  assert.equal(samplesLine({ total: 3, agreed: 3 }), 'All 3 replies asked for this same call.');
  assert.equal(samplesLine({ total: 3, agreed: 2 }), '2 of 3 replies asked for this call. Our server ran it once.');
  assert.equal(samplesLine({ total: 3, agreed: 3 }, 2), 'All 3 replies asked for these same calls.');
  assert.equal(samplesLine({ total: 1, agreed: 1 }), null);
  assert.equal(samplesLine({ total: 3 }), null);
  assert.equal(samplesLine(null), null);
});

test('the verdict says what happened: no tool, answered directly, the round trip', () => {
  const noTool = applyToolsEvent(
    run([{ type: 'told', request: {} }, { type: 'direct', samples: { total: 3 } }], { question: DENVER, tool: false, exampleId: 'without' }),
    directDone(['I cannot know.']),
  );
  assert.deepEqual(runVerdict(noTool, 'I cannot know.', getToolsExample('without')), { kind: 'no-tool', title: 'No tool', text: NO_TOOL_LINE });
  assert.equal(NO_TOOL_LINE, 'No tool was described, so the model could only write words. Nothing was looked up.');

  const direct = applyToolsEvent(run([{ type: 'told', request: {} }, { type: 'direct', samples: { total: 3 } }]), directDone(['Denver.']));
  assert.deepEqual(runVerdict(direct, 'Denver.', getToolsExample('no-need')), { kind: 'direct', title: 'Answered directly', text: SKIPPED_LINE });
  assert.equal(SKIPPED_LINE, 'The model answered without asking. Nothing was looked up.');

  const trip = run([{ type: 'told', request: {} }, { type: 'asked', toolCalls: [CALL] }, { type: 'ran', toolResults: [OK_RESULT] }, roundTripDone([OK_RESULT])]);
  const verdict = runVerdict(trip, 'It is 40.6°F.', getToolsExample('with'));
  assert.equal(verdict.kind, 'round-trip');
  assert.equal(verdict.text, 'The model asked for get_weather. Our server ran the API call and handed back the data. The model read that data and wrote this reply.');
});

test('a failed lookup is called a failed lookup, never today’s weather', () => {
  const finish = (result) => run([
    { type: 'told', request: {} },
    { type: 'asked', toolCalls: [CALL] },
    { type: 'ran', toolResults: [result] },
    roundTripDone([result], ['I could not get the weather for Denver.']),
  ]);
  const failed = runVerdict(finish(FAILED_RESULT), 'I could not get the weather.', getToolsExample('with'));
  assert.equal(failed.kind, 'failed');
  assert.equal(failed.title, 'The lookup failed');
  assert.match(failed.text, /our server made the API call, but the lookup failed/);
  assert.match(failed.text, /This reply is not today’s weather\.$/);

  const noKey = runVerdict(finish(NO_KEY_RESULT), 'It is 72°F and sunny.', getToolsExample('with'));
  assert.equal(noKey.kind, 'no-key');
  assert.match(noKey.text, /no key for the weather API, so no API call was made/);
  assert.match(noKey.text, /This reply is not today’s weather\.$/);

  const refused = runVerdict(finish(REFUSED_RESULT), '', null);
  assert.equal(refused.kind, 'refused');
  assert.match(refused.text, /did not run the request it wrote, so no API call was made/);

  const two = run([
    { type: 'told', request: {} },
    { type: 'asked', toolCalls: [CALL, { ...CALL, id: 'call_2', samples: undefined }] },
    { type: 'ran', toolResults: [OK_RESULT, FAILED_RESULT] },
    { ...roundTripDone([OK_RESULT, FAILED_RESULT]), toolCalls: [CALL, { ...CALL, id: 'call_2' }] },
  ]);
  const partial = runVerdict(two, '', null);
  assert.equal(partial.kind, 'partial');
  assert.match(partial.text, /asked for 2 lookups and 1 returned data/);
});

test('the fourth example names what happened, per reply, and claims no more than it can see', () => {
  const example = getToolsExample('missing');
  const start = { question: example.question, tool: true, exampleId: 'missing' };
  const direct = applyToolsEvent(
    run([{ type: 'told', request: {} }, { type: 'direct', samples: { total: 3 } }], start),
    directDone(['I don’t have access to live air quality data.', 'The AQI in Denver is around 42, which is good.']),
  );
  const declined = runVerdict(direct, 'I don’t have access to live air quality data.', example);
  assert.equal(declined.kind, 'declined');
  assert.equal(declined.title, 'Declined');
  assert.match(declined.text, /nothing was looked up/);
  assert.match(declined.text, /says it cannot give a live reading/);
  // It no longer vouches for the whole reply ("it did not make one up").
  assert.doesNotMatch(declined.text, /did not make one up/);

  const memory = runVerdict(direct, 'The AQI in Denver is around 42, which is good.', example);
  assert.equal(memory.kind, 'memory');
  assert.equal(memory.title, 'Answered from memory');
  assert.match(memory.text, /nothing was looked up/);
  assert.match(memory.text, /gives a figure \(“42”\)/);

  // A refusal that explains the scale is a refusal, not a figure.
  for (const text of [
    'I don’t have live air quality data. The EPA AQI scale goes up to 500.',
    'A reading under 50 is considered Good, though I can’t check Denver right now.',
  ]) {
    assert.equal(runVerdict(direct, text, example).kind, 'declined', text);
  }
  // A guessed range or a rating word is an answer from memory, not a refusal.
  const range = runVerdict(direct, 'Denver’s AQI is typically around 40-60 today.', example);
  assert.equal(range.kind, 'memory');
  assert.match(range.text, /gives a figure \(“40–60”\)/);
  const rating = runVerdict(direct, 'Denver’s air quality is currently Good.', example);
  assert.equal(rating.kind, 'memory');
  assert.match(rating.text, /gives a rating \(“Good”\)/);
  // When neither pattern matches, the verdict says only what is certain.
  for (const text of ['Here are 2 sites you can check: AirNow or IQAir.', 'I only have 1 tool (weather), not air quality.', '']) {
    const plain = runVerdict(direct, text, example);
    assert.equal(plain.kind, 'no-lookup', text);
    assert.equal(plain.title, 'Nothing was looked up');
    assert.doesNotMatch(plain.text, /figure|rating|Declined/);
  }

  const used = run([
    { type: 'told', request: {} },
    { type: 'asked', toolCalls: [CALL] },
    { type: 'ran', toolResults: [OK_RESULT] },
    roundTripDone([OK_RESULT]),
  ], start);
  const wrong = runVerdict(used, 'I can only see the weather: 40.6°F with light rain. No air quality data.', example);
  assert.equal(wrong.kind, 'wrong-tool');
  assert.equal(wrong.title, 'Used the weather tool anyway');
  assert.match(wrong.text, /the data that came back has no air quality reading/);
  assert.match(wrong.text, /Nothing this reply says about air quality comes from that data\.$/);
  // A temperature quoted from the data is in the data: never "not in the data".
  const quoted = runVerdict(used, 'It’s currently 68 F and sunny in Denver, but I cannot check air quality.', example);
  assert.doesNotMatch(quoted.text, /not in the data/);
  const invented = runVerdict(used, 'The air quality index in Denver is 57.', example);
  assert.match(invented.text, /gives a figure \(“57”\) all the same\. It is not in the data\.$/);

  // The lookup failed: nothing came back, so nothing is "in the data".
  const failedRun = run([
    { type: 'told', request: {} },
    { type: 'asked', toolCalls: [CALL] },
    { type: 'ran', toolResults: [FAILED_RESULT] },
    roundTripDone([FAILED_RESULT]),
  ], start);
  const failed = runVerdict(failedRun, 'The air quality index in Denver is 57.', example);
  assert.equal(failed.title, 'Used the weather tool anyway');
  assert.match(failed.text, /but the lookup did not return data/);
  assert.match(failed.text, /It did not come from a lookup\.$/);
  assert.doesNotMatch(failed.text, /in the data/);

  // The model can write the name of a tool it was never given. That is not
  // the weather tool, and our server ran nothing.
  const made = { id: 'call_x', name: 'get_air_quality', arguments: '{"location":"Denver"}', samples: { total: 3, agreed: 3 } };
  const unknown = { ok: false, durationMs: 0, content: '{"error":"Unknown tool \\"get_air_quality\\""}' };
  const madeUp = run([
    { type: 'told', request: {} },
    { type: 'asked', toolCalls: [made] },
    { type: 'ran', toolResults: [unknown] },
    roundTripDone([unknown]),
  ], start);
  madeUp.toolCalls = [made];
  const verdict = runVerdict(madeUp, 'I cannot check.', example);
  assert.equal(verdict.kind, 'invented-tool');
  assert.equal(verdict.title, 'Asked for a tool it was never given');
  assert.match(verdict.text, /asked for get_air_quality, a tool that was never described to it/);
  assert.match(verdict.text, /no API call was made/);
  assert.doesNotMatch(verdict.text, /weather tool|only tool it has/);

  // An edited question is not the example any more: only the plain facts.
  assert.equal(runVerdict(direct, 'The AQI is 42.', null).kind, 'direct');
  assert.equal(runVerdict(used, 'The AQI is 42.', null).kind, 'round-trip');
});

test('a reading is a number or a rating the sentence ties to air quality', () => {
  for (const text of [
    'I don’t have access to real-time air quality data.',
    'The AQI runs from 0 to 500; check AirNow for Denver.',
    'An AQI between 0 and 50 is good, 51-100 is moderate.',
    'An AQI of 51 to 100 is moderate.',
    'An AQI of 50 or below is good.',
    'The AQI is measured on a scale of 0 to 500.',
    'The EPA AQI scale goes up to 500.',
    'Fine particles (PM2.5 and PM10) drive the index.',
    'My information stops in October 2023.',
    'Try again in 24 hours.',
    '1. Open AirNow.\n2. Search for Denver.',
    'It is 40.6°F with 80% humidity and wind at 9.6 mph.',
    'It’s currently 68 F and sunny in Denver.',
    'Here are 2 sites you can check.',
    'Call 311 for city services.',
    'I can’t tell you if the air quality is good today.',
    'It is usually about 35 on a clear day.',
    'In 2023 the yearly mean was 1200.',
    '',
    null,
  ]) {
    assert.equal(statedReading(text), null, String(text));
  }
  assert.deepEqual(statedReading('The AQI in Denver is around 42, which is good.'), { kind: 'figure', text: '42' });
  assert.deepEqual(statedReading('Denver’s air quality index is 57.'), { kind: 'figure', text: '57' });
  assert.deepEqual(statedReading('AQI: 101 (unhealthy for sensitive groups)'), { kind: 'figure', text: '101' });
  assert.deepEqual(statedReading('Denver has an AQI of 42 right now.'), { kind: 'figure', text: '42' });
  assert.deepEqual(statedReading('Denver’s AQI is typically around 40-60 today.'), { kind: 'figure', text: '40–60' });
  assert.deepEqual(statedReading('Air quality in Denver is generally moderate.'), { kind: 'rating', text: 'moderate' });

  assert.equal(saysItCannot('I can’t access live data.'), true);
  assert.equal(saysItCannot("I don't have real-time information."), true);
  assert.equal(saysItCannot('I am unable to check that.'), true);
  assert.equal(saysItCannot('The AQI is 42.'), false);
  assert.equal(saysItCannot(null), false);
});

test('every stage says only what the lookup did', () => {
  // Stage 2: two calls are "them".
  assert.equal(samplesLine({ total: 3, agreed: 2 }, 2), '2 of 3 replies asked for these calls. Our server ran them once.');

  // Stage 3: a second card that failed differently still gets its reason.
  assert.deepEqual(lookupNotes([OK_RESULT, REFUSED_RESULT]).map((note) => note?.slice(0, 24)), [
    'Unedited, exactly as it ',
    'Our server did not run t',
  ]);
  // The same explanation is not repeated card after card.
  const twice = lookupNotes([OK_RESULT, OK_RESULT]);
  assert.match(twice[0], /^Unedited/);
  assert.equal(twice[1], null);
  assert.deepEqual(lookupNotes(null), []);

  // Stage 4 while the reply is being written: "the data" only after data.
  const at = (toolResults) => ({ status: 'running', tool: true, toolCalls: [CALL], toolResults });
  assert.equal(answeringCaption(at([OK_RESULT])), 'The model is reading the data and writing its reply…');
  for (const result of [FAILED_RESULT, NO_KEY_RESULT, REFUSED_RESULT]) {
    assert.equal(answeringCaption(at([result])), 'The model is reading the error it was handed and writing its reply…');
  }
  assert.equal(answeringCaption(at([OK_RESULT, FAILED_RESULT])), 'The model is reading what came back and writing its reply…');
  assert.equal(answeringCaption({ status: 'running', tool: true, toolCalls: [], toolResults: null }), 'The model is writing its reply…');

  // The label on the second request holds after a failed lookup too.
  assert.doesNotMatch(REQUEST_2_LABEL, /the data/);
  assert.match(REQUEST_2_LABEL, /what came back/);

  const workbench = read('components/ToolsWorkbench.js');
  assert.match(workbench, /\{answeringCaption\(run\)\}/);
  assert.match(workbench, /note=\{lookupNotes\(run\.toolResults\)\[index\]\}/);
  assert.match(workbench, /index === 0 \? REQUEST_1_LABEL : REQUEST_2_LABEL/);
  assert.doesNotMatch(workbench, /reading the data|and the data'/);
});

test('a turn saved before the request line existed is still read truthfully', () => {
  const oldFailed = { ok: false, durationMs: 310, content: '{"error":"Weather API returned 401 for \\"Denver\\": API key is invalid."}' };
  const oldTimeout = { ok: false, durationMs: 10000, content: '{"error":"Weather lookup for \\"Denver\\" timed out or could not connect"}' };
  assert.equal(lookupKind(oldFailed), 'failed');
  assert.equal(lookupKind(oldTimeout), 'failed');
  assert.equal(lookupKind(NO_KEY_RESULT), 'no-key');
  assert.equal(lookupKind(REFUSED_RESULT), 'refused');

  assert.match(savedCallNote([OK_RESULT]), /Our server read it and made the API call\./);
  assert.match(savedCallNote([oldFailed]), /Our server read it and made the API call\./);
  for (const results of [[NO_KEY_RESULT], [REFUSED_RESULT], [], null]) {
    assert.match(savedCallNote(results), /Our server read it, and made no API call\./);
    assert.doesNotMatch(savedCallNote(results), /and made the API call/);
  }

  // The saved cards draw their words from these same rules.
  const cards = read('components/ToolCards.js');
  assert.match(cards, /badge=\{lookupBadge\(result\)\}/);
  assert.match(cards, /status=\{lookupStatus\(result\)\}/);
  assert.match(cards, /durationMs: lookupDurationMs\(result\)/);
  assert.match(cards, /note=\{i === 0 \? savedCallNote\(results\) : null\}/);
});

test('the heading follows the tool setting on the two paired examples', () => {
  const without = getToolsExample('without');
  const withTool = getToolsExample('with');
  assert.equal(shownExample(without, false), without);
  assert.equal(shownExample(without, true), withTool);
  assert.equal(shownExample(withTool, false), without);
  // The other two keep their own heading: it stays true with the tool off.
  const noNeed = getToolsExample('no-need');
  assert.equal(shownExample(noNeed, false), noNeed);
  assert.equal(shownExample(getToolsExample('missing'), false), getToolsExample('missing'));
  assert.equal(shownExample(null, true), null);

  const workbench = read('components/ToolsWorkbench.js');
  assert.match(workbench, /<ExampleHead title=\{shown\.title\} blurb=\{shown\.blurb\} \/>/);
});

test('a missing server key is said in plain words, and a failed run offers no chips', () => {
  const plain = plainRunError('OPENAI_API_KEY is not set');
  assert.doesNotMatch(plain, /OPENAI|API_KEY/);
  assert.match(plain, /missing the key it needs to reach the model/);
  assert.doesNotMatch(plainRunError('AI_GATEWAY_API_KEY missing in environment'), /API_KEY/);
  assert.match(plainRunError('WEATHER_API_KEY is not set'), /weather service/);
  assert.equal(plainRunError('Error communicating with OpenAI'), 'Error communicating with OpenAI');
  assert.equal(plainRunError(undefined), undefined);

  const failed = applyToolsEvent(startRun({ question: 'q', tool: true }), { type: 'error', message: 'OPENAI_API_KEY is not set' });
  assert.equal(failed.status, 'error');
  assert.doesNotMatch(failed.error, /API_KEY/);

  const workbench = read('components/ToolsWorkbench.js');
  assert.match(workbench, /readApiError\(response, 'The request failed\. Try again\.'\)/);
  assert.match(workbench, /\{run && !loading && run\.status !== 'error' && \(\s*<ChangeSomething/);
  assert.match(workbench, /disabled=\{loading \|\| !question\.trim\(\)\}/);
});

test('the receipt counts both model requests and says there were two', () => {
  assert.equal(tokensLine(usage1), '150 in · 24 out');
  assert.equal(tokensLine(usage2), '152 + 224 in · 185 out · 2 model requests');
  assert.equal(tokensLine({ prompt_tokens: 1234, completion_tokens: null }), '1,234 in');
  assert.equal(tokensLine(null), null);
  assert.equal(tokensLine({}), null);

  const trip = run([{ type: 'told', request: {} }, { type: 'asked', toolCalls: [CALL] }, { type: 'ran', toolResults: [OK_RESULT] }, roundTripDone([OK_RESULT])]);
  const receipt = runReceipt(trip);
  assert.equal(receipt.model, 'gpt-4o-mini-2024-07-18');
  assert.equal(receipt.time, '3.1 s');
  assert.equal(receipt.tokens, '152 + 224 in · 185 out · 2 model requests');
  assert.match(receipt.cost, / at list price$/);

  const direct = applyToolsEvent(run([{ type: 'told', request: {} }, { type: 'direct', samples: { total: 3 } }]), directDone(['Denver.']));
  assert.deepEqual(
    { ...runReceipt(direct), cost: null },
    { model: 'gpt-4o-mini-2024-07-18', time: '596 ms', tokens: '150 in · 24 out', cost: null },
  );
  // No usage came back: the receipt shows what it has and invents nothing.
  const bare = applyToolsEvent(run([{ type: 'told', request: {} }, { type: 'direct', samples: { total: 3 } }]), directDone(['Denver.'], { usage: null, stageTiming: null }));
  assert.deepEqual(runReceipt(bare), { model: 'gpt-4o-mini-2024-07-18', time: null, tokens: null, cost: null });
  assert.equal(runReceipt(null), null);
});

test('the reply view gets the replies, the active tab and the sampling temperature', () => {
  const direct = applyToolsEvent(run([{ type: 'told', request: {} }, { type: 'direct', samples: { total: 3 } }]), directDone(['One.', 'Two.']));
  const message = replyMessage(direct, 1);
  assert.equal(message.role, 'assistant');
  assert.equal(message.activeIndex, 1);
  assert.equal(message.content, 'Two.');
  assert.equal(message.sampledTemperature, 1);
  assert.equal(message.completions.length, 2);
  assert.equal(replyMessage(direct, 9).activeIndex, 1);
  // The reply view must not get tool cards or usage of its own: the stages
  // and the receipt show those once.
  assert.deepEqual(Object.keys(message).sort(), ['activeIndex', 'completions', 'content', 'role', 'sampledTemperature']);
});

test('stage 1 only says a request was sent once our server confirmed it', () => {
  // A request that failed before the model was reached (no key, no network)
  // leaves stage 1 halted: it must not say anything "went" to the model.
  const unsent = failRun(startRun({ question: 'q', tool: true }), 'OPENAI_API_KEY is not set');
  assert.equal(stageStates(unsent).told, 'halted');
  for (const tool of [true, false]) {
    assert.match(toldCaption('done', tool), /went to the model/);
    assert.doesNotMatch(toldCaption('halted', tool), /went to the model/);
    assert.match(toldCaption('halted', tool), /ended before our server confirmed what it sent/);
    assert.doesNotMatch(toldCaption('active', tool), /went to the model/);
    assert.match(toldCaption('active', tool), /going to the model/);
  }
  assert.match(toldCaption('done', false), /No tool was described/);
  // The pointer to the exact request is true in every state: it promises the
  // disclosure only for a finished run, the only kind that has one.
  assert.match(STANDING_INSTRUCTION_LINE, /A finished run shows the exact text/);
  const source = read('components/ToolsWorkbench.js');
  assert.match(source, /toldCaption\(stages\.told, run\.tool\)/);
  assert.match(source, /lookupCaption\(run\.toolResults\)/);
  assert.match(source, /durationMs: lookupDurationMs\(result\)/);
});

test('no Tools copy shouts, says HTTP call, or names a game of chance', () => {
  const sources = [read('lib/toolsLab.js'), read('components/ToolsWorkbench.js'), read('components/ToolCards.js')]
    .map((source) => source.replace(/^\s*(\/\/|\*|\/\*|\{\/\*).*$/gm, ''));
  for (const source of sources) {
    assert.equal(/HTTP call/i.test(source), false);
    assert.equal(CHANCE_GAME_WORDS.test(source), false);
    assert.equal(/[A-Za-z]!(?!=)/.test(source), false, 'no exclamation points');
    assert.equal(/\bstep\b/i.test(source.replace(/code-step[\w-]*/g, '')), false, 'Tools says stage, not step');
  }
});

test('the lab is wired the way the shell and the route expect', () => {
  const lab = read('components/ToolsWorkbench.js');
  assert.match(lab, /id="mode-panel-tools"/);
  assert.match(lab, /aria-labelledby="mode-tab-tools"/);
  assert.match(lab, /fetch\('\/api\/chat'/);
  assert.match(lab, /stages: true/);
  assert.match(lab, /tools: withTool/);
  // Stage 2 must not claim the request has been run.
  assert.match(lab, /badge="written by the model, not yet run"/);
  // The reply view is the shared one, with its own tool cards and meta off.
  assert.match(lab, /<Message\b[\s\S]*?\bbare\b/);
  // Nothing is shown from a run that did not finish.
  assert.match(lab, /const receipt = finished \? runReceipt\(run\) : null;/);
  assert.match(lab, /const requests = finished && /);
  // The four stage titles, in order, as h3 under the example's h2.
  const titles = [...lab.matchAll(/^\s+(told|asks|runs|answers): '([^']+)',$/gm)].map((m) => m[2]);
  assert.deepEqual(titles, ['What the model was told', 'The model asks', 'Our server runs it', 'The model answers']);
  assert.match(lab, /<h3>\{title\}<\/h3>/);
  assert.equal(/<h[12]\b/.test(lab), false, 'the template owns h1 and h2');

  const shell = read('components/ChatInterface.js');
  assert.match(shell, /<ToolsWorkbench\b/);
  assert.match(shell, /toolsRef\.current\?\.reset\(\)/);
  assert.match(read('styles/globals.css'), /@import '\.\/tools\.css';/);
});

test('old saved tool cards and the lab share one renderer that says API call', () => {
  const cards = read('components/ToolCards.js');
  // The sentence moved to lib/toolsLab.js, where it depends on what the save
  // holds (the test above); the card still says "API call".
  assert.match(savedCallNote([OK_RESULT]), /Our server read it and made the API call\./);
  assert.doesNotMatch(cards, /HTTP call/);
  assert.match(cards, /export function ToolCallCard/);
  assert.match(cards, /export function ToolResultCard/);
  const message = read('components/Message.js');
  assert.match(message, /<ToolRound calls=\{calls\} results=\{results\} \/>/);
  assert.equal(/tool-card/.test(message), false, 'Message no longer draws the cards itself');
});
