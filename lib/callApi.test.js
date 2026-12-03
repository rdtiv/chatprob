import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALL_MESSAGES,
  CITY_MAX_LENGTH,
  ORDER_CACHE_CONTROL,
  RATE_LIMIT,
  WEATHER_CACHE_CONTROL,
  WEATHER_CACHE_MS,
  callerAddress,
  createCache,
  createCallApi,
  createRateLimiter,
  disconnectSignal,
  hasObservation,
  publicOrder,
  publicWeather,
  sendCallResponse,
  toCallRequest,
  validateCity,
  validateOrderId,
  weatherCacheControl,
} from './callApi.js';
import { AGENT_ORDERS } from './agentData.js';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';

const SECRET = 'SECRET-KEY-123';
const PROVIDER_HOST = 'api.weatherapi.com';

const DENVER = {
  location: { name: 'Denver', region: 'Colorado', country: 'United States of America', localtime: '2026-12-03 07:05' },
  current: {
    last_updated: '2026-12-03 07:00',
    temp_f: 47.8,
    temp_c: 8.8,
    condition: { text: 'Sunny' },
    wind_mph: 6.9,
    humidity: 31,
    feelslike_f: 45.1,
  },
};

const okResponse = (body) => ({ ok: true, status: 200, json: async () => body });
const errorResponse = (status, body) => ({
  ok: false,
  status,
  json: async () => {
    if (body === undefined) throw new Error('not json');
    return body;
  },
});
const NO_MATCH = errorResponse(400, { error: { code: 1006, message: 'No matching location found.' } });

// A fake provider: `answer` is a response, or a function of the call count.
function provider(answer = okResponse(DENVER)) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const result = typeof answer === 'function' ? answer(calls.length) : answer;
    if (result instanceof Error) throw result;
    return result;
  };
  return { calls, fetchImpl };
}

function makeApi(options = {}) {
  const clock = { time: 1_000_000 };
  const upstream = options.upstream ?? provider();
  const api = createCallApi({
    now: () => clock.time,
    fetchImpl: upstream.fetchImpl,
    apiKey: () => SECRET,
    ...options.api,
  });
  return { api, clock, calls: upstream.calls };
}

const get = (query, extra = {}) => ({ method: 'GET', query, headers: {}, address: '203.0.113.7', ...extra });

// Every response, whatever happened, has exactly one of the two shapes and
// never carries the key, the provider's address or a stack trace.
function assertShape(response) {
  const { body } = response;
  if (body.ok) {
    assert.deepEqual(Object.keys(body), ['ok', 'data']);
    assert.equal(typeof body.data, 'object');
  } else {
    assert.deepEqual(Object.keys(body), ['ok', 'error']);
    assert.deepEqual(Object.keys(body.error), ['code', 'message']);
    assert.equal(typeof body.error.code, 'string');
    assert.ok(Object.values(CALL_MESSAGES).includes(body.error.message), `not a fixed message: ${body.error.message}`);
  }
  const wire = JSON.stringify(body) + JSON.stringify(response.headers);
  assert.equal(wire.includes(SECRET), false, 'the key leaked');
  assert.equal(wire.includes(PROVIDER_HOST), false, 'the provider address leaked');
  assert.equal(/\bat .+:\d+:\d+/.test(wire), false, 'a stack trace leaked');
  assert.match(response.headers['Content-Type'], /^application\/json/);
  assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
}

// --- The city blank ---------------------------------------------------------

test('a city is accepted in any script, trimmed, with its spaces collapsed', () => {
  const accepted = [
    ['Denver', 'Denver'],
    ['  Denver  ', 'Denver'],
    ['San   Juan', 'San Juan'],
    ['Paris, Texas', 'Paris, Texas'],
    ["St. John's", "St. John's"],
    ['Coeur d’Alene', 'Coeur d’Alene'],
    ['Winston-Salem', 'Winston-Salem'],
    ['Washington, D.C.', 'Washington, D.C.'],
    ['São Paulo', 'São Paulo'],
    ['東京', '東京'],
    ['Москва', 'Москва'],
    ['القاهرة', 'القاهرة'],
    ['Ho Chi Minh City', 'Ho Chi Minh City'],
    ['Xy', 'Xy'],
    ['A'.repeat(CITY_MAX_LENGTH), 'A'.repeat(CITY_MAX_LENGTH)],
  ];
  for (const [raw, city] of accepted) {
    const result = validateCity(raw);
    assert.equal(result.ok, true, `${raw} should be accepted`);
    assert.equal(result.city, city);
  }
});

test('the cache key ignores case and outer spaces, and joins the two ways of writing an accent', () => {
  assert.equal(validateCity('DENVER').key, validateCity('  denver ').key);
  assert.equal(validateCity('Sa\u0303o Paulo').key, validateCity('S\u00e3o Paulo').key);
  assert.notEqual(validateCity('Paris').key, validateCity('Paris, Texas').key);
});

test('a missing, empty or repeated city is a 400 that says which', () => {
  for (const raw of [undefined, null, '', '   ']) {
    const result = validateCity(raw);
    assert.deepEqual([result.status, result.code], [400, 'missing_city'], JSON.stringify(raw));
  }
  for (const raw of [['Denver', 'Boston'], ['Denver'], []]) {
    const result = validateCity(raw);
    assert.deepEqual([result.status, result.code], [400, 'repeated_city']);
  }
  assert.equal(validateCity({ a: 'Denver' }).status, 400);
  assert.equal(validateCity(42).status, 400);
});

test('a city is 2 to 60 characters after trimming', () => {
  assert.equal(validateCity('x').message, CALL_MESSAGES.city_length);
  assert.equal(validateCity('  x  ').message, CALL_MESSAGES.city_length);
  assert.equal(validateCity('A'.repeat(CITY_MAX_LENGTH + 1)).message, CALL_MESSAGES.city_length);
  assert.equal(validateCity('A'.repeat(100_000)).status, 400);
  // Characters, not bytes or code units.
  assert.equal(validateCity('京').status, 400);
  assert.equal(validateCity('東京').ok, true);
});

test('a question or a sentence is turned away by the route itself, in those words', () => {
  for (const raw of ['Do I need an umbrella?', 'Denver?', '¿Denver', 'weather？', 'Is it raining in Denver right now?']) {
    const result = validateCity(raw);
    assert.deepEqual([result.status, result.code], [400, 'not_a_city'], raw);
    assert.equal(result.message, 'This API needs a city name, not a question or a sentence.');
  }
  // More than five words with no question mark may be a sentence or a long
  // real place name. The message states the rule and is true of both.
  const long = [
    'what is the weather like in Denver today',
    'please tell me about the weather',
    'San Fernando del Valle de Catamarca',
  ];
  for (const raw of long) {
    const result = validateCity(raw);
    assert.deepEqual([result.status, result.code], [400, 'not_a_city'], raw);
    assert.equal(result.message, 'This API needs a city name of 5 words or fewer, not a sentence.');
    assert.doesNotMatch(result.message, /question/);
  }
  // Five words is still a name: "Ho Chi Minh City" has four.
  assert.equal(validateCity('one two three four five').ok, true);
  assert.equal(validateCity('one two three four five six').code, 'not_a_city');
});

test('digits, web addresses, control characters and stray punctuation are refused', () => {
  const rejected = [
    ['80202', 'not_a_city', CALL_MESSAGES.city_not_number],
    ['39.7, -104.9', 'not_a_city', CALL_MESSAGES.city_not_number],
    ['٣٤٥', 'not_a_city', CALL_MESSAGES.city_not_number],
    ['Den1ver', 'invalid_city', CALL_MESSAGES.city_characters],
    ['http://example.com', 'not_a_city', CALL_MESSAGES.city_not_address],
    ['https://example.com/denver', 'not_a_city', CALL_MESSAGES.city_not_address],
    ['www.example', 'not_a_city', CALL_MESSAGES.city_not_address],
    ['denver.com', 'not_a_city', CALL_MESSAGES.city_not_address],
    ['a/b', 'not_a_city', CALL_MESSAGES.city_not_address],
    ['me@denver', 'not_a_city', CALL_MESSAGES.city_not_address],
    ['Den\tver', 'invalid_city', CALL_MESSAGES.city_characters],
    ['Denver\n', 'invalid_city', CALL_MESSAGES.city_characters],
    ['Denver\r\nX-Injected: 1', 'invalid_city', CALL_MESSAGES.city_characters],
    ['Den\u0000ver', 'invalid_city', CALL_MESSAGES.city_characters],
    ['\u202Erevned', 'invalid_city', CALL_MESSAGES.city_characters],
    ['Den\u200Bver', 'invalid_city', CALL_MESSAGES.city_characters],
    ['a,b,c', 'invalid_city', CALL_MESSAGES.city_characters],
    ['--', 'invalid_city', CALL_MESSAGES.city_characters],
    ["' OR 1=1", 'invalid_city', CALL_MESSAGES.city_characters],
    ['<script>', 'invalid_city', CALL_MESSAGES.city_characters],
    ['Denver&key=x', 'invalid_city', CALL_MESSAGES.city_characters],
    ['Denver; rm', 'invalid_city', CALL_MESSAGES.city_characters],
    ['auto:ip', 'invalid_city', CALL_MESSAGES.city_characters],
    ['Denver 😀', 'invalid_city', CALL_MESSAGES.city_characters],
  ];
  for (const [raw, code, message] of rejected) {
    const result = validateCity(raw);
    assert.deepEqual([result.status, result.code, result.message], [400, code, message], JSON.stringify(raw));
  }
});

// --- The id blank -----------------------------------------------------------

test('an order id has to match the pattern exactly', () => {
  assert.deepEqual(validateOrderId('ORD-7712'), { ok: true, id: 'ORD-7712' });
  for (const raw of [undefined, null, '']) {
    assert.deepEqual([validateOrderId(raw).status, validateOrderId(raw).code], [400, 'missing_id']);
  }
  assert.equal(validateOrderId(['ORD-7712', 'ORD-7820']).code, 'repeated_id');
  const malformed = ['ord-7712', ' ORD-7712', 'ORD-7712 ', 'ORD-771', 'ORD-77123', 'ORD7712', 'ORD-７７１２', 'ORD-7712\n', '7712', 'ORD-7712?', 'A'.repeat(10_000), 42];
  for (const raw of malformed) {
    const result = validateOrderId(raw);
    assert.deepEqual([result.status, result.code], [400, 'invalid_id'], JSON.stringify(String(raw).slice(0, 20)));
  }
});

test('an order shows only its safe fields', () => {
  const order = AGENT_ORDERS.find((item) => item.orderId === 'ORD-7820');
  const shown = publicOrder(order);
  assert.deepEqual(Object.keys(shown), [
    'order_id', 'status', 'order_date', 'ship_date', 'delivered_date', 'carrier', 'destination_city', 'items',
  ]);
  assert.deepEqual(Object.keys(shown.items[0]), ['part_id', 'name', 'qty']);
  const wire = JSON.stringify(shown);
  assert.equal(wire.includes(order.accountId), false, 'the account id stays private');
  assert.equal(wire.includes('ACCT-'), false);
  if (order.trackingNote) assert.equal(wire.includes(order.trackingNote), false, 'the tracking note stays private');
  assert.equal(/price|total|amount/i.test(wire), false);
});

// --- Weather route ----------------------------------------------------------

test('a found city answers 200 with the eleven fields and a cache header', async () => {
  const { api, calls } = makeApi();
  const response = await api.handleWeather(get({ city: 'Denver' }));
  assertShape(response);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    ok: true,
    data: {
      location: 'Denver',
      region: 'Colorado',
      country: 'United States of America',
      local_time: '2026-12-03 07:05',
      last_updated: '2026-12-03 07:00',
      condition: 'Sunny',
      temp_f: 47.8,
      temp_c: 8.8,
      feels_like_f: 45.1,
      wind_mph: 6.9,
      humidity: 31,
    },
  });
  assert.equal(response.headers['Cache-Control'], 'public, s-maxage=600, stale-while-revalidate=60');
  assert.equal(response.headers['Cache-Control'], WEATHER_CACHE_CONTROL);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /q=Denver/);
});

test('the provider answer is narrowed to short strings and numbers', () => {
  const shown = publicWeather({
    location: 'x'.repeat(500),
    region: { nested: true },
    country: 42,
    local_time: ' 2026-12-03 07:05 ',
    last_updated: '',
    condition: '',
    temp_f: '47.8',
    temp_c: Number.NaN,
    feels_like_f: 45.1,
    wind_mph: Infinity,
    humidity: 31,
    extra: 'dropped',
  });
  assert.deepEqual(shown, {
    location: 'x'.repeat(80),
    region: null,
    country: null,
    local_time: '2026-12-03 07:05',
    last_updated: null,
    condition: null,
    temp_f: null,
    temp_c: null,
    feels_like_f: 45.1,
    wind_mph: null,
    humidity: 31,
  });
});

test('a place with no reading at all is a failed lookup, not weather, and is asked again', async () => {
  const empty = [
    okResponse({ location: { name: 'Denver', region: 'Colorado' }, current: {} }),
    okResponse({ location: { name: 'Denver', region: 'Colorado' }, current: { temp_f: 'warm', condition: { text: '  ' }, humidity: null } }),
  ];
  for (const answer of empty) {
    const { api, calls } = makeApi({ upstream: provider((count) => (count === 1 ? answer : okResponse(DENVER))) });
    const first = await api.handleWeather(get({ city: 'Denver' }));
    assertShape(first);
    assert.equal(first.status, 502);
    assert.equal(first.body.error.code, 'upstream_failed');
    assert.equal(first.headers['Cache-Control'], 'no-store');
    const second = await api.handleWeather(get({ city: 'Denver' }));
    assert.equal(calls.length, 2, 'nothing was kept, so the provider was asked again');
    assert.equal(second.status, 200);
    assert.equal(second.body.data.temp_f, 47.8);
  }
  // One reading is enough: the other fields may be missing.
  const partial = okResponse({ location: { name: 'Denver', region: 'Colorado' }, current: { humidity: 31 } });
  const { api } = makeApi({ upstream: provider(partial) });
  const response = await api.handleWeather(get({ city: 'Denver' }));
  assert.equal(response.status, 200);
  assert.equal(response.body.data.humidity, 31);
  assert.equal(response.body.data.temp_f, null);
  assert.equal(hasObservation(publicWeather({ location: 'Denver' })), false);
});

test('an answer we have held a while is passed on as fresh only for the time it has left', async () => {
  assert.equal(weatherCacheControl(), WEATHER_CACHE_CONTROL);
  assert.equal(weatherCacheControl(WEATHER_CACHE_MS * 5), WEATHER_CACHE_CONTROL);
  assert.equal(weatherCacheControl(0), 'public, s-maxage=1, stale-while-revalidate=60');
  assert.equal(weatherCacheControl(-5000), 'public, s-maxage=1, stale-while-revalidate=60');

  const { api, calls, clock } = makeApi();
  const fresh = await api.handleWeather(get({ city: 'Denver' }));
  assert.equal(fresh.headers['Cache-Control'], 'public, s-maxage=600, stale-while-revalidate=60');
  clock.time += 9 * 60 * 1000;
  const held = await api.handleWeather(get({ city: 'Denver' }));
  assert.equal(held.headers['Cache-Control'], 'public, s-maxage=60, stale-while-revalidate=60');
  clock.time += 59_500;
  const nearlyGone = await api.handleWeather(get({ city: 'Denver' }));
  assert.equal(nearlyGone.headers['Cache-Control'], 'public, s-maxage=1, stale-while-revalidate=60');
  assert.equal(calls.length, 1);
});

test('a second request for the same city is answered from the cache, with no second lookup', async () => {
  const { api, calls, clock } = makeApi();
  const first = await api.handleWeather(get({ city: 'Denver' }));
  const second = await api.handleWeather(get({ city: '  DENVER ' }));
  assert.equal(calls.length, 1, 'the provider was asked once');
  assert.deepEqual(second.body, first.body);
  assert.equal(second.status, 200);

  clock.time += WEATHER_CACHE_MS - 1;
  await api.handleWeather(get({ city: 'denver' }));
  assert.equal(calls.length, 1, 'still cached just before ten minutes');

  clock.time += 2;
  await api.handleWeather(get({ city: 'denver' }));
  assert.equal(calls.length, 2, 'asked again after ten minutes');
});

test('two requests for one city at the same moment share one lookup', async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    await waiting;
    return okResponse(DENVER);
  };
  const { api } = makeApi({ upstream: { fetchImpl, calls } });
  const both = Promise.all([api.handleWeather(get({ city: 'Denver' })), api.handleWeather(get({ city: 'denver' }))]);
  release();
  const [a, b] = await both;
  assert.equal(calls.length, 1);
  assert.deepEqual(a.body, b.body);
});

// A provider that waits until told, and gives up when its signal fires, the
// way fetch does.
function slowProvider() {
  const calls = [];
  const fetchImpl = (url, init) => new Promise((resolve, reject) => {
    const call = { url: String(url), aborted: false, answer: () => resolve(okResponse(DENVER)) };
    init.signal.addEventListener('abort', () => {
      call.aborted = true;
      reject(new Error('aborted'));
    });
    calls.push(call);
  });
  return { calls, fetchImpl };
}
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('a visitor who leaves stops the lookup, and nothing is cached from it', async () => {
  const upstream = slowProvider();
  const { api } = makeApi({ upstream });
  const visitor = new AbortController();
  const pending = api.handleWeather(get({ city: 'Denver' }, { signal: visitor.signal }));
  await tick();
  assert.equal(upstream.calls.length, 1);
  assert.equal(upstream.calls[0].aborted, false);
  visitor.abort();
  const response = await pending;
  assert.equal(upstream.calls[0].aborted, true, 'the outbound call was stopped');
  assertShape(response);
  assert.equal(response.status, 502);

  // The next request starts a lookup of its own and gets a real answer.
  const next = api.handleWeather(get({ city: 'Denver' }));
  await tick();
  assert.equal(upstream.calls.length, 2);
  upstream.calls[1].answer();
  assert.equal((await next).status, 200);
});

test('a shared lookup goes on while anyone is still waiting for it', async () => {
  const upstream = slowProvider();
  const { api } = makeApi({ upstream });
  const leaver = new AbortController();
  const stayer = new AbortController();
  const first = api.handleWeather(get({ city: 'Denver' }, { signal: leaver.signal }));
  const second = api.handleWeather(get({ city: 'denver' }, { signal: stayer.signal }));
  await tick();
  assert.equal(upstream.calls.length, 1);
  leaver.abort();
  await tick();
  assert.equal(upstream.calls[0].aborted, false, 'someone is still waiting');
  upstream.calls[0].answer();
  assert.equal((await second).status, 200);
  assert.equal((await first).status, 200);

  // Both gone: the call is stopped, and a newcomer does not inherit it.
  const a = new AbortController();
  const b = new AbortController();
  const { api: other } = makeApi({ upstream });
  const third = other.handleWeather(get({ city: 'Paris' }, { signal: a.signal }));
  const fourth = other.handleWeather(get({ city: 'Paris' }, { signal: b.signal }));
  await tick();
  a.abort();
  b.abort();
  const fifth = other.handleWeather(get({ city: 'Paris' }));
  await tick();
  assert.equal(upstream.calls[1].aborted, true);
  assert.equal(upstream.calls.length, 3, 'the newcomer got a lookup of its own');
  upstream.calls[2].answer();
  assert.equal((await fifth).status, 200);
  assert.equal((await third).status, 502);
  assert.equal((await fourth).status, 502);
});

test('a visitor who was gone before the lookup began costs no lookup', async () => {
  const upstream = slowProvider();
  const { api } = makeApi({ upstream });
  const gone = new AbortController();
  gone.abort();
  const response = await api.handleWeather(get({ city: 'Denver' }, { signal: gone.signal }));
  assert.equal(upstream.calls.length, 0);
  assert.equal(response.status, 502);
  assertShape(response);
});

test('a city the provider cannot match is a 404, and the miss is cached too', async () => {
  const { api, calls } = makeApi({ upstream: provider(NO_MATCH) });
  const first = await api.handleWeather(get({ city: 'Xyzzyville' }));
  assertShape(first);
  assert.equal(first.status, 404);
  assert.deepEqual(first.body, { ok: false, error: { code: 'not_found', message: 'No city by that name was found.' } });
  assert.equal(first.headers['Cache-Control'], 'no-store');
  const second = await api.handleWeather(get({ city: 'xyzzyville' }));
  assert.equal(second.status, 404);
  assert.equal(calls.length, 1, 'the miss was remembered');
});

test('a provider failure is a 502 with our own words, never the provider’s, and is not cached', async () => {
  const failures = [
    errorResponse(401, { error: { code: 2006, message: `API key ${SECRET} is invalid for https://${PROVIDER_HOST}/v1` } }),
    errorResponse(403, { error: { code: 2008, message: 'API key has been disabled.' } }),
    errorResponse(500, undefined),
    errorResponse(400, { error: { code: 9999, message: 'Internal application error.' } }),
    okResponse({ unexpected: true }),
    okResponse({ location: { region: 'Nowhere' }, current: {} }),
    Object.assign(new Error(`connect ECONNREFUSED https://${PROVIDER_HOST}/v1/current.json?key=${SECRET}`), { name: 'TypeError' }),
    Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }),
  ];
  for (const failure of failures) {
    const { api, calls } = makeApi({ upstream: provider(failure) });
    const response = await api.handleWeather(get({ city: 'Denver' }));
    assertShape(response);
    assert.equal(response.status, 502);
    assert.deepEqual(response.body, {
      ok: false,
      error: { code: 'upstream_failed', message: 'Our server could not get an answer from the weather service. Try again in a moment.' },
    });
    assert.equal(response.headers['Cache-Control'], 'no-store');
    await api.handleWeather(get({ city: 'Denver' }));
    assert.equal(calls.length, 2, 'a failure is not cached');
  }
});

test('a server with no weather key answers 503 and calls nothing', async () => {
  for (const key of [undefined, '']) {
    const upstream = provider();
    const { api } = makeApi({ upstream, api: { apiKey: () => key } });
    const response = await api.handleWeather(get({ city: 'Denver' }));
    assertShape(response);
    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'not_configured');
    assert.match(response.body.error.message, /missing the key it needs to reach the weather service, so nothing was looked up/);
    assert.equal(upstream.calls.length, 0);
  }
});

test('a bad city never reaches the provider', async () => {
  const { api, calls } = makeApi();
  const cases = [
    [{}, 'missing_city'],
    [{ city: '' }, 'missing_city'],
    [{ city: ['Denver', 'Boston'] }, 'repeated_city'],
    [{ city: 'Do I need an umbrella?' }, 'not_a_city'],
    [{ city: 'http://example.com' }, 'not_a_city'],
    [{ city: '80202' }, 'not_a_city'],
    [{ city: 'Den\u0000ver' }, 'invalid_city'],
    [{ city: 'A'.repeat(5000) }, 'invalid_city'],
  ];
  for (const [query, code] of cases) {
    const response = await api.handleWeather(get(query));
    assertShape(response);
    assert.equal(response.status, 400, JSON.stringify(query).slice(0, 60));
    assert.equal(response.body.error.code, code);
    assert.equal(response.headers['Cache-Control'], 'no-store');
  }
  assert.equal(calls.length, 0);
});

test('the plain-English question is rejected with a reason a learner can read', async () => {
  const { api, calls } = makeApi();
  const response = await api.handleWeather(get({ city: 'Do I need an umbrella?' }));
  assert.deepEqual(response.body, {
    ok: false,
    error: { code: 'not_a_city', message: 'This API needs a city name, not a question or a sentence.' },
  });
  assert.equal(calls.length, 0);
});

test('any blank other than city is a 400, even next to a good city', async () => {
  const { api, calls } = makeApi();
  for (const query of [
    { city: 'Denver', units: 'metric' },
    { city: 'Denver', key: 'abc' },
    { q: 'Denver' },
    { 'city[]': 'Denver' },
    { 'city[0]': 'Denver' },
    { city: 'Denver', '': '' },
    { City: 'Denver' },
  ]) {
    const response = await api.handleWeather(get(query));
    assertShape(response);
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'unknown_parameter');
  }
  assert.equal(calls.length, 0);
});

test('only GET is answered: anything else is a 405 that names GET', async () => {
  const { api, calls } = makeApi();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'get', undefined]) {
    for (const handle of [api.handleWeather, api.handleOrder]) {
      const response = await handle(get({ city: 'Denver', id: 'ORD-7712' }, { method }));
      assertShape(response);
      assert.equal(response.status, 405, String(method));
      assert.equal(response.headers.Allow, 'GET');
      assert.equal(response.body.error.code, 'method_not_allowed');
    }
  }
  assert.equal(calls.length, 0);
});

test('a GET that carries a body is a 400', async () => {
  const { api, calls } = makeApi();
  for (const headers of [{ 'content-length': '12' }, { 'transfer-encoding': 'chunked' }]) {
    for (const [handle, query] of [[api.handleWeather, { city: 'Denver' }], [api.handleOrder, { id: 'ORD-7712' }]]) {
      const response = await handle(get(query, { headers }));
      assertShape(response);
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'body_not_allowed');
    }
  }
  assert.equal(calls.length, 0);
  // A stated length of zero is not a body.
  const empty = await api.handleWeather(get({ city: 'Denver' }, { headers: { 'content-length': '0' } }));
  assert.equal(empty.status, 200);
});

test('the 31st request in a minute from one address is a 429 with Retry-After', async () => {
  const { api, clock } = makeApi();
  for (let i = 0; i < RATE_LIMIT; i += 1) {
    const response = await api.handleWeather(get({ city: 'Denver' }));
    assert.equal(response.status, 200, `request ${i + 1}`);
  }
  clock.time += 20_000;
  const refused = await api.handleWeather(get({ city: 'Denver' }));
  assertShape(refused);
  assert.equal(refused.status, 429);
  assert.equal(refused.body.error.code, 'rate_limited');
  assert.equal(refused.headers['Retry-After'], '40');
  assert.equal(refused.headers['Cache-Control'], 'no-store');

  // Bad requests count too, another address is not affected, and the order
  // route keeps its own count.
  assert.equal((await api.handleWeather(get({ city: '???' }))).status, 429);
  assert.equal((await api.handleWeather(get({ city: 'Denver' }, { address: '198.51.100.9' }))).status, 200);
  assert.equal((await api.handleOrder(get({ id: 'ORD-7712' }))).status, 200);

  clock.time += 40_000;
  assert.equal((await api.handleWeather(get({ city: 'Denver' }))).status, 200, 'the window reopened');
});

test('the order route has the same limit', async () => {
  const { api } = makeApi();
  for (let i = 0; i < RATE_LIMIT; i += 1) await api.handleOrder(get({ id: 'ORD-7712' }));
  const refused = await api.handleOrder(get({ id: 'ORD-7712' }));
  assert.equal(refused.status, 429);
  assert.equal(refused.headers['Retry-After'], '60');
});

test('one instance makes a bounded number of real lookups a minute, whoever asks', async () => {
  const { api, calls, clock } = makeApi({ api: { upstreamLimit: 3 } });
  const names = ['Aa', 'Bb', 'Cc', 'Dd'];
  const statuses = [];
  for (const [index, city] of names.entries()) {
    const response = await api.handleWeather(get({ city }, { address: `203.0.113.${index}` }));
    assertShape(response);
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, [200, 200, 200, 429]);
  assert.equal(calls.length, 3);
  const busy = await api.handleWeather(get({ city: 'Ee' }, { address: '203.0.113.50' }));
  assert.equal(busy.body.error.code, 'busy');
  assert.ok(Number(busy.headers['Retry-After']) >= 1);
  // A cached city is still answered while the budget is spent.
  assert.equal((await api.handleWeather(get({ city: 'aa' }, { address: '203.0.113.51' }))).status, 200);
  clock.time += 60_000;
  assert.equal((await api.handleWeather(get({ city: 'Dd' }, { address: '203.0.113.52' }))).status, 200);
});

test('the limiter and the cache stay bounded', () => {
  const clock = { time: 0 };
  const take = createRateLimiter({ limit: 2, windowMs: 1000, maxKeys: 50, now: () => clock.time });
  for (let i = 0; i < 5000; i += 1) take(`address-${i}`);
  assert.ok(take.size() <= 50);
  clock.time = 2000;
  take('fresh');
  assert.ok(take.size() <= 50);

  // At the bound, the window that ends soonest makes room, and a caller who
  // is still inside their window keeps their count.
  const small = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 3, now: () => clock.time });
  small('a');
  clock.time += 10;
  small('b');
  small('c');
  small('d');
  assert.equal(small.size(), 3);
  assert.equal(small('b').ok, false, 'b is still counted');
  assert.equal(small('a').ok, true, 'a was the oldest and was dropped');

  const cache = createCache({ ttlMs: 1000, max: 20, now: () => clock.time });
  for (let i = 0; i < 5000; i += 1) cache.set(`city-${i}`, i);
  assert.equal(cache.size(), 20);
  assert.equal(cache.get('city-0'), undefined, 'the oldest entry was dropped');
  assert.equal(cache.get('city-4999'), 4999);
  clock.time += 1000;
  assert.equal(cache.get('city-4999'), undefined, 'entries expire');
});

test('a lookup that throws something unexpected is a 500 in the same shape', async () => {
  const { api } = makeApi({
    api: { lookup: async () => { throw new Error(`boom at https://${PROVIDER_HOST}/?key=${SECRET}`); } },
  });
  const response = await api.handleWeather(get({ city: 'Denver' }));
  assertShape(response);
  assert.equal(response.status, 500);
  assert.equal(response.body.error.code, 'server_error');
});

// --- Order route ------------------------------------------------------------

test('a known order answers 200 with safe fields and a long cache header', async () => {
  const { api } = makeApi();
  const response = await api.handleOrder(get({ id: 'ORD-7712' }));
  assertShape(response);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.order_id, 'ORD-7712');
  assert.equal(response.headers['Cache-Control'], ORDER_CACHE_CONTROL);
  assert.match(response.headers['Cache-Control'], /s-maxage=86400/);
  assert.equal(JSON.stringify(response.body).includes('ACCT-'), false);
  // The same request gives the same bytes: nothing in it varies.
  const again = await api.handleOrder(get({ id: 'ORD-7712' }));
  assert.equal(JSON.stringify(again.body), JSON.stringify(response.body));
});

test('every made-up order can be looked up', async () => {
  const { api } = makeApi({ api: { rateLimit: 1000 } });
  for (const order of AGENT_ORDERS) {
    const response = await api.handleOrder(get({ id: order.orderId }));
    assert.equal(response.status, 200, order.orderId);
    assert.deepEqual(response.body.data, publicOrder(order));
  }
});

test('an order id that fits the pattern but does not exist is a 404', async () => {
  const { api } = makeApi();
  const response = await api.handleOrder(get({ id: 'ORD-0000' }));
  assertShape(response);
  assert.equal(response.status, 404);
  assert.deepEqual(response.body, { ok: false, error: { code: 'not_found', message: 'No order has that id.' } });
  assert.equal(response.headers['Cache-Control'], 'no-store');
});

test('a malformed, missing, repeated or extra order blank is a 400', async () => {
  const { api } = makeApi();
  const cases = [
    [{}, 'missing_id'],
    [{ id: '' }, 'missing_id'],
    [{ id: 'ord-7712' }, 'invalid_id'],
    [{ id: 'ORD-7712 ' }, 'invalid_id'],
    [{ id: '7712' }, 'invalid_id'],
    [{ id: ['ORD-7712', 'ORD-7820'] }, 'repeated_id'],
    [{ id: 'ORD-7712', account: 'ACCT-1042' }, 'unknown_parameter'],
    [{ 'id[]': 'ORD-7712' }, 'unknown_parameter'],
    [{ orderId: 'ORD-7712' }, 'unknown_parameter'],
  ];
  for (const [query, code] of cases) {
    const response = await api.handleOrder(get(query));
    assertShape(response);
    assert.equal(response.status, 400, JSON.stringify(query));
    assert.equal(response.body.error.code, code);
  }
});

// --- The adapter ------------------------------------------------------------

test('the caller address is the first forwarded entry, else the socket, and is bounded', () => {
  assert.equal(callerAddress({ headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } }), '203.0.113.7');
  assert.equal(callerAddress({ headers: { 'x-forwarded-for': ['198.51.100.2, 10.0.0.1', 'x'] } }), '198.51.100.2');
  assert.equal(callerAddress({ headers: {}, socket: { remoteAddress: '::1' } }), '::1');
  assert.equal(callerAddress({ headers: {} }), 'unknown');
  assert.equal(callerAddress(undefined), 'unknown');
  assert.equal(callerAddress({ headers: { 'x-forwarded-for': 'x'.repeat(5000) } }).length, 64);
});

test('the adapter passes method, query, headers and address through and writes the response', async () => {
  const req = { method: 'GET', query: { id: 'ORD-7712' }, headers: { 'x-forwarded-for': '203.0.113.7' } };
  assert.deepEqual(toCallRequest(req), {
    method: 'GET',
    query: { id: 'ORD-7712' },
    headers: req.headers,
    address: '203.0.113.7',
    signal: null,
  });
  const written = { headers: {}, statusCode: 0, body: null };
  const res = {
    setHeader: (name, value) => { written.headers[name] = value; },
    set statusCode(value) { written.statusCode = value; },
    end: (body) => { written.body = body; },
  };
  const { api } = makeApi();
  sendCallResponse(res, await api.handleOrder(toCallRequest(req)));
  assert.equal(written.statusCode, 200);
  assert.equal(written.headers['Cache-Control'], ORDER_CACHE_CONTROL);
  assert.equal(JSON.parse(written.body).data.order_id, 'ORD-7712');
});

test('nothing is written to a visitor who has gone, or to a response already sent', () => {
  const result = { status: 200, headers: { 'Cache-Control': 'no-store' }, body: { ok: true, data: {} } };
  for (const state of [{ destroyed: true }, { writableEnded: true }, { headersSent: true }]) {
    const touched = [];
    const res = {
      ...state,
      setHeader: () => touched.push('setHeader'),
      set statusCode(value) { touched.push('statusCode'); },
      end: () => touched.push('end'),
    };
    sendCallResponse(res, result);
    assert.deepEqual(touched, [], JSON.stringify(state));
  }
  const touched = [];
  const open = {
    destroyed: false,
    writableEnded: false,
    headersSent: false,
    setHeader: () => touched.push('setHeader'),
    set statusCode(value) { touched.push('statusCode'); },
    end: () => touched.push('end'),
  };
  sendCallResponse(open, result);
  assert.deepEqual(touched, ['setHeader', 'statusCode', 'end']);
});

test('only a blank the caller sent is read, never an inherited one', async () => {
  const { api, calls } = makeApi();
  const inherited = Object.create({ city: 'Denver', id: 'ORD-7712' });
  const weather = await api.handleWeather(get(inherited));
  assert.deepEqual([weather.status, weather.body.error.code], [400, 'missing_city']);
  const order = await api.handleOrder(get(inherited));
  assert.deepEqual([order.status, order.body.error.code], [400, 'missing_id']);
  assert.equal(calls.length, 0);
});

test('the routes hand over a signal that fires when the visitor leaves early, and return nothing', () => {
  const open = new EventEmitter();
  open.writableEnded = false;
  const signal = disconnectSignal(open);
  assert.equal(signal.aborted, false);
  open.emit('close');
  assert.equal(signal.aborted, true);

  // A response that was sent in full closes too: that is not leaving.
  const sent = new EventEmitter();
  sent.writableEnded = true;
  const done = disconnectSignal(sent);
  sent.emit('close');
  assert.equal(done.aborted, false);

  const res = new EventEmitter();
  assert.ok(toCallRequest({ method: 'GET', query: {}, headers: {} }, res).signal instanceof AbortSignal);

  for (const route of ['pages/api/call/weather.js', 'pages/api/call/order.js']) {
    const source = readFileSync(route, 'utf8');
    assert.match(source, /toCallRequest\(req, res\)/);
    // A handler that returns a value makes Next warn on every request.
    assert.doesNotMatch(source, /return\s+(res\.|sendCallResponse)/);
  }
});
