// Port of tirocine's weather.ts (a teaching file) to plain JS with dependency
// injection so tests never touch the network. Five ideas carry over: `fetch`
// is the HTTP call, nothing more; `response.ok` is a check you cannot skip
// because fetch does not throw on a 401 or 404; the timeout is ours to set,
// not whatever undici's 300-second default happens to be; the provider's
// response shape and this app's Weather shape are two different things kept
// deliberately separate; and the location argument came from a language
// model's tool call, so it is untrusted input until normalizeLocation says
// otherwise.

export const WEATHER_TIMEOUT_MS = 10_000;
export const MAX_LOCATION_LENGTH = 120;

export function normalizeLocation(input) {
  if (typeof input !== 'string') {
    throw new Error('get_weather needs a location string');
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new Error('get_weather needs a non-empty location');
  }
  if (trimmed.length > MAX_LOCATION_LENGTH) {
    throw new Error(`get_weather location is too long (${MAX_LOCATION_LENGTH} characters max)`);
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('get_weather location contains control characters');
  }
  return trimmed;
}

const WEATHER_ENDPOINT = 'https://api.weatherapi.com/v1/current.json';

// The call our server makes for a location, as one line a learner can read:
// the method and the address, never the key. Null when getWeather would not
// call the API at all (no key on the server, or a location it refuses).
export function weatherRequestLine(location, { apiKey = process.env.WEATHER_API_KEY } = {}) {
  if (!apiKey) return null;
  let q;
  try {
    q = normalizeLocation(location);
  } catch {
    return null;
  }
  return `GET ${WEATHER_ENDPOINT}?${new URLSearchParams({ q })}`;
}

// One lookup, reported as a fact instead of thrown: the two public Call
// routes map each kind to a status code, and getWeather below turns the same
// facts into the error text a model is handed. `kind` is one of:
//   invalid      the location was refused before any call (message says why)
//   no-key       this server has no key for the weather API; nothing was called
//   unreachable  the call timed out or could not connect
//   not-found    the weather API answered: no place matches that name
//   upstream     the weather API answered with any other error
//   bad-shape    the weather API answered with something we cannot read
// Nothing returned here carries the address that was called or the key.
export const WEATHER_NO_MATCH_CODE = 1006;

export async function lookupWeather(
  location,
  { fetchImpl = fetch, apiKey = process.env.WEATHER_API_KEY, timeoutMs = WEATHER_TIMEOUT_MS, signal = null } = {},
) {
  // Validate before any network call — an untyped tool argument must never
  // become a real HTTP lookup for the literal city "undefined".
  let q;
  try {
    q = normalizeLocation(location);
  } catch (error) {
    return { ok: false, kind: 'invalid', message: error.message };
  }

  if (!apiKey) {
    return { ok: false, kind: 'no-key', q };
  }

  const params = new URLSearchParams({ key: apiKey, q });
  const url = `${WEATHER_ENDPOINT}?${params}`;

  let response;
  try {
    // Stops at the time limit, or sooner when the caller has gone away.
    const timeout = AbortSignal.timeout(timeoutMs);
    response = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (error) {
    // Don't re-throw or chain the original error: an undici cause chain can
    // carry `url`, and `url` carries the API key.
    return { ok: false, kind: 'unreachable', q };
  }

  if (!response.ok) {
    // Never interpolate `url` here — it contains the API key.
    const body = await response.json().catch(() => null);
    const detail = typeof body?.error?.message === 'string' ? body.error.message.slice(0, 200) : '';
    // The weather API says "no such place" with a 400 and its own code.
    const noMatch = response.status === 400 && body?.error?.code === WEATHER_NO_MATCH_CODE;
    return { ok: false, kind: noMatch ? 'not-found' : 'upstream', q, status: response.status, detail };
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    return { ok: false, kind: 'bad-shape', q };
  }
  if (data?.location == null || data?.current == null) {
    return { ok: false, kind: 'bad-shape', q };
  }

  return {
    ok: true,
    q,
    weather: {
      location: data.location.name,
      region: data.location.region,
      country: data.location.country,
      local_time: data.location.localtime,
      last_updated: data.current.last_updated,
      temp_f: data.current.temp_f,
      temp_c: data.current.temp_c,
      condition: data.current.condition?.text,
      wind_mph: data.current.wind_mph,
      humidity: data.current.humidity,
      feels_like_f: data.current.feelslike_f,
    },
  };
}

// The same lookup for the model's tool call: the weather, or an Error whose
// message is safe to hand to the model unedited.
export async function getWeather(location, options = {}) {
  const found = await lookupWeather(location, options);
  if (found.ok) return found.weather;
  switch (found.kind) {
    case 'invalid':
      throw new Error(found.message);
    case 'no-key':
      throw new Error('WEATHER_API_KEY is not set');
    case 'unreachable':
      throw new Error(`Weather lookup for "${found.q}" timed out or could not connect`);
    case 'not-found':
    case 'upstream':
      throw new Error(`Weather API returned ${found.status} for "${found.q}"${found.detail ? `: ${found.detail}` : ''}`);
    default:
      throw new Error(`Weather API sent an unexpected response for "${found.q}"`);
  }
}
