import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runChatTurn, toApiMessages, MAX_TOOL_CALLS, NO_COMPLETIONS_ERROR } from './chatTurn.js';
import { WEATHER_TOOLS } from './weatherTool.js';

const OPTIONS = {
  model: 'gpt-4o-mini',
  messages: [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: "What's the weather in Denver right now?" },
  ],
  temperature: 1,
  top_p: 1,
  presence_penalty: 0.45,
  max_tokens: 300,
  n: 3,
  logprobs: true,
  top_logprobs: 5,
};

const DENVER = { location: 'Denver', region: 'Colorado', temp_f: 41, temp_c: 5, condition: 'Sunny', wind_mph: 6, humidity: 30, feels_like_f: 38 };

function textChoice(text) {
  return {
    message: { role: 'assistant', content: text },
    logprobs: { content: [{ token: text, logprob: -0.1, top_logprobs: [{ token: text, logprob: -0.1 }] }] },
  };
}

function callChoice(...calls) {
  return {
    message: {
      role: 'assistant',
      content: null,
      tool_calls: calls.map(([name, args], i) => ({ id: `call_${i}`, type: 'function', function: { name, arguments: args } })),
    },
  };
}

function usage(prompt, completion) {
  return { prompt_tokens: prompt, completion_tokens: completion };
}

// A model that answers each request with the next canned response.
function scripted(...responses) {
  const bodies = [];
  const complete = async (body) => {
    bodies.push(body);
    const next = responses[bodies.length - 1];
    if (next instanceof Error) throw next;
    return next;
  };
  return { bodies, complete };
}

function recorder() {
  const events = [];
  return { events, emit: (event) => events.push(event) };
}

const quiet = async (fn) => {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
};

test('without the tool: one request, no schema, no tool fields', async () => {
  const { bodies, complete } = scripted({
    model: 'gpt-4o-mini-2024-07-18',
    choices: [textChoice('I cannot know.'), textChoice('No live data.'), textChoice('Sorry.')],
    usage: usage(50, 20),
  });
  const { events, emit } = recorder();
  const outcome = await runChatTurn({ options: OPTIONS, tools: false, complete, getWeather: async () => assert.fail('no lookup'), emit });

  assert.equal(outcome.ok, true);
  assert.equal(bodies.length, 1);
  assert.equal('tools' in bodies[0], false);
  assert.deepEqual(events.map((e) => e.type), ['told', 'direct']);
  assert.equal(events[0].tools, null);
  assert.deepEqual(events[0].request, OPTIONS);

  const { payload } = outcome;
  assert.equal(payload.completions.length, 3);
  assert.equal(payload.completions[0].text, 'I cannot know.');
  assert.equal(payload.echoedTools, null);
  assert.equal(payload.echoedToolChoice, null);
  assert.equal('toolCalls' in payload, false);
  assert.equal(payload.usage.prompt_tokens, 50);
  assert.equal('rounds' in payload.usage, false);
  assert.equal('tools' in payload.usage, false);
  assert.deepEqual(payload.requests, [OPTIONS]);
});

test('with the tool, the model asks: two requests, the call runs between them', async () => {
  const { bodies, complete } = scripted(
    {
      model: 'gpt-4o-mini-2024-07-18',
      choices: [callChoice(['get_weather', '{"location":"Denver"}']), callChoice(['get_weather', '{"location":"Denver"}']), textChoice('Let me check.')],
      usage: usage(120, 30),
    },
    {
      model: 'gpt-4o-mini-2024-07-18',
      choices: [textChoice('It is 41°F and sunny.'), textChoice('Sunny, 41°F.'), textChoice('41°F.')],
      usage: usage(170, 40),
    },
  );
  const looked = [];
  const { events, emit } = recorder();
  let clock = 0;
  const outcome = await runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async (location) => {
      looked.push(location);
      return DENVER;
    },
    describeCall: (location) => `GET https://example.test/current.json?q=${location}`,
    emit,
    now: () => (clock += 100),
  });

  assert.equal(outcome.ok, true);
  assert.deepEqual(looked, ['Denver']);
  assert.deepEqual(events.map((e) => e.type), ['told', 'asked', 'ran']);

  // Stage 1: the first request carries the question and the tool description.
  assert.deepEqual(events[0].request, { ...OPTIONS, tools: WEATHER_TOOLS });
  // Stage 2: what the model wrote, before anything ran.
  assert.equal(events[1].toolCalls[0].name, 'get_weather');
  assert.equal(events[1].toolCalls[0].arguments, '{"location":"Denver"}');
  assert.deepEqual(events[1].toolCalls[0].samples, { total: 3, agreed: 2 });
  // Stage 3: the call our server made and the data, unedited.
  assert.equal(events[2].toolResults[0].ok, true);
  assert.equal(events[2].toolResults[0].status, 200);
  assert.equal(events[2].toolResults[0].request, 'GET https://example.test/current.json?q=Denver');
  assert.deepEqual(JSON.parse(events[2].toolResults[0].content), DENVER);

  // The second request is the first plus the model's request and the result,
  // and it forbids another call.
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].tool_choice, 'none');
  assert.deepEqual(bodies[1].tools, WEATHER_TOOLS);
  assert.deepEqual(bodies[1].messages.slice(0, 2), OPTIONS.messages);
  assert.equal(bodies[1].messages[2].role, 'assistant');
  assert.equal(bodies[1].messages[2].tool_calls[0].function.arguments, '{"location":"Denver"}');
  assert.deepEqual(bodies[1].messages[3], { role: 'tool', tool_call_id: 'call_0', content: JSON.stringify(DENVER) });

  const { payload } = outcome;
  assert.deepEqual(payload.requests, bodies);
  assert.equal(payload.completions[0].text, 'It is 41°F and sunny.');
  assert.equal(payload.echoedToolChoice, 'none');
  assert.deepEqual(payload.toolCall, payload.toolCalls[0]);
  assert.deepEqual(payload.toolResult, payload.toolResults[0]);
  // Both model requests are on the bill, itemised.
  assert.equal(payload.usage.prompt_tokens, 290);
  assert.equal(payload.usage.completion_tokens, 70);
  assert.equal(payload.usage.rounds.length, 2);
  assert.equal(payload.usage.tools, true);
  assert.deepEqual(Object.keys(payload.stageTiming), ['firstMs', 'toolMs', 'secondMs']);
});

test('with the tool, the model answers directly: one request and nothing is looked up', async () => {
  const { bodies, complete } = scripted({
    model: 'gpt-4o-mini',
    choices: [textChoice('Denver.'), textChoice('It is Denver.'), textChoice('Denver!')],
    usage: usage(118, 12),
  });
  const { events, emit } = recorder();
  const outcome = await runChatTurn({ options: OPTIONS, tools: true, complete, getWeather: async () => assert.fail('no lookup'), emit });

  assert.equal(bodies.length, 1);
  assert.deepEqual(bodies[0].tools, WEATHER_TOOLS);
  assert.deepEqual(events.map((e) => e.type), ['told', 'direct']);
  assert.deepEqual(events[1].samples, { total: 3 });
  assert.deepEqual(outcome.payload.echoedTools, WEATHER_TOOLS);
  assert.equal(outcome.payload.usage.tools, true);
  assert.equal('toolCalls' in outcome.payload, false);
  assert.equal(outcome.payload.requests.length, 1);
});

test('a failed lookup is handed to the model as the error, not as weather', async () => {
  const { bodies, complete } = scripted(
    { choices: [callChoice(['get_weather', '{"location":"Denver"}'])], usage: usage(120, 10) },
    { choices: [textChoice('I could not get the weather.')], usage: usage(150, 10) },
  );
  const { events, emit } = recorder();
  const outcome = await quiet(() => runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async () => {
      throw new Error('Weather API returned 401 for "Denver": API key is invalid.');
    },
    describeCall: () => 'GET https://example.test/current.json?q=Denver',
    emit,
  }));

  const result = events[2].toolResults[0];
  assert.equal(result.ok, false);
  assert.equal('status' in result, false);
  assert.deepEqual(JSON.parse(result.content), { error: 'Weather API returned 401 for "Denver": API key is invalid.' });
  // The call was made, so its address is still shown.
  assert.equal(result.request, 'GET https://example.test/current.json?q=Denver');
  assert.equal(bodies[1].messages[3].content, result.content);
  assert.equal(outcome.payload.toolResults[0].ok, false);
});

test('with no weather key on the server, no call is described', async () => {
  const { complete } = scripted(
    { choices: [callChoice(['get_weather', '{"location":"Denver"}'])], usage: usage(120, 10) },
    { choices: [textChoice('I could not get the weather.')], usage: usage(150, 10) },
  );
  const { events, emit } = recorder();
  await quiet(() => runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async () => {
      throw new Error('WEATHER_API_KEY is not set');
    },
    describeCall: () => null,
    emit,
  }));
  const result = events[2].toolResults[0];
  assert.equal(result.ok, false);
  assert.equal('request' in result, false);
  assert.deepEqual(JSON.parse(result.content), { error: 'WEATHER_API_KEY is not set' });
});

test('a tool the server does not have, or broken arguments, never reach the weather API', async () => {
  const { complete } = scripted(
    {
      choices: [callChoice(['get_air_quality', '{"location":"Denver"}'], ['get_weather', 'not json'], ['get_weather', '{"city":"Denver"}'])],
      usage: usage(120, 10),
    },
    { choices: [textChoice('I cannot.')], usage: usage(150, 10) },
  );
  const { events, emit } = recorder();
  const described = [];
  await runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async () => assert.fail('no lookup'),
    describeCall: (location) => {
      described.push(location);
      return 'GET x';
    },
    emit,
  });
  const errors = events[2].toolResults.map((r) => JSON.parse(r.content).error);
  assert.deepEqual(errors, [
    'Unknown tool "get_air_quality"',
    'The model sent arguments that are not valid JSON',
    'The model sent no location',
  ]);
  assert.deepEqual(described, []);
  assert.equal(events[2].toolResults.some((r) => 'request' in r), false);
});

test('only the first three calls run; every call still gets an answer', async () => {
  const cities = ['Denver', 'Boston', 'Paris', 'Rome'];
  const { bodies, complete } = scripted(
    { choices: [callChoice(...cities.map((c) => ['get_weather', JSON.stringify({ location: c })]))], usage: usage(120, 10) },
    { choices: [textChoice('Here you go.')], usage: usage(250, 10) },
  );
  const looked = [];
  const outcome = await runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async (location) => {
      looked.push(location);
      return { ...DENVER, location };
    },
  });
  assert.equal(MAX_TOOL_CALLS, 3);
  assert.deepEqual(looked, ['Denver', 'Boston', 'Paris']);
  assert.equal(outcome.payload.toolResults.length, 4);
  assert.equal(outcome.payload.toolResults[3].ok, false);
  assert.match(outcome.payload.toolResults[3].content, /at most 3 tool calls/);
  assert.equal(bodies[1].messages.filter((m) => m.role === 'tool').length, 4);
});

test('a visitor who leaves during the API call is not billed a second model request', async () => {
  const controller = new AbortController();
  const { bodies, complete } = scripted(
    { choices: [callChoice(['get_weather', '{"location":"Denver"}'])], usage: usage(120, 10) },
    { choices: [textChoice('never sent')], usage: usage(150, 10) },
  );
  const { events, emit } = recorder();
  const outcome = await runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async () => {
      controller.abort();
      return DENVER;
    },
    emit,
    signal: controller.signal,
  });
  assert.deepEqual(outcome, { aborted: true });
  assert.equal(bodies.length, 1);
  assert.deepEqual(events.map((e) => e.type), ['told', 'asked']);
});

test('the API call is given the visitor’s signal, so leaving stops it too', async () => {
  const controller = new AbortController();
  const { complete } = scripted(
    { choices: [callChoice(['get_weather', '{"location":"Denver"}'])], usage: usage(120, 10) },
    { choices: [textChoice('It is 40.6°F.')], usage: usage(150, 10) },
  );
  let received;
  await runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async (location, { signal } = {}) => {
      received = signal;
      return DENVER;
    },
    signal: controller.signal,
  });
  assert.equal(received, controller.signal);
});

test('a body that is not a list of messages sends nothing on, and never throws', () => {
  assert.deepEqual(toApiMessages([null]), []);
  assert.deepEqual(toApiMessages([null, 7, 'text', ['x'], undefined]), []);
  assert.deepEqual(
    toApiMessages([null, { role: 'user', content: 'Hello' }, undefined]),
    [{ role: 'user', content: 'Hello' }],
  );
  assert.deepEqual(toApiMessages('nope'), []);
});

test('a visitor who leaves during a model request ends the turn quietly', async () => {
  for (const name of ['AbortError', 'APIUserAbortError']) {
    const error = new Error('aborted');
    error.name = name;
    const { complete } = scripted(error);
    const outcome = await runChatTurn({ options: OPTIONS, tools: true, complete, getWeather: async () => DENVER });
    assert.deepEqual(outcome, { aborted: true });
  }
  // During the second request, too.
  const controller = new AbortController();
  const second = new Error('aborted');
  second.name = 'APIUserAbortError';
  const { complete } = scripted({ choices: [callChoice(['get_weather', '{"location":"Denver"}'])], usage: usage(1, 1) }, second);
  const outcome = await runChatTurn({ options: OPTIONS, tools: true, complete, getWeather: async () => DENVER, signal: controller.signal });
  assert.deepEqual(outcome, { aborted: true });
});

test('a model failure is not swallowed, and an empty reply is a 502', async () => {
  const boom = scripted(new Error('boom'));
  await assert.rejects(runChatTurn({ options: OPTIONS, tools: false, complete: boom.complete, getWeather: async () => DENVER }), /boom/);

  const empty = scripted({ choices: [], usage: usage(1, 0) });
  assert.deepEqual(
    await runChatTurn({ options: OPTIONS, tools: false, complete: empty.complete, getWeather: async () => DENVER }),
    { ok: false, status: 502, error: NO_COMPLETIONS_ERROR },
  );

  const emptySecond = scripted(
    { choices: [callChoice(['get_weather', '{"location":"Denver"}'])], usage: usage(1, 1) },
    { choices: [], usage: usage(1, 0) },
  );
  assert.deepEqual(
    await runChatTurn({ options: OPTIONS, tools: true, complete: emptySecond.complete, getWeather: async () => DENVER }),
    { ok: false, status: 502, error: NO_COMPLETIONS_ERROR },
  );
});

test('the exact requests carry no key and no header', async () => {
  const { complete } = scripted(
    { choices: [callChoice(['get_weather', '{"location":"Denver"}'])], usage: usage(120, 10) },
    { choices: [textChoice('41°F.')], usage: usage(150, 10) },
  );
  const outcome = await runChatTurn({
    options: OPTIONS,
    tools: true,
    complete,
    getWeather: async () => DENVER,
    describeCall: () => 'GET https://api.weatherapi.com/v1/current.json?q=Denver',
  });
  const text = JSON.stringify(outcome.payload);
  assert.equal(/api[_-]?key|authorization|bearer|key=/i.test(text), false);
  for (const request of outcome.payload.requests) {
    assert.deepEqual(
      Object.keys(request).filter((key) => !['model', 'messages', 'temperature', 'top_p', 'presence_penalty', 'seed', 'max_tokens', 'n', 'logprobs', 'top_logprobs', 'tools', 'tool_choice'].includes(key)),
      [],
    );
  }
});

test('the route hands the turn to this module and can report its stages', () => {
  const source = readFileSync('pages/api/chat.js', 'utf8');
  assert.match(source, /runChatTurn\(\{/);
  assert.match(source, /describeCall: weatherRequestLine/);
  assert.match(source, /emit: wantsStages \? send : undefined/);
  // Stop, or a closed tab, reaches the request in flight.
  assert.match(source, /res\.on\('close', \(\) => \{\s*if \(!res\.writableEnded\) controller\.abort\(\);/);
  assert.match(source, /openai\.chat\.completions\.create\(body, \{ signal \}\)/);
  // A handler must not return a value (Next warns on every request if it does).
  assert.doesNotMatch(source, /return res\.end\(\)/);
  // Token streaming is for a plain reply only.
  assert.match(source, /const wantsStream = req\.body\?\.stream === true && !wantsTools && !wantsStages;/);
});
