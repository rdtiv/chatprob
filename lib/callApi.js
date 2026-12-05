// The two public routes behind the Call lab:
//   GET /api/call/weather?city=Denver   live weather, through lib/weather.js
//   GET /api/call/order?id=ORD-7712     one made-up order from lib/agentData.js
//
// No model is involved in either. They are the only routes in this app that
// anyone can reach with a plain link, and the weather one spends a real
// third-party quota, so every rule lives here as plain functions with the
// clock, the lookup and the caller's address passed in. The route files in
// pages/api/call are thin adapters around `handleWeather` and `handleOrder`.
//
// Every response has one of two shapes:
//   { ok: true,  data: { ... } }
//   { ok: false, error: { code, message } }
// Every message below is a fixed sentence written here. Nothing that came
// back from the weather provider (its error text, its address, the key) and
// no stack trace is ever copied into a response.

import { lookupWeather } from './weather.js';
import { ORDER_ID_PATTERN, findAgentOrder } from './agentData.js';

export const CITY_MIN_LENGTH = 2;
export const CITY_MAX_LENGTH = 60;
export const CITY_MAX_WORDS = 5;
// A value longer than this is refused before any other work is done on it.
const RAW_VALUE_MAX = 200;

export const WEATHER_CACHE_MS = 10 * 60 * 1000;
export const WEATHER_CACHE_MAX = 500;

// ABUSE LIMITS:
// These in-process counters backstop the Vercel WAF edge rules defined in
// lib/rateLimit.js (which enforce the same burst and 10-minute sustained
// windows before serverless functions run). Inside a single Node process (or
// local dev), they still throttle bursts, 10-minute sustained loops, and total
// outbound weather lookups per minute.
export const RATE_LIMIT = 30;
export const RATE_WINDOW_MS = 60 * 1000;
export const RATE_SUSTAINED_LIMIT = 120;
export const RATE_SUSTAINED_WINDOW_MS = 10 * 60 * 1000;
export const RATE_MAX_ADDRESSES = 5000;
// However many addresses ask, one instance makes at most this many real
// weather lookups a minute. Cached answers do not count.
export const UPSTREAM_LIMIT = 60;

export const WEATHER_CACHE_CONTROL = 'public, s-maxage=600, stale-while-revalidate=60';

// What a shared cache in front of us may do with a weather answer that has
// `remainingMs` left in our own cache. A fresh answer gets the full ten
// minutes; an answer we have already held for nine gets one, so a reading is
// never passed on as fresh for longer than we would keep it ourselves.
export function weatherCacheControl(remainingMs = WEATHER_CACHE_MS) {
  const seconds = Math.max(1, Math.min(WEATHER_CACHE_MS / 1000, Math.ceil(remainingMs / 1000)));
  return `public, s-maxage=${seconds}, stale-while-revalidate=60`;
}
// Orders are fixed data that ships with the code: let caches keep them.
export const ORDER_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400';
const NO_STORE = 'no-store';

export const CALL_MESSAGES = Object.freeze({
  method_not_allowed: 'This API only answers GET requests.',
  body_not_allowed: 'This API takes its blanks in the address. Send no request body.',
  rate_limited: 'Too many requests from this address. Wait a moment and try again.',
  busy: 'This API is busy. Wait a moment and try again.',
  server_error: 'Something went wrong on our server. Try again.',

  unknown_city_parameter: 'This API has one blank, city, and accepts nothing else in the address.',
  missing_city: 'Fill in the city blank, for example ?city=Denver.',
  repeated_city: 'Send one city, not several.',
  city_length: `A city name is ${CITY_MIN_LENGTH} to ${CITY_MAX_LENGTH} characters long.`,
  city_characters: 'A city name is made of letters, spaces, periods, apostrophes and hyphens, with at most one comma.',
  city_not_question: 'This API needs a city name, not a question or a sentence.',
  city_too_many_words: `This API needs a city name of ${CITY_MAX_WORDS} words or fewer, not a sentence.`,
  city_not_address: 'This API needs a city name, not a web address.',
  city_not_number: 'This API needs a city name, not a number.',
  city_not_found: 'No city by that name was found.',
  weather_failed: 'Our server could not get an answer from the weather service. Try again in a moment.',
  weather_not_configured: 'Our server is missing the key it needs to reach the weather service, so nothing was looked up. This is a setup problem on our side, not something you did.',

  unknown_order_parameter: 'This API has one blank, id, and accepts nothing else in the address.',
  missing_id: 'Fill in the id blank, for example ?id=ORD-7712.',
  repeated_id: 'Send one order id, not several.',
  invalid_id: 'An order id looks like ORD-7712: ORD, a hyphen, then four digits.',
  order_not_found: 'No order has that id.',
});

function reject(status, code, messageKey = code) {
  return { ok: false, status, code, message: CALL_MESSAGES[messageKey] };
}

// Control and formatting characters, including the ones that reorder text or
// hide inside it. Checked on the raw value, before anything is trimmed.
const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/u;
const QUESTION_MARKS = /[?？¿؟]/u;
const WEB_ADDRESS = /:\/\/|^www\.|[/\\@]|\.(?:com|net|org|io|dev|app)\b/i;
const NOT_A_LETTER_AT_ALL = /^[\p{N}\s.,'’-]+$/u;
// One run of name characters, or two joined by a single comma ("Paris, Texas").
const NAME_RUN = "[\\p{L}\\p{M} .'’-]+";
const CITY_SHAPE = new RegExp(`^${NAME_RUN}(?:,${NAME_RUN})?$`, 'u');

// The one blank of the weather route. `raw` is whatever the query string
// parser produced: undefined, a string, or an array for a repeated blank.
// Returns { ok: true, city, key } where `key` is the form the cache uses.
export function validateCity(raw) {
  if (raw === undefined || raw === null) return reject(400, 'missing_city');
  if (Array.isArray(raw)) return reject(400, 'repeated_city');
  if (typeof raw !== 'string') return reject(400, 'invalid_city', 'city_characters');
  if (raw.length > RAW_VALUE_MAX) return reject(400, 'invalid_city', 'city_length');
  if (CONTROL_CHARS.test(raw)) return reject(400, 'invalid_city', 'city_characters');

  const city = raw.normalize('NFC').trim().replace(/ {2,}/g, ' ');
  if (city === '') return reject(400, 'missing_city');
  if (WEB_ADDRESS.test(city)) return reject(400, 'not_a_city', 'city_not_address');
  if (QUESTION_MARKS.test(city)) return reject(400, 'not_a_city', 'city_not_question');
  // A long real place name lands here too, so the message states the rule
  // and does not call it a question.
  if (city.split(/\s+/).length > CITY_MAX_WORDS) return reject(400, 'not_a_city', 'city_too_many_words');
  const length = Array.from(city).length;
  if (length < CITY_MIN_LENGTH || length > CITY_MAX_LENGTH) {
    return reject(400, 'invalid_city', 'city_length');
  }
  if (NOT_A_LETTER_AT_ALL.test(city) && /\p{N}/u.test(city)) {
    return reject(400, 'not_a_city', 'city_not_number');
  }
  if (!CITY_SHAPE.test(city) || !/\p{L}/u.test(city)) {
    return reject(400, 'invalid_city', 'city_characters');
  }
  return { ok: true, city, key: city.toLowerCase() };
}

// The one blank of the order route. The id has to be exact: no trimming, no
// lower case, nothing around it.
export function validateOrderId(raw) {
  if (raw === undefined || raw === null || raw === '') return reject(400, 'missing_id');
  if (Array.isArray(raw)) return reject(400, 'repeated_id');
  if (typeof raw !== 'string' || raw.length > RAW_VALUE_MAX || !ORDER_ID_PATTERN.test(raw)) {
    return reject(400, 'invalid_id');
  }
  return { ok: true, id: raw };
}

// What the order route shows of an order: what was ordered, where it is
// going and where it stands. The account behind it, the prices and the
// free-text tracking note stay with the Agent lab's tools.
export function publicOrder(order) {
  return {
    order_id: order.orderId,
    status: order.status,
    order_date: order.orderDate,
    ship_date: order.shipDate,
    delivered_date: order.deliveredDate,
    carrier: order.carrier,
    destination_city: order.destinationCity,
    items: order.items.map((item) => ({ part_id: item.partId, name: item.partName, qty: item.qty })),
  };
}

// What the weather route shows of a lookup: the same fixed fields every
// time, each one a short string or a number, or null when the provider left
// it out. The provider's answer never passes through unchecked.
const text = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 80) : null);
const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// The fields that say something about the weather itself.
const OBSERVATIONS = ['condition', 'temp_f', 'temp_c', 'feels_like_f', 'wind_mph', 'humidity'];
export function hasObservation(weather) {
  return OBSERVATIONS.some((field) => weather?.[field] !== null && weather?.[field] !== undefined);
}

export function publicWeather(weather) {
  return {
    location: text(weather?.location),
    region: text(weather?.region),
    country: text(weather?.country),
    local_time: text(weather?.local_time),
    last_updated: text(weather?.last_updated),
    condition: text(weather?.condition),
    temp_f: number(weather?.temp_f),
    temp_c: number(weather?.temp_c),
    feels_like_f: number(weather?.feels_like_f),
    wind_mph: number(weather?.wind_mph),
    humidity: number(weather?.humidity),
  };
}

// A fixed-window counter per key, bounded in size. See ABUSE LIMITS above
// for what this can and cannot do.
export function createRateLimiter({
  limit = RATE_LIMIT,
  windowMs = RATE_WINDOW_MS,
  maxKeys = RATE_MAX_ADDRESSES,
  now = Date.now,
} = {}) {
  const windows = new Map();
  // Windows sit in the order they were opened, so the first is always the
  // one that ends soonest. Dropping it keeps the table bounded without
  // walking the whole table for a caller we have not seen before.
  const makeRoom = () => {
    while (windows.size >= maxKeys) windows.delete(windows.keys().next().value);
  };
  const take = (key) => {
    const time = now();
    let entry = windows.get(key);
    if (!entry || entry.resetAt <= time) {
      if (entry) windows.delete(key);
      else if (windows.size >= maxKeys) makeRoom();
      entry = { count: 0, resetAt: time + windowMs };
      windows.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > limit) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - time) / 1000)) };
    }
    return { ok: true };
  };
  take.size = () => windows.size;
  return take;
}

// Answers kept for a while, oldest dropped first once the cache is full.
export function createCache({ ttlMs = WEATHER_CACHE_MS, max = WEATHER_CACHE_MAX, now = Date.now } = {}) {
  const entries = new Map();
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key, value) {
      entries.delete(key);
      while (entries.size >= max) entries.delete(entries.keys().next().value);
      entries.set(key, { value, expiresAt: now() + ttlMs });
    },
    size: () => entries.size,
  };
}

function respond(status, body, extraHeaders = {}) {
  return {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': NO_STORE,
      ...extraHeaders,
    },
    body,
  };
}

function fail(status, code, messageKey = code, extraHeaders = {}) {
  return respond(status, { ok: false, error: { code, message: CALL_MESSAGES[messageKey] } }, extraHeaders);
}

function failFrom(rejection) {
  return respond(rejection.status, { ok: false, error: { code: rejection.code, message: rejection.message } });
}

function hasBody(headers) {
  const length = headers?.['content-length'];
  if (length !== undefined && String(length).trim() !== '' && Number(length) !== 0) return true;
  return headers?.['transfer-encoding'] !== undefined;
}

// The checks both routes share, in the order they run. Returns a response
// to send, or null when the request may go on.
function gate({ method, headers, address }, burstLimiter, sustainedLimiter) {
  if (method !== 'GET') return fail(405, 'method_not_allowed', 'method_not_allowed', { Allow: 'GET' });
  const key = address || 'unknown';
  const burst = burstLimiter(key);
  if (!burst.ok) {
    return fail(429, 'rate_limited', 'rate_limited', { 'Retry-After': String(burst.retryAfter) });
  }
  if (sustainedLimiter) {
    const sustained = sustainedLimiter(key);
    if (!sustained.ok) {
      return fail(429, 'rate_limited', 'rate_limited', { 'Retry-After': String(sustained.retryAfter) });
    }
  }
  if (hasBody(headers)) return fail(400, 'body_not_allowed');
  return null;
}

// The rule is "one blank and nothing else", applied to the query as the
// framework parsed it. A name the framework itself drops before we see it
// cannot be refused here.
function unknownParameter(query, allowed) {
  return Object.keys(query || {}).some((name) => name !== allowed);
}

// Only a blank the caller actually sent, never one inherited from elsewhere.
function blank(query, name) {
  return query && Object.hasOwn(query, name) ? query[name] : undefined;
}

// One set of routes with its own cache and counters. The app makes one for
// the life of the server process; a test makes a fresh one with a fake clock
// and a fake fetch.
export function createCallApi({
  now = Date.now,
  fetchImpl,
  apiKey = () => process.env.WEATHER_API_KEY,
  lookup = lookupWeather,
  findOrder = findAgentOrder,
  rateLimit = RATE_LIMIT,
  rateWindowMs = RATE_WINDOW_MS,
  sustainedLimit = RATE_SUSTAINED_LIMIT,
  sustainedWindowMs = RATE_SUSTAINED_WINDOW_MS,
  rateMaxAddresses = RATE_MAX_ADDRESSES,
  upstreamLimit = UPSTREAM_LIMIT,
  cacheMs = WEATHER_CACHE_MS,
  cacheMax = WEATHER_CACHE_MAX,
} = {}) {
  const limiterOptions = { limit: rateLimit, windowMs: rateWindowMs, maxKeys: rateMaxAddresses, now };
  const sustainedOptions = {
    limit: Math.max(sustainedLimit, rateLimit),
    windowMs: sustainedWindowMs,
    maxKeys: rateMaxAddresses,
    now,
  };
  const weatherLimiter = createRateLimiter(limiterOptions);
  const weatherSustained = createRateLimiter(sustainedOptions);
  const orderLimiter = createRateLimiter(limiterOptions);
  const orderSustained = createRateLimiter(sustainedOptions);
  const upstreamBudget = createRateLimiter({ limit: upstreamLimit, windowMs: rateWindowMs, maxKeys: 1, now });
  const cache = createCache({ ttlMs: cacheMs, max: cacheMax, now });
  // Two requests for the same city at the same moment share one lookup.
  // Each entry counts who is still waiting for it, so the call to the
  // weather service is dropped once every caller has gone away.
  const inFlight = new Map();

  function waitFor(entry, key, signal) {
    entry.waiters += 1;
    if (!signal) return entry.promise;
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      entry.waiters -= 1;
      if (entry.waiters > 0) return;
      // Nobody is waiting: stop the outbound call, and let the next request
      // for this city start a lookup of its own.
      if (inFlight.get(key) === entry) inFlight.delete(key);
      entry.controller.abort();
    };
    if (signal.aborted) leave();
    else signal.addEventListener('abort', leave, { once: true });
    return entry.promise.finally(() => signal.removeEventListener('abort', leave));
  }

  const found = (weather, expiresAt) => respond(
    200,
    { ok: true, data: weather },
    { 'Cache-Control': weatherCacheControl(expiresAt - now()) },
  );

  async function lookUpCity(city, key, signal) {
    const result = await lookup(city, { fetchImpl, apiKey: apiKey(), signal });
    if (result.ok) {
      const weather = publicWeather(result.weather);
      // An answer with no place name in it, or a place and no reading at
      // all, is not weather. Say the lookup failed, and keep nothing, so
      // the next request asks again.
      if (weather.location === null || !hasObservation(weather)) {
        return fail(502, 'upstream_failed', 'weather_failed');
      }
      const expiresAt = now() + cacheMs;
      cache.set(key, { found: true, weather, expiresAt });
      return found(weather, expiresAt);
    }
    if (result.kind === 'not-found') {
      cache.set(key, { found: false });
      return fail(404, 'not_found', 'city_not_found');
    }
    if (result.kind === 'no-key') return fail(503, 'not_configured', 'weather_not_configured');
    // Our own check let it through but the lookup's did not: still the
    // caller's input, and still nothing was called.
    if (result.kind === 'invalid') return fail(400, 'invalid_city', 'city_characters');
    return fail(502, 'upstream_failed', 'weather_failed');
  }

  async function handleWeather(request) {
    try {
      const stopped = gate(request, weatherLimiter, weatherSustained);
      if (stopped) return stopped;
      if (unknownParameter(request.query, 'city')) return fail(400, 'unknown_parameter', 'unknown_city_parameter');
      const checked = validateCity(blank(request.query, 'city'));
      if (!checked.ok) return failFrom(checked);

      const cached = cache.get(checked.key);
      if (cached) {
        return cached.found ? found(cached.weather, cached.expiresAt) : fail(404, 'not_found', 'city_not_found');
      }

      let entry = inFlight.get(checked.key);
      if (!entry) {
        // A missing key is known without spending anything.
        if (!apiKey()) return fail(503, 'not_configured', 'weather_not_configured');
        // A caller who has already gone is not worth a lookup.
        if (request.signal?.aborted) return fail(502, 'upstream_failed', 'weather_failed');
        const budget = upstreamBudget('weather');
        if (!budget.ok) return fail(429, 'busy', 'busy', { 'Retry-After': String(budget.retryAfter) });
        const started = { controller: new AbortController(), waiters: 0, promise: null };
        started.promise = lookUpCity(checked.city, checked.key, started.controller.signal).finally(() => {
          if (inFlight.get(checked.key) === started) inFlight.delete(checked.key);
        });
        inFlight.set(checked.key, started);
        entry = started;
      }
      return await waitFor(entry, checked.key, request.signal);
    } catch {
      return fail(500, 'server_error');
    }
  }

  async function handleOrder(request) {
    try {
      const stopped = gate(request, orderLimiter, orderSustained);
      if (stopped) return stopped;
      if (unknownParameter(request.query, 'id')) return fail(400, 'unknown_parameter', 'unknown_order_parameter');
      const checked = validateOrderId(blank(request.query, 'id'));
      if (!checked.ok) return failFrom(checked);
      const order = findOrder(checked.id);
      if (!order) return fail(404, 'not_found', 'order_not_found');
      return respond(200, { ok: true, data: publicOrder(order) }, { 'Cache-Control': ORDER_CACHE_CONTROL });
    } catch {
      return fail(500, 'server_error');
    }
  }

  return { handleWeather, handleOrder };
}

// --- The adapter for pages/api ---------------------------------------------

// The caller's address. On Vercel (`process.env.VERCEL` set), the edge proxy
// overwrites `x-vercel-forwarded-for` so callers cannot spoof it. Outside
// Vercel, forwarded headers are only trustworthy behind a reverse proxy.
export function callerAddress(req, { trustVercelHeader = typeof process !== 'undefined' && Boolean(process.env?.VERCEL) } = {}) {
  if (trustVercelHeader) {
    const vercel = req?.headers?.['x-vercel-forwarded-for'];
    const vercelFirst = String(Array.isArray(vercel) ? vercel[0] : vercel ?? '').split(',')[0].trim();
    if (vercelFirst) return vercelFirst.slice(0, 64);
  }
  const forwarded = req?.headers?.['x-forwarded-for'];
  const first = String(Array.isArray(forwarded) ? forwarded[0] : forwarded ?? '').split(',')[0].trim();
  return (first || req?.socket?.remoteAddress || 'unknown').slice(0, 64);
}

// A signal that fires when the visitor goes away before the response was
// sent, so a lookup nobody is waiting for can be stopped. It fires only when
// the runtime reports the disconnect by closing the response: a local server
// does, and a serverless host may let the function run on instead. The
// lookup's own time limit is the backstop.
export function disconnectSignal(res) {
  const controller = new AbortController();
  res?.on?.('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}

export function toCallRequest(req, res) {
  return {
    method: req.method,
    query: req.query,
    headers: req.headers,
    address: callerAddress(req),
    signal: res ? disconnectSignal(res) : null,
  };
}

export function sendCallResponse(res, result) {
  // The visitor has gone, or something already answered: there is nobody to
  // write to, and writing would only raise an error.
  if (res.destroyed || res.writableEnded || res.headersSent) return;
  for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value);
  res.statusCode = result.status;
  res.end(JSON.stringify(result.body));
}

// One instance for the life of this server process.
let shared = null;
export function sharedCallApi() {
  if (!shared) shared = createCallApi();
  return shared;
}
