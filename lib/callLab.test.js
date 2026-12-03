import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CALL_APIS,
  CALL_BASE,
  CALL_EXAMPLES,
  JSON_NOTE,
  MISSING_ORDER_ID,
  SAME_LINE,
  UMBRELLA_QUESTION,
  UNREAL_CITY,
  addResponse,
  callChanges,
  callUrl,
  compareResponses,
  dataRows,
  exactRequestLine,
  exactRequestNote,
  failureText,
  formatMs,
  getCallExample,
  matchedNote,
  noResponse,
  prettyRaw,
  rawLabels,
  readResponse,
  requestParts,
  responseKind,
  responseNote,
  runFailed,
  runReceipt,
  startRun,
  statusLine,
  takeaways,
} from './callLab.js';
import { createCallApi } from './callApi.js';
import { labFor } from './coachCopy.js';

const read = (path) => readFileSync(path, 'utf8');
const CHANCE_GAME_WORDS = /\b(dice|die|coin|coin-flips?|toss(-| )?ups?|long(-| )shots?|roll(ed|s|ing)?|gambl\w*|bet(s|ting)?|lotter\w*)\b/i;

const DENVER_DATA = {
  location: 'Denver',
  region: 'Colorado',
  condition: 'Overcast',
  temp_f: 47.8,
  temp_c: 8.8,
  feels_like_f: 45.1,
  wind_mph: 3.4,
  humidity: 39,
};
const json = (value) => JSON.stringify(value);
const found = (data = DENVER_DATA, ms = 188) => readResponse({ status: 200, raw: json({ ok: true, data }), ms });
const refused = (status, code, message, ms = 12) => readResponse({ status, raw: json({ ok: false, error: { code, message } }), ms });
const NOT_FOUND = refused(404, 'not_found', 'No city by that name was found.');
const NOT_A_CITY = refused(400, 'not_a_city', 'This API needs a city name, not a question or a sentence.');
const LIMITED = refused(429, 'rate_limited', 'Too many requests from this address. Wait a minute and try again.');
const UPSTREAM = refused(502, 'upstream_failed', 'Our server could not get an answer from the weather service. Try again in a moment.');
const NO_KEY = refused(503, 'not_configured', 'Our server is missing the key it needs to reach the weather service, so nothing was looked up. This is a setup problem on our side, not something you did.');
const HTML_500 = readResponse({ status: 500, raw: '<html><body>Internal Server Error at /var/task/secret.js</body></html>', ms: 30 });

const finish = (run, ...responses) => responses.reduce((state, response) => addResponse(state, response), run);
const denverRun = (response = found()) => finish(startRun({ api: 'weather', value: 'Denver', exampleId: 'denver' }), response);

test('the four examples are the approved ones, in order', () => {
  assert.deepEqual(CALL_EXAMPLES.map(({ id, title, blurb, api, value, times }) => [id, title, blurb, api, value, times]), [
    ['denver', 'Get Denver’s weather', 'Fill in one blank, the city, and read what comes back.', 'weather', 'Denver', 1],
    ['twice', 'Ask twice', 'Send the same order lookup two times.', 'order', 'ORD-7712', 2],
    ['not-real', 'Ask for a city that isn’t real', 'See what “no” looks like from a program.', 'weather', UNREAL_CITY, 1],
    ['plain-english', 'Ask in plain English', 'Type “Do I need an umbrella?”', 'weather', UMBRELLA_QUESTION, 1],
  ]);
  assert.equal(getCallExample('twice').times, 2);
  assert.equal(getCallExample('nope'), null);
});

test('the address is the one the browser really sends, with the blank encoded', () => {
  assert.equal(callUrl('weather', 'Denver'), '/api/call/weather?city=Denver');
  assert.equal(callUrl('order', 'ORD-7712'), '/api/call/order?id=ORD-7712');
  assert.equal(callUrl('weather', 'Do I need an umbrella?'), '/api/call/weather?city=Do+I+need+an+umbrella%3F');
  assert.equal(callUrl('weather', ''), '/api/call/weather?city=');
  // A value cannot smuggle in a second blank or another address.
  assert.equal(callUrl('weather', 'Denver&city=Paris'), '/api/call/weather?city=Denver%26city%3DParis');
  assert.equal(callUrl('weather', '../order?id=ORD-7712'), '/api/call/weather?city=..%2Forder%3Fid%3DORD-7712');
  for (const api of Object.values(CALL_APIS)) {
    assert.ok(api.path.startsWith(`${CALL_BASE}/`), api.id);
  }
});

test('the request is labeled in three parts: where it goes, what is asked for, the blank', () => {
  assert.deepEqual(requestParts('weather', 'Denver'), [
    { id: 'where', label: 'Where it goes', code: '/api/call', text: 'our server’s API' },
    { id: 'what', label: 'What you are asking for', code: '/weather', text: 'the weather right now' },
    { id: 'blank', label: 'The blank you filled in', code: 'city=Denver', text: null },
  ]);
  assert.equal(requestParts('order', 'ORD-7712')[2].code, 'id=ORD-7712');
  // The first two parts, joined, are the path the request goes to.
  for (const api of Object.values(CALL_APIS)) {
    const [where, what] = requestParts(api.id, 'x');
    assert.equal(`${where.code}${what.code}`, api.path);
  }
});

test('a response is read as what kind of answer it was', () => {
  assert.equal(responseKind(found()), 'found');
  assert.equal(responseKind(NOT_FOUND), 'not-found');
  assert.equal(responseKind(NOT_A_CITY), 'rejected');
  assert.equal(responseKind(refused(405, 'method_not_allowed', 'This API only answers GET requests.')), 'rejected');
  assert.equal(responseKind(LIMITED), 'limited');
  assert.equal(responseKind(UPSTREAM), 'failed');
  assert.equal(responseKind(NO_KEY), 'failed');
  assert.equal(responseKind(refused(500, 'server_error', 'x')), 'failed');
  assert.equal(responseKind(noResponse(40)), 'failed');
  assert.equal(responseKind(HTML_500), 'failed');
  assert.equal(responseKind(null), 'failed');
  // A 200 that is not in the promised shape is not "found".
  assert.equal(responseKind(readResponse({ status: 200, raw: '{"hello":1}', ms: 1 })), 'failed');
  assert.equal(responseKind(readResponse({ status: 200, raw: 'ok', ms: 1 })), 'failed');
  assert.equal(responseKind(readResponse({ status: 200, raw: json({ ok: false, error: { code: 'x', message: 'y' } }), ms: 1 })), 'failed');
  assert.equal(responseKind(readResponse({ status: 404, raw: json({ ok: true, data: {} }), ms: 1 })), 'failed');
});

test('the status is a plain sentence with its code', () => {
  assert.equal(statusLine(found()).text, 'Found · 200');
  assert.equal(statusLine(NOT_FOUND).text, 'Not found · 404');
  assert.equal(statusLine(NOT_A_CITY).text, 'Rejected: this API needs a city · 400');
  assert.equal(statusLine(refused(400, 'missing_city', 'x')).text, 'Rejected: the city blank is empty · 400');
  assert.equal(statusLine(refused(400, 'invalid_id', 'x')).text, 'Rejected: that is not an order id · 400');
  assert.equal(statusLine(refused(400, 'something_new', 'x')).text, 'Rejected · 400');
  assert.equal(statusLine(LIMITED).text, 'Too many requests · 429');
  assert.equal(statusLine(UPSTREAM).text, 'The lookup failed · 502');
  assert.equal(statusLine(NO_KEY).text, 'The lookup failed · 503');
  assert.equal(statusLine(noResponse(5)).text, 'The lookup failed · no response');
  assert.equal(formatMs(187.6), '188 ms');
  assert.equal(formatMs(-3), '0 ms');
});

test('every reason the routes can give for a refusal has words in the lab', () => {
  // Read from the routes' own source, so a new rule in lib/callApi.js cannot
  // arrive in the lab as a bare "Rejected".
  const source = read('lib/callApi.js');
  const codes = new Set([...source.matchAll(/(?:reject|fail)\((?:400|405), '([a-z_]+)'/g)].map((match) => match[1]));
  assert.ok(codes.size >= 8, [...codes].join(' '));
  for (const code of codes) {
    const line = statusLine(refused(code === 'method_not_allowed' ? 405 : 400, code, 'x'));
    assert.equal(line.kind, 'rejected', code);
    assert.match(line.words, /^Rejected: \S/, code);
  }
});

const get = (query) => ({ method: 'GET', query, headers: {}, address: '203.0.113.9' });
const asResponse = (reply, ms = 1) => readResponse({ status: reply.status, raw: json(reply.body), ms });

test('the real order route and the lab agree, end to end', async () => {
  const api = createCallApi();
  const response = asResponse(await api.handleOrder(get({ id: 'ORD-7712' })));
  assert.equal(statusLine(response).text, 'Found · 200');
  const rows = dataRows('order', response.body.data);
  assert.deepEqual(rows.map((row) => row.label), ['Order', 'Status', 'Ordered', 'Shipped', 'Delivered', 'Carrier', 'Going to', 'Items']);
  assert.equal(rows[0].value, 'ORD-7712');
  assert.equal(rows[1].value, 'Delivered');
  assert.equal(rows[7].value, '4 × Adhesive mounting clip (pack of 10); 2 × Steel wall bracket');

  // An order still on its way has no delivery date: the row is left out.
  const heldRows = dataRows('order', (await api.handleOrder(get({ id: 'ORD-7820' }))).body.data);
  assert.equal(heldRows.some((row) => row.label === 'Delivered'), false);
  assert.equal(heldRows.find((row) => row.label === 'Status').value, 'In transit delayed');

  // The chips under "Ask twice" get the answers their labels promise.
  assert.equal(statusLine(asResponse(await api.handleOrder(get({ id: MISSING_ORDER_ID })))).text, 'Not found · 404');
  assert.equal(statusLine(asResponse(await api.handleOrder(get({ id: 'ord-7712' })))).text, 'Rejected: that is not an order id · 400');

  // Sent twice, the real route gives the same bytes twice.
  const run = finish(
    startRun({ api: 'order', value: 'ORD-7712', times: 2 }),
    asResponse(await api.handleOrder(get({ id: 'ORD-7712' })), 12),
    asResponse(await api.handleOrder(get({ id: 'ORD-7712' })), 6),
  );
  assert.equal(compareResponses(run).same, true);
});

test('the real weather route and the lab agree on the question, the empty blank, and both failures', async () => {
  const never = async () => assert.fail('nothing should be looked up');
  const withKey = (lookup) => createCallApi({ lookup, apiKey: () => 'test-key' });

  const question = asResponse(await withKey(never).handleWeather(get({ city: UMBRELLA_QUESTION })));
  assert.equal(statusLine(question).text, 'Rejected: this API needs a city · 400');
  assert.equal(question.body.error.message, 'This API needs a city name, not a question or a sentence.');
  const empty = asResponse(await withKey(never).handleWeather(get({ city: '' })));
  assert.equal(statusLine(empty).text, 'Rejected: the city blank is empty · 400');

  const missing = asResponse(await withKey(async () => ({ ok: false, kind: 'not-found' })).handleWeather(get({ city: UNREAL_CITY })));
  assert.equal(statusLine(missing).text, 'Not found · 404');

  // No key on the server: the lab says the lookup failed, in our own words.
  const noKey = asResponse(await createCallApi({ lookup: never, apiKey: () => '' }).handleWeather(get({ city: 'Denver' })));
  assert.equal(statusLine(noKey).text, 'The lookup failed · 503');
  assert.equal(failureText(noKey), 'The lookup failed. Our server is missing the key it needs to reach the weather service, so nothing was looked up. This is a setup problem on our side, not something you did.');
  // The weather service is down, or answered with something unusable.
  for (const kind of ['unreachable', 'upstream', 'bad-shape']) {
    const down = asResponse(await withKey(async () => ({ ok: false, kind })).handleWeather(get({ city: 'Paris' })));
    assert.equal(statusLine(down).text, 'The lookup failed · 502', kind);
    assert.equal(failureText(down), 'The lookup failed. Our server could not get an answer from the weather service. Try again in a moment.', kind);
    assert.equal(runFailed(finish(startRun({ api: 'weather', value: 'Paris' }), down)), true, kind);
    assert.doesNotMatch(`${failureText(down)} ${down.raw}`, /WEATHER_API_KEY|weatherapi|https?:|test-key/i);
  }
  assert.doesNotMatch(`${failureText(noKey)} ${noKey.raw}`, /WEATHER_API_KEY|weatherapi|https?:/i);
});

test('weather data becomes a labeled table, and an empty field is left out, not guessed', () => {
  assert.deepEqual(dataRows('weather', DENVER_DATA), [
    { label: 'Place', value: 'Denver, Colorado' },
    { label: 'Conditions', value: 'Overcast' },
    { label: 'Temperature', value: '47.8 °F (8.8 °C)' },
    { label: 'Feels like', value: '45.1 °F' },
    { label: 'Wind', value: '3.4 mph' },
    { label: 'Humidity', value: '39%' },
  ]);
  assert.deepEqual(dataRows('weather', { location: 'Paris', temp_f: 0, humidity: null }), [
    { label: 'Place', value: 'Paris' },
    { label: 'Temperature', value: '0 °F' },
  ]);
  assert.deepEqual(dataRows('weather', null), []);
  assert.deepEqual(dataRows('order', {}), []);
});

test('the raw data is the JSON that arrived, and nothing that is not our API talking', () => {
  assert.equal(prettyRaw(found()), JSON.stringify({ ok: true, data: DENVER_DATA }, null, 2));
  assert.equal(prettyRaw(NOT_FOUND), JSON.stringify({ ok: false, error: { code: 'not_found', message: 'No city by that name was found.' } }, null, 2));
  // An error page from somewhere else is never put on the screen.
  assert.equal(prettyRaw(HTML_500), '');
  assert.equal(prettyRaw(noResponse(3)), '');
  assert.equal(prettyRaw(null), '');
  assert.match(read('components/CallWorkbench.js'), /\{response\?\.body && <RawData response=\{response\} \/>\}/);
  // The toggle says "data" only when data is what came back.
  assert.deepEqual(rawLabels(found()), { show: 'See the raw data', hide: 'Hide the raw data' });
  for (const response of [NOT_FOUND, NOT_A_CITY, LIMITED, UPSTREAM, NO_KEY]) {
    assert.deepEqual(rawLabels(response), { show: 'See the raw response', hide: 'Hide the raw response' });
  }
  assert.match(read('components/CallWorkbench.js'), /\{open \? labels\.hide : labels\.show\}/);
  // JSON is named once, where the learner first sees it, with its plain meaning.
  assert.match(JSON_NOTE, /JSON, the format programs use to pass data\./);
  const labCopy = `${read('lib/callLab.js')}\n${read('components/CallWorkbench.js')}`.replace(/^\s*(\/\/|\*|\/\*|\{\/\*).*$/gm, '');
  assert.equal(labCopy.match(/\bJSON\b(?!\.(parse|stringify))(?!_NOTE)/g)?.length, 1);
});

test('a place the weather service matched under another name is called out', () => {
  const gotham = found({ ...DENVER_DATA, location: 'Gotham Bridge', region: 'England' });
  assert.equal(matchedNote('weather', 'Gotham', gotham), 'You asked for “Gotham”. The weather service matched that to Gotham Bridge.');
  assert.equal(matchedNote('weather', 'Denver', found()), null);
  assert.equal(matchedNote('weather', ' denver ', found()), null);
  assert.equal(matchedNote('weather', 'Denver, Colorado', found()), null);
  assert.equal(matchedNote('weather', 'Sao Paulo', found({ ...DENVER_DATA, location: 'São Paulo' })), null);
  assert.equal(matchedNote('weather', 'Mordor', NOT_FOUND), null);
  assert.equal(matchedNote('order', 'ORD-7712', found({ order_id: 'ORD-7712' })), null);
});

test('a run finishes when every request has its response', () => {
  const once = startRun({ api: 'weather', value: 'Denver', exampleId: 'denver' });
  assert.deepEqual(once, {
    status: 'running', api: 'weather', value: 'Denver', times: 1, exampleId: 'denver', url: '/api/call/weather?city=Denver', responses: [],
  });
  assert.equal(addResponse(once, found()).status, 'done');

  const twice = startRun({ api: 'order', value: 'ORD-7712', times: 2 });
  const half = addResponse(twice, found({ order_id: 'ORD-7712' }));
  assert.equal(half.status, 'running');
  assert.equal(half.responses.length, 1);
  const full = addResponse(half, found({ order_id: 'ORD-7712' }));
  assert.equal(full.status, 'done');
  // A late response cannot be added to a finished run, or to none.
  assert.equal(addResponse(full, found()), full);
  assert.equal(addResponse(null, found()), null);
});

test('sent twice, the two responses are compared byte for byte', () => {
  const order = { order_id: 'ORD-7712', status: 'delivered' };
  const run = finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(order, 12), found(order, 6));
  assert.deepEqual(compareResponses(run), { same: true, title: 'Identical', text: 'The same answer both times. No variation, no odds.' });
  assert.equal(SAME_LINE, 'The same answer both times. No variation, no odds.');

  // The time each took is not part of the answer.
  assert.equal(compareResponses(run).same, true);
  const changed = finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(order), found({ ...order, status: 'returned' }));
  assert.equal(compareResponses(changed).same, false);
  assert.equal(compareResponses(changed).title, 'Not identical');
  const mixed = finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(order), LIMITED);
  assert.equal(compareResponses(mixed).same, false);

  // Nothing is claimed for one request, a run still going, or a failed one.
  assert.equal(compareResponses(denverRun()), null);
  assert.equal(compareResponses(addResponse(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(order))), null);
  assert.equal(compareResponses(finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(order), noResponse(4))), null);
  assert.equal(compareResponses(null), null);
});

test('after a run the lab says the three approved things, and what this run really did', () => {
  const leads = (run) => takeaways(run).map((item) => item.lead);
  assert.deepEqual(leads(denverRun()), ['You filled in a form.', 'A program answered, not a model.', 'The answer is data.']);
  assert.deepEqual(takeaways(denverRun()).map((item) => item.text), [
    'The API accepts a city and nothing else.',
    'It looked the reading up and passed it along.',
    'Other software can use it without reading a single sentence.',
  ]);
  // The approved line, in full, is on the screen after every answered run.
  const joined = takeaways(denverRun()).map((item) => item.lead).join(' ');
  assert.match(joined, /^You filled in a form\. A program answered, not a model\. The answer is data\.$/);
  assert.match(takeaways(denverRun())[2].text, /^Other software can use it/);

  assert.match(takeaways(denverRun(NOT_FOUND))[1].text, /found nothing, and said so\. It did not guess\./);
  assert.match(takeaways(denverRun(NOT_A_CITY))[1].text, /It did not try to work out what you meant\./);
  assert.match(takeaways(denverRun(NOT_A_CITY))[2].text, /Even a “no” is data/);
  assert.equal(takeaways(finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(), found()))[0].text, 'The API accepts an order id and nothing else.');
});

test('a failed lookup says it failed and shows no readout built on it', () => {
  for (const response of [UPSTREAM, NO_KEY, HTML_500, noResponse(900)]) {
    const run = denverRun(response);
    assert.equal(runFailed(run), true);
    assert.deepEqual(takeaways(run), []);
    assert.equal(responseNote('weather', response), null);
    assert.deepEqual(dataRows('weather', response.body?.data), []);
    assert.match(failureText(response), /^The lookup failed\. /);
  }
  assert.equal(failureText(HTML_500), 'The lookup failed. Our server did not send back an answer this lab can read. Send it again.');
  assert.doesNotMatch(failureText(HTML_500), /secret|var\/task|html/i);
  assert.match(failureText(noResponse(900)), /did not reach our server/);
  assert.equal(runFailed(denverRun()), false);
  assert.equal(runFailed(denverRun(NOT_FOUND)), false);
  assert.equal(runFailed(startRun({ api: 'weather', value: 'Denver' })), false);

  // The screen draws the takeaways only for a run that did not fail, and the
  // failure as an alert.
  const source = read('components/CallWorkbench.js');
  assert.match(source, /\{finished && !failed && learned\.length > 0 && \(/);
  assert.match(source, /kind === 'failed' && \(\s*<p className="decision-error call-failed" role="alert">\{failureText\(response\)\}<\/p>/);
  assert.match(source, /const rows = kind === 'found' \? dataRows\(api, response\.body\.data\) : \[\];/);
});

test('the receipt says no model and free, with the real status and time, and never tokens or a price', () => {
  assert.deepEqual(runReceipt(denverRun(found(DENVER_DATA, 188))), {
    model: 'No model involved',
    cost: 'free',
    time: 'status 200 in 188 ms',
  });
  assert.equal(runReceipt(denverRun(NOT_FOUND)).time, 'status 404 in 12 ms');
  assert.equal(runReceipt(denverRun(noResponse(31))).time, 'no response in 31 ms');
  const twice = finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found({}, 12), found({}, 6));
  assert.equal(runReceipt(twice).time, '1: status 200 in 12 ms, 2: status 200 in 6 ms');
  assert.equal(runReceipt(startRun({ api: 'weather', value: 'Denver' })), null);
  assert.equal(runReceipt(null), null);
  for (const run of [denverRun(), denverRun(NOT_FOUND), twice]) {
    const receipt = runReceipt(run);
    assert.equal('tokens' in receipt, false);
    assert.doesNotMatch(Object.values(receipt).join(' '), /\$|token|¢/i);
  }
  const source = read('components/CallWorkbench.js');
  assert.match(source, /\{receipt && <Receipt \{\.\.\.receipt\} \/>\}/);
  assert.doesNotMatch(source, /openaiRates|formatUsd|turnCost|tokens=/);
});

test('"See the exact request" is the literal method and address', () => {
  const run = denverRun();
  assert.equal(exactRequestLine(run, 'https://chatprob.com'), 'GET https://chatprob.com/api/call/weather?city=Denver');
  assert.equal(exactRequestLine(run), 'GET /api/call/weather?city=Denver');
  const question = finish(startRun({ api: 'weather', value: UMBRELLA_QUESTION }), NOT_A_CITY);
  assert.equal(exactRequestLine(question, 'https://chatprob.com'), 'GET https://chatprob.com/api/call/weather?city=Do+I+need+an+umbrella%3F');
  // The note explains the code only when the address has some.
  assert.match(exactRequestNote(question), /a space became \+/);
  assert.doesNotMatch(exactRequestNote(run), /a space became \+/);
  assert.match(exactRequestNote(run), /Our server then asked a weather service on your behalf, with a key that stays on our server/);
  const order = finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(), found());
  assert.match(exactRequestNote(order), /your browser sent it twice/);
  assert.match(exactRequestNote(order), /made-up orders\. It asked nobody else\./);
  // The page's own address is read where the line is drawn, after a run.
  assert.match(read('components/CallWorkbench.js'), /exactRequestLine\(run, window\.location\.origin\)/);
});

test('the chips change the blank: another city, an order that does not exist, and the way to a model', () => {
  const labels = (example, run) => callChanges(getCallExample(example), run).map((chip) => chip.label);
  assert.deepEqual(labels('denver', denverRun()), ['Change the city to Paris', 'Misspell the city', 'Ask “Do I need an umbrella?”']);
  const order = finish(startRun({ api: 'order', value: 'ORD-7712', times: 2 }), found(), found());
  assert.deepEqual(labels('twice', order), ['Use an order number that does not exist', 'Look up order ORD-7820', 'Type the id in lower case']);
  assert.equal(callChanges(getCallExample('twice'), order)[0].value, MISSING_ORDER_ID);

  // A chip never sends what was just sent.
  const paris = finish(startRun({ api: 'weather', value: 'Paris' }), found());
  assert.equal(labels('denver', paris).includes('Change the city to Paris'), false);
  assert.equal(labels('denver', paris).length, 3);

  // A sentence was turned away: one chip leads to the lab that takes sentences.
  const question = finish(startRun({ api: 'weather', value: UMBRELLA_QUESTION, exampleId: 'plain-english' }), NOT_A_CITY);
  const chips = callChanges(getCallExample('plain-english'), question);
  assert.deepEqual(chips.map((chip) => chip.label), ['Send just a city: Denver', 'Change the city to Paris', 'Ask a model instead →']);
  assert.equal(chips[2].lab, labFor('generate').mode);
  assert.equal(chips.filter((chip) => chip.lab).length, 1);
  // Any other answer offers no such chip.
  assert.equal(callChanges(getCallExample('plain-english'), denverRun()).some((chip) => chip.lab), false);
  // It is a real link, so it opens in a new tab like any other.
  assert.match(read('components/CallWorkbench.js'), /href: change\.lab \? `\/\?mode=\$\{queryForMode\(change\.lab\)\}` : null,/);
  // A failed lookup offers no chips: the thing to do is send it again.
  for (const response of [UPSTREAM, NO_KEY, HTML_500, noResponse(900)]) {
    assert.deepEqual(callChanges(getCallExample('denver'), denverRun(response)), []);
  }
  assert.match(read('components/CallWorkbench.js'), /\{finished && !failed && \(\s*<ChangeSomething/);
  assert.deepEqual(callChanges(null, denverRun()), []);
  assert.deepEqual(callChanges(getCallExample('denver'), null), []);
});

test('the lab sends real requests, checks nothing itself, and never asks the browser cache', () => {
  const source = read('components/CallWorkbench.js');
  assert.match(source, /await fetch\(url, \{\s*method: 'GET',\s*cache: 'no-store',/);
  assert.match(source, /await sendOnce\(started\.url, controller\.signal\)/);
  // Saying no is the API's job: the lab imports none of its rules.
  assert.doesNotMatch(source, /callApi|ORDER_ID_PATTERN|validate/);
  assert.doesNotMatch(read('lib/callLab.js'), /from '\.\/callApi\.js'|from '\.\/weather\.js'/);
  // No model anywhere in the lab.
  assert.doesNotMatch(source, /\/api\/chat|\/api\/agent|\/api\/evaluate|\/api\/code/);
  // One h1 in every state comes from the shared template.
  assert.match(source, /<LabIntro labId="call" \/>/);
  assert.match(source, /<LabIntro labId="call" compact \/>/);
  assert.match(source, /<ExampleHead title=\{example\.title\} blurb=\{example\.blurb\} \/>/);
  assert.doesNotMatch(source, /<h1\b/);
  assert.match(source, /role="tabpanel"/);
  assert.match(source, /id="mode-panel-call"/);
});

test('no Call copy shouts or names a game of chance, and its new terms are the approved three', () => {
  const sources = [read('lib/callLab.js'), read('components/CallWorkbench.js'), read('lib/callApi.js')]
    .map((source) => source.replace(/^\s*(\/\/|\*|\/\*|\{\/\*).*$/gm, ''));
  for (const source of sources) {
    const strings = [...source.matchAll(/'([^'\n]*)'|`([^`]*)`|>([^<>{}\n]+)</g)].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
    for (const text of strings) {
      if (!/\s/.test(text.trim())) continue;
      assert.equal(/!(?!=)/.test(text), false, text);
      assert.equal(CHANCE_GAME_WORDS.test(text), false, text);
      assert.equal(/\b(endpoint|payload|query string|parameter|HTTP|schema)\b/.test(text) && !/unknown_parameter/.test(text), false, text);
    }
  }
  const card = labFor('call');
  assert.match(`${card.lesson} ${card.youSend} ${card.comesBack}`, /API call/);
  assert.match(`${card.lesson} ${card.youSend} ${card.comesBack}`, /request/i);
});

test('the Call styles are imported, keep type at the scale, and stack on a phone', () => {
  const globals = read('styles/globals.css');
  assert.match(globals, /@import '\.\/tools\.css';\s*@import '\.\/call\.css';/);
  const css = read('styles/call.css');
  // Every size comes from the scale; nothing readable is under --fs-xs.
  const sizes = [...css.matchAll(/font-size: ([^;]+);/g)].map((match) => match[1]);
  assert.ok(sizes.length > 0);
  for (const size of sizes) assert.match(size, /^var\(--fs-(xs|sm|md|lg)\)$/);
  // The two panes, and the two responses of "Ask twice", stack on a phone.
  assert.match(css, /@media \(max-width: 760px\) \{\s*\.call-panes,\s*\.call-panes\.is-twice \.call-back \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  // Tapping the blank on a phone must not zoom the page.
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?\.call-blank \{\s*font-size: var\(--fs-md\);/);
});
