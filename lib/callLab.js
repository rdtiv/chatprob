// The Call lab: one request to one of our two public routes, and what came
// back. No model is involved anywhere in this file. Everything the screen
// says about a run is worked out here from the real response, so it can be
// tested without a browser.

import { placeMismatch, placeName } from './place.js';

export { placeMismatch, placeName };

// Bounds what can be typed, not what the API accepts: the API does its own
// checking, and the lab shows whatever it says.
export const CALL_VALUE_MAX = 120;

export const CALL_APIS = {
  weather: {
    id: 'weather',
    path: '/api/call/weather',
    param: 'city',
    blankLabel: 'City',
    asksFor: 'the weather right now',
    accepts: 'a city',
  },
  order: {
    id: 'order',
    path: '/api/call/order',
    param: 'id',
    blankLabel: 'Order id',
    asksFor: 'one order',
    accepts: 'an order id',
  },
};

// The address every request in this lab starts with.
export const CALL_BASE = '/api/call';

export const UMBRELLA_QUESTION = 'Do I need an umbrella?';
// A name the weather service has no place for. It matches loosely (ask for
// "Gotham" and it answers with Gotham Bridge), so this was checked against
// the live service; the lab shows whatever really comes back either way.
export const UNREAL_CITY = 'Mordor';
export const MISSING_ORDER_ID = 'ORD-0000';

export const CALL_EXAMPLES = [
  {
    id: 'denver',
    title: 'Get Denver’s weather',
    blurb: 'Fill in one blank, the city, and read what comes back.',
    api: 'weather',
    value: 'Denver',
    times: 1,
  },
  {
    id: 'twice',
    title: 'Ask twice',
    blurb: 'Send the same order lookup two times.',
    api: 'order',
    value: 'ORD-7712',
    times: 2,
  },
  {
    id: 'not-real',
    title: 'Ask for a city that isn’t real',
    blurb: 'See what “no” looks like from a program.',
    api: 'weather',
    value: UNREAL_CITY,
    times: 1,
  },
  {
    id: 'plain-english',
    title: 'Ask in plain English',
    blurb: `Type “${UMBRELLA_QUESTION}”`,
    api: 'weather',
    value: UMBRELLA_QUESTION,
    times: 1,
  },
];

export function getCallExample(id) {
  return CALL_EXAMPLES.find((example) => example.id === id) ?? null;
}

// The address a request goes to, exactly as the browser sends it: the blank
// is encoded, so a space becomes "+" and a question mark becomes "%3F".
export function callUrl(apiId, value) {
  const api = CALL_APIS[apiId];
  return `${api.path}?${new URLSearchParams({ [api.param]: value })}`;
}

// The three parts of the request, in plain words, for the legend under it.
export function requestParts(apiId, value) {
  const api = CALL_APIS[apiId];
  return [
    { id: 'where', label: 'Where it goes', code: CALL_BASE, text: 'our server’s API' },
    { id: 'what', label: 'What you are asking for', code: `/${api.id}`, text: api.asksFor },
    { id: 'blank', label: 'The blank you filled in', code: `${api.param}=${value}`, text: null },
  ];
}

// --- One response ----------------------------------------------------------

// What the browser got back for one request. `raw` is the body text exactly
// as it arrived; `body` is that text read as JSON, or null when it is not in
// the shape this API promises.
export function readResponse({ status, raw, ms, retryAfter = null }) {
  let body = null;
  try {
    const parsed = JSON.parse(raw);
    const isData = parsed?.ok === true && parsed.data && typeof parsed.data === 'object';
    const isError = parsed?.ok === false && typeof parsed.error?.code === 'string' && typeof parsed.error?.message === 'string';
    if (isData || isError) body = parsed;
  } catch {
    body = null;
  }
  const result = { status, raw, ms: Math.max(0, Math.round(ms)), body };
  if (retryAfter != null && retryAfter !== '') result.retryAfter = retryAfter;
  return result;
}

// A request that never got an answer at all.
export function noResponse(ms) {
  return { status: null, raw: '', ms: Math.max(0, Math.round(ms)), body: null };
}

// What kind of answer this was:
//   found     the data that was asked for
//   not-found an honest "no such thing"
//   rejected  the request did not fit the form
//   limited   too many requests; wait
//   failed    our server could not get an answer, or none arrived
export function responseKind(response) {
  if (!response || response.status == null) return 'failed';
  if (response.status === 429) return 'limited';
  if (!response.body) return 'failed';
  if (response.status === 200 && response.body.ok === true) return 'found';
  if (response.body.ok !== false) return 'failed';
  if (response.status === 404) return 'not-found';
  if (response.status === 400 || response.status === 405) return 'rejected';
  return 'failed';
}

const REJECTED_BECAUSE = {
  not_a_city: 'this API needs a city',
  missing_city: 'the city blank is empty',
  repeated_city: 'this API takes one city',
  invalid_city: 'that is not a city name',
  missing_id: 'the id blank is empty',
  repeated_id: 'this API takes one order id',
  invalid_id: 'that is not an order id',
  unknown_parameter: 'this API has one blank',
  body_not_allowed: 'this API takes no body',
  method_not_allowed: 'this API only answers GET',
};

// The status as a plain sentence, with the code beside it:
// "Found · 200", "Not found · 404", "Rejected: this API needs a city · 400".
export function statusLine(response) {
  const kind = responseKind(response);
  const code = response?.status == null ? 'no response' : String(response.status);
  let words;
  if (kind === 'found') words = 'Found';
  else if (kind === 'not-found') words = 'Not found';
  else if (kind === 'limited') words = 'Too many requests';
  else if (kind === 'rejected') {
    const because = REJECTED_BECAUSE[response.body.error.code];
    words = because ? `Rejected: ${because}` : 'Rejected';
  } else words = 'The lookup failed';
  return { kind, words, code, text: `${words} · ${code}` };
}

export function formatMs(ms) {
  return `${Math.max(0, Math.round(ms))} ms`;
}

const show = (value, unit = '') => (value === null || value === undefined || value === '' ? null : `${value}${unit}`);
const titleCase = (text) => String(text).replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

// The data of a found response as labeled rows: the plain-word table the
// learner reads first. A field the API left empty is left out, never guessed.
export function dataRows(apiId, data) {
  if (!data || typeof data !== 'object') return [];
  let rows;
  if (apiId === 'weather') {
    const place = placeName(data);
    const temperature = show(data.temp_f, ' °F');
    const celsius = show(data.temp_c, ' °C');
    rows = [
      ['Place', place || null],
      ['Conditions', show(data.condition)],
      ['Temperature', temperature && celsius ? `${temperature} (${celsius})` : temperature ?? celsius],
      ['Feels like', show(data.feels_like_f, ' °F')],
      ['Wind', show(data.wind_mph, ' mph')],
      ['Humidity', show(data.humidity, '%')],
      ['Local time', show(data.local_time)],
      ['Updated', show(data.last_updated)],
    ];
  } else {
    const items = Array.isArray(data.items)
      ? data.items.map((item) => `${item.qty} × ${item.name}`).join('; ')
      : null;
    rows = [
      ['Order', show(data.order_id)],
      ['Status', data.status ? titleCase(data.status) : null],
      ['Ordered', show(data.order_date)],
      ['Shipped', show(data.ship_date)],
      ['Delivered', show(data.delivered_date)],
      ['Carrier', show(data.carrier)],
      ['Going to', show(data.destination_city)],
      ['Items', items || null],
    ];
  }
  return rows.filter(([, value]) => value !== null).map(([label, value]) => ({ label, value }));
}

// The body as a reader sees it behind "See the raw data": the JSON that
// arrived, indented.
// Only a body in the shape our API promises is shown. Anything else (an
// error page, a half-sent answer) is not this API talking, and is not put
// on the screen.
export function prettyRaw(response) {
  if (!response?.body) return '';
  return JSON.stringify(response.body, null, 2);
}

// When the weather service answered for a place other than the one asked
// for, say so instead of letting it pass as what was asked.
export function matchedNote(apiId, value, response) {
  if (apiId !== 'weather' || responseKind(response) !== 'found') return null;
  const got = placeMismatch(value, response.body.data);
  if (!got) return null;
  return `You asked for “${String(value).trim()}”. The weather service matched that to ${got}.`;
}

export const JSON_NOTE = 'The same response as the API sent it, spread over lines so it is easier to read. It is written in JSON, the format programs use to pass data.';
export const LIVE_WEATHER_NOTE = 'Live reading from a real weather service (WeatherAPI). Repeated lookups for the same city may come from our 10-minute cache.';
export const MADE_UP_NOTE = 'This order is made up for the lab. No real customer or shipment is behind it.';
export const RAW_LABEL = 'See the raw data';
export const RAW_HIDE_LABEL = 'Hide the raw data';

// The words on the toggle. "Data" only when data is what came back: a no, a
// refusal, or a failure is a response, and is called one.
export function rawLabels(response) {
  return responseKind(response) === 'found'
    ? { show: RAW_LABEL, hide: RAW_HIDE_LABEL }
    : { show: 'See the raw response', hide: 'Hide the raw response' };
}
export const WAITING_LINE = 'Nothing yet. Send the request and the response lands here.';
export const SAME_LINE = 'The same answer both times. No variation, no odds.';

// What the response pane says under the data, in one line.
export function responseNote(apiId, response) {
  const kind = responseKind(response);
  if (kind === 'found') {
    return apiId === 'weather'
      ? 'Labeled data. No greeting, no opinion, no advice about an umbrella.'
      : 'Labeled data. No greeting, no opinion, no apology for the wait.';
  }
  if (kind === 'not-found') {
    return apiId === 'weather'
      ? 'A plain no. No apology, no suggestion, no made-up weather.'
      : 'A plain no. No apology, no suggestion, no made-up order.';
  }
  if (kind === 'rejected') return 'The request did not fit, so nothing was looked up.';
  if (kind === 'limited') return 'This API counts requests and turns some away when there are too many. Wait a moment and send it again.';
  return null;
}

// Why a failed lookup failed, in words the lab can stand behind. The
// sentence from our own API is used when there is one; it never carries
// anything from the weather service.
export function failureText(response) {
  if (response?.status == null) {
    return 'The lookup failed. The request did not reach our server, so nothing came back. Check your connection and send it again.';
  }
  const said = response.body?.ok === false ? response.body.error.message : null;
  return said
    ? `The lookup failed. ${said}`
    : 'The lookup failed. Our server did not send back an answer this lab can read. Send it again.';
}

// --- One run: one request, or the same request twice ------------------------

export function startRun({ api, value, times = 1, exampleId = null }) {
  return {
    status: 'running',
    api,
    value,
    times,
    exampleId,
    url: callUrl(api, value),
    responses: [],
  };
}

export function addResponse(run, response) {
  if (!run || run.status !== 'running') return run;
  const responses = [...run.responses, response];
  return { ...run, responses, status: responses.length >= run.times ? 'done' : 'running' };
}

// True when a run got at least one answer that could not be used. Then the
// lab says the lookup failed and shows no readout built on it.
export function runFailed(run) {
  return run?.status === 'done' && run.responses.some((response) => responseKind(response) === 'failed');
}

// For a request sent twice: were the two answers the same, byte for byte?
export function compareResponses(run) {
  if (run?.status !== 'done' || run.responses.length < 2) return null;
  const [first, second] = run.responses;
  if (responseKind(first) === 'failed' || responseKind(second) === 'failed') return null;
  const same = first.status === second.status && first.raw === second.raw;
  return same
    ? { same: true, title: 'Identical', text: SAME_LINE }
    : {
      same: false,
      title: 'Not identical',
      text: 'The two responses differ. Open the raw form under each one to see where.',
    };
}

// The three things to take away, once a run has an answer. The first words
// of each never change; the rest says what this run really did. A request
// sent twice can get two different kinds of answer (the second one turned
// away for being one too many), and then both are told.
const PROGRAM_DID = {
  'not-found': 'It looked, found nothing, and said so. It did not guess.',
  rejected: 'It checked the blank against its rules and said no. It did not try to work out what you meant.',
  limited: 'It counted requests, found too many, and said wait.',
};

export function takeaways(run) {
  if (run?.status !== 'done' || runFailed(run)) return [];
  const api = CALL_APIS[run.api];
  const thing = run.api === 'weather' ? 'reading' : 'order';
  const did = (kind) => (kind === 'found' ? `It looked the ${thing} up and passed it along.` : PROGRAM_DID[kind]);
  const kinds = run.responses.map(responseKind);
  const mixed = kinds.some((kind) => kind !== kinds[0]);

  const program = mixed
    ? kinds.map((kind, index) => `${index === 0 ? 'The first time' : 'The second time'}: ${did(kind)}`).join(' ')
    : did(kinds[0]);
  let data;
  if (mixed) data = 'The data and the “no” come in the same shape: a status code and labeled fields, not sentences to interpret.';
  else if (kinds[0] === 'found') data = 'Other software can use it without reading a single sentence.';
  else data = 'Even a “no” is data: a status code and a short reason, in the same shape every time.';

  return [
    { id: 'form', lead: 'You filled in a form.', text: `The API accepts ${api.accepts} and nothing else.` },
    { id: 'program', lead: 'A program answered, not a model.', text: program },
    { id: 'data', lead: 'The answer is data.', text: data },
  ];
}

// The receipt: there is no model, so there are no tokens and no cost to
// show. What is real is the status code and how long the answer took.
export function runReceipt(run) {
  if (run?.status !== 'done') return null;
  const parts = run.responses.map((response) => {
    const code = response.status == null ? 'no response' : `status ${response.status}`;
    return `${code} in ${formatMs(response.ms)}`;
  });
  return {
    model: 'No model involved',
    cost: 'free',
    time: run.responses.length > 1 ? parts.map((part, index) => `${index + 1}: ${part}`).join(', ') : parts[0],
  };
}

// "See the exact request": the literal method and address the browser sent.
export function exactRequestLine(run, origin = '') {
  return `GET ${origin}${run.url}`;
}

// How far one request got. Worked out from the response alone:
//   nowhere  no response: it never reached our server
//   stopped  our server answered without looking anything up (the blank did
//            not fit, too many requests, or the weather key is missing)
//   looked   our server looked the thing up (and found it, or did not, or
//            the weather service let it down)
//   unknown  something answered, but not in a form this lab can read
const STOPPED_CODES = new Set(['rate_limited', 'busy', 'not_configured']);
export function requestReach(response) {
  if (!response || response.status == null) return 'nowhere';
  const kind = responseKind(response);
  if (kind === 'found' || kind === 'not-found') return 'looked';
  if (kind === 'rejected' || kind === 'limited') return 'stopped';
  const code = response.body?.ok === false ? response.body.error.code : null;
  if (code === 'upstream_failed') return 'looked';
  if (STOPPED_CODES.has(code)) return 'stopped';
  return 'unknown';
}

// The note under the exact request. Every sentence in it is about this run:
// what the browser sent, how the address was written, and how far the
// request got. It never says a lookup happened when none did.
export function exactRequestNote(run) {
  const api = CALL_APIS[run.api];
  const twice = run.times > 1;
  const reach = (run.responses ?? []).map(requestReach);
  const arrived = reach.some((item) => item !== 'nowhere');
  const looked = reach.some((item) => item === 'looked');
  const stopped = reach.some((item) => item === 'stopped');

  let first;
  if (arrived) {
    first = twice
      ? 'This is the whole request, and your browser sent it twice.'
      : 'This is the whole request your browser sent.';
  } else {
    first = twice
      ? 'This is the whole request, and your browser tried to send it twice.'
      : 'This is the whole request your browser tried to send.';
  }
  const get = ' GET means “fetch this for me”. It changes nothing on the server.';

  let coded = '';
  if (run.url !== `${api.path}?${api.param}=${run.value}`) {
    coded = run.value.includes(' ')
      ? ' An address cannot hold spaces or some punctuation, so the browser wrote those in code: a space became +.'
      : ' An address cannot hold some characters as they are, so the browser wrote those in code.';
  }

  const lookup = run.api === 'weather'
    ? 'our server asked a weather service on your behalf, with a key that stays on our server. It reuses each city’s answer for about ten minutes.'
    : 'our server answered from a short list of made-up orders. It asked nobody else.';
  const sentence = (text) => ` ${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  let behind = '';
  if (!arrived) {
    behind = ' It did not reach our server, so nothing was looked up.';
  } else if (looked && stopped) {
    behind = `${sentence(`One time, ${lookup}`)} The other time, our server stopped the request before looking anything up.`;
  } else if (looked) {
    behind = sentence(run.api === 'weather' ? `Then ${lookup}` : lookup);
  } else if (stopped) {
    behind = ' Our server stopped the request before looking anything up.';
  }
  return `${first}${get}${coded}${behind}`;
}

// The response on screen belongs to the last request sent. Once the blank
// has been changed without sending, say whose response it is.
export function staleNote(run, value) {
  if (run?.status !== 'done' || value === run.value) return null;
  const name = (text) => (text.trim() ? `“${text.trim()}”` : 'an empty blank');
  return `Still showing the response for ${name(run.value)}. Send the request to see what ${name(value)} gets.`;
}

// How wide the blank has to be, in the width of one typed character. Most
// East Asian characters are drawn two wide.
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;
export function blankWidth(value, min = 6) {
  let width = 0;
  for (const character of String(value)) width += WIDE.test(character) ? 2 : 1;
  return Math.max(width, min) + 1;
}

// --- Now change something ---------------------------------------------------

// Two or three chips for the example that is open. Each changes the blank
// (and nothing else) and sends again; a chip with `lab` opens another lab
// instead. A chip that would send what was just sent is left out.
const CHANGES = {
  paris: { label: 'Change the city to Paris', value: 'Paris' },
  misspell: { label: 'Misspell the city', value: 'Denvr' },
  umbrella: { label: `Ask “${UMBRELLA_QUESTION}”`, value: UMBRELLA_QUESTION },
  denver: { label: 'Send just a city: Denver', value: 'Denver' },
  empty: { label: 'Leave the blank empty', value: '' },
  'missing-order': { label: 'Use an order number that does not exist', value: MISSING_ORDER_ID },
  'other-order': { label: 'Look up order ORD-7820', value: 'ORD-7820' },
  'lower-case': { label: 'Type the id in lower case', value: 'ord-7712' },
  'first-order': { label: 'Back to order ORD-7712', value: 'ORD-7712' },
};

const CHANGE_ORDER = {
  denver: ['paris', 'misspell', 'umbrella', 'denver'],
  twice: ['missing-order', 'other-order', 'lower-case', 'first-order'],
  'not-real': ['paris', 'empty', 'umbrella', 'denver'],
  'plain-english': ['denver', 'paris', 'empty', 'umbrella'],
};

export function callChanges(example, run) {
  // A failed lookup offers nothing to change: the thing to do is send again.
  if (!example || !run || runFailed(run)) return [];
  const first = run.responses[0];
  // A sentence was turned away: the lab that takes sentences is one tap off.
  const askModel = responseKind(first) === 'rejected' && first.body.error.code === 'not_a_city'
    ? [{ id: 'ask-model', label: 'Ask a model instead →', lab: 'llm' }]
    : [];
  return (CHANGE_ORDER[example.id] ?? [])
    .filter((id) => CHANGES[id].value !== run.value)
    .slice(0, 3 - askModel.length)
    .map((id) => ({ id, ...CHANGES[id] }))
    .concat(askModel);
}
