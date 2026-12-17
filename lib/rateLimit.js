// Two-layer guest rate limiting for ChatProb.
//
// Policy lives here as code constants so both layers stay in sync:
//   1. Edge (Vercel Pro WAF): `buildVercelFirewallRules()` generates the exact
//      custom rate-limiting rules enforced before serverless functions run,
//      shared across instances per edge region.
//   2. App (per-instance backstop): `enforceRateLimit(req, res, routeKey)`
//      enforces the same burst + 10-minute sustained windows plus a per-instance
//      global safety cap in local dev, self-hosted Node, and inside each
//      serverless instance.
//
// Pure ES module (no Node-only imports) so browser workbenches can share
// `rateLimitMessage` and `readApiError` for consistent 429 copy whether the
// block came from our route handler or from Vercel's edge firewall.

import { plainRunError } from './toolsLab.js';

export const BURST_WINDOW_SEC = 60;
export const SUSTAINED_WINDOW_SEC = 600; // 10 minutes (Vercel Pro WAF max fixed window)
export const MAX_TRACKED_KEYS = 5000;

// Generous enough for a curious guest (or a small group sharing office/classroom
// Wi-Fi) working through all six labs, while still stopping runaway scripts.
export const RATE_LIMITS = Object.freeze({
  chat: Object.freeze({
    id: 'chat',
    label: 'Generate & Tools',
    path: '/api/chat',
    method: 'POST',
    burst: Object.freeze({ limit: 30, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 120, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 180, windowSec: BURST_WINDOW_SEC }),
  }),
  prompt: Object.freeze({
    id: 'prompt',
    label: 'Prompt',
    path: '/api/prompt',
    method: 'POST',
    burst: Object.freeze({ limit: 15, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 60, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 90, windowSec: BURST_WINDOW_SEC }),
  }),
  evaluate: Object.freeze({
    id: 'evaluate',
    label: 'Decide',
    path: '/api/evaluate',
    method: 'POST',
    burst: Object.freeze({ limit: 30, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 120, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 180, windowSec: BURST_WINDOW_SEC }),
  }),
  agent: Object.freeze({
    id: 'agent',
    label: 'Agent',
    path: '/api/agent',
    method: 'POST',
    burst: Object.freeze({ limit: 15, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 60, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 90, windowSec: BURST_WINDOW_SEC }),
  }),
  code: Object.freeze({
    id: 'code',
    label: 'Analyze',
    path: '/api/code',
    method: 'POST',
    burst: Object.freeze({ limit: 15, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 60, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 60, windowSec: BURST_WINDOW_SEC }),
  }),
  call: Object.freeze({
    id: 'call',
    label: 'Call',
    pathPrefix: '/api/call/',
    method: 'GET',
    burst: Object.freeze({ limit: 30, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 120, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 240, windowSec: BURST_WINDOW_SEC }),
  }),
  table: Object.freeze({
    id: 'table',
    label: 'Analyze table',
    path: '/api/code-table',
    method: 'GET',
    burst: Object.freeze({ limit: 60, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 240, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 300, windowSec: BURST_WINDOW_SEC }),
  }),
  evals: Object.freeze({
    id: 'evals',
    label: 'Evals',
    path: '/api/evals',
    method: 'POST',
    burst: Object.freeze({ limit: 6, windowSec: BURST_WINDOW_SEC }),
    sustained: Object.freeze({ limit: 24, windowSec: SUSTAINED_WINDOW_SEC }),
    global: Object.freeze({ limit: 30, windowSec: BURST_WINDOW_SEC }),
  }),
});

// App-layer upstream call budget for `/api/evals` so a 60-call 10-model rubric
// run weighs proportionally more than a 3-call single-model run while the edge
// WAF continues to enforce per-request caps from RATE_LIMITS.evals.
export const EVALS_CALL_POLICY = Object.freeze({
  id: 'evals-calls',
  label: 'Evals model calls',
  burst: Object.freeze({ limit: 240, windowSec: BURST_WINDOW_SEC }),
  sustained: Object.freeze({ limit: 720, windowSec: SUSTAINED_WINDOW_SEC }),
  global: Object.freeze({ limit: 900, windowSec: BURST_WINDOW_SEC }),
});

// Edge-wide safety net across all `/api/*` paths combined per IP.
export const EDGE_API_BACKSTOP = Object.freeze({
  id: 'api-all',
  label: 'All API routes',
  pathPrefix: '/api/',
  burst: Object.freeze({ limit: 120, windowSec: BURST_WINDOW_SEC }),
});

function firstHeaderValue(value) {
  if (Array.isArray(value)) return firstHeaderValue(value[0]);
  if (typeof value !== 'string') return '';
  return value.split(',')[0].trim();
}

function runningOnVercel() {
  return typeof process !== 'undefined' && Boolean(process.env?.VERCEL);
}

// Extract the caller's IP address. On Vercel (`process.env.VERCEL` set),
// `x-vercel-forwarded-for` is overwritten by the edge proxy so a caller cannot
// spoof it. Outside Vercel we ignore `x-vercel-forwarded-for` and fall back to
// `x-forwarded-for` (only trustworthy behind a reverse proxy) or the socket.
export function clientIp(req, { trustVercelHeader = runningOnVercel() } = {}) {
  const headers = req?.headers || {};
  if (trustVercelHeader) {
    const vercelIp = firstHeaderValue(headers['x-vercel-forwarded-for']);
    if (vercelIp) return vercelIp.slice(0, 64);
  }
  const forwardedIp = firstHeaderValue(headers['x-forwarded-for']);
  if (forwardedIp) return forwardedIp.slice(0, 64);
  const remote = typeof req?.socket?.remoteAddress === 'string' ? req.socket.remoteAddress.trim() : '';
  return (remote || 'unknown').slice(0, 64);
}

// Fixed-window counter per key with bounded memory. Expired entries are cleared
// before evicting live entries so one flood of random keys cannot exhaust RAM.
export function createWindowCounter({
  limit,
  windowMs,
  maxKeys = MAX_TRACKED_KEYS,
  now = Date.now,
}) {
  const entries = new Map();

  function sweepExpired(time) {
    for (const [key, entry] of entries) {
      if (entry.resetAt <= time) entries.delete(key);
    }
  }

  function makeRoom(time) {
    if (entries.size < maxKeys) return;
    sweepExpired(time);
    while (entries.size >= maxKeys) {
      entries.delete(entries.keys().next().value);
    }
  }

  function peek(key, time = now(), units = 1) {
    const cost = Math.max(1, Math.floor(Number(units) || 1));
    const entry = entries.get(key);
    if (!entry || entry.resetAt <= time) {
      const allowed = cost <= limit;
      const resetSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      return {
        allowed,
        limit,
        remaining: allowed ? limit : 0,
        resetSeconds,
        retryAfter: allowed ? 0 : resetSeconds,
      };
    }
    const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - time) / 1000));
    if (entry.count + cost > limit) {
      return {
        allowed: false,
        limit,
        remaining: Math.max(0, limit - entry.count),
        resetSeconds,
        retryAfter: resetSeconds,
      };
    }
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - entry.count),
      resetSeconds,
      retryAfter: 0,
    };
  }

  function increment(key, time = now(), units = 1) {
    const cost = Math.max(1, Math.floor(Number(units) || 1));
    let entry = entries.get(key);
    if (!entry || entry.resetAt <= time) {
      if (entry) entries.delete(key);
      else makeRoom(time);
      entry = { count: 0, resetAt: time + windowMs };
      entries.set(key, entry);
    }
    entry.count += cost;
    const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - time) / 1000));
    return {
      allowed: entry.count <= limit,
      limit,
      remaining: Math.max(0, limit - entry.count),
      resetSeconds,
      retryAfter: entry.count > limit ? resetSeconds : 0,
    };
  }

  return {
    peek,
    increment,
    size: () => entries.size,
    reset: () => entries.clear(),
  };
}

// Combines burst per-IP, sustained per-IP, and global per-instance windows for
// one route. All windows are checked before any counter is incremented so a
// blocked caller does not burn quota on the other windows.
export function createRouteLimiter(policy, { now = Date.now, maxKeys = MAX_TRACKED_KEYS } = {}) {
  const checks = [];
  if (policy.burst) {
    checks.push({
      scope: 'ip',
      window: 'burst',
      counter: createWindowCounter({
        limit: policy.burst.limit,
        windowMs: policy.burst.windowSec * 1000,
        maxKeys,
        now,
      }),
    });
  }
  if (policy.sustained) {
    checks.push({
      scope: 'ip',
      window: 'sustained',
      counter: createWindowCounter({
        limit: policy.sustained.limit,
        windowMs: policy.sustained.windowSec * 1000,
        maxKeys,
        now,
      }),
    });
  }
  if (policy.global) {
    checks.push({
      scope: 'global',
      window: 'global',
      counter: createWindowCounter({
        limit: policy.global.limit,
        windowMs: policy.global.windowSec * 1000,
        maxKeys: 1,
        now,
      }),
    });
  }

  function take(address, units = 1) {
    const time = now();
    const key = (address || 'unknown').slice(0, 64);

    for (const check of checks) {
      const targetKey = check.scope === 'global' ? '__global__' : key;
      const preview = check.counter.peek(targetKey, time, units);
      if (!preview.allowed) {
        return {
          ok: false,
          scope: check.scope,
          window: check.window,
          limit: preview.limit,
          remaining: preview.remaining,
          resetSeconds: preview.resetSeconds,
          retryAfter: preview.retryAfter,
        };
      }
    }

    let reported = null;
    for (const check of checks) {
      const targetKey = check.scope === 'global' ? '__global__' : key;
      const result = check.counter.increment(targetKey, time, units);
      if (check.scope === 'ip') {
        if (!reported || result.remaining < reported.remaining) {
          reported = {
            limit: result.limit,
            remaining: result.remaining,
            resetSeconds: result.resetSeconds,
          };
        }
      }
    }

    return {
      ok: true,
      scope: 'ip',
      window: 'burst',
      limit: reported?.limit ?? 0,
      remaining: reported?.remaining ?? 0,
      resetSeconds: reported?.resetSeconds ?? 0,
      retryAfter: 0,
    };
  }

  take.reset = () => {
    for (const check of checks) check.counter.reset();
  };

  return take;
}

function waitPhrase(retryAfter) {
  const seconds = Number(retryAfter);
  if (!Number.isFinite(seconds) || seconds <= 0) return 'a moment';
  if (seconds < 60) {
    const rounded = Math.max(1, Math.ceil(seconds));
    return rounded === 1 ? 'a second' : `about ${rounded} seconds`;
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`;
}

export function rateLimitMessage({ retryAfter, scope = 'ip' } = {}) {
  const wait = waitPhrase(retryAfter);
  if (scope === 'global') {
    return `ChatProb is handling a lot of requests right now. Wait ${wait} and try again.`;
  }
  return `You have sent a lot of requests in a short stretch. Wait ${wait} and try again.`;
}

function parseRetryAfterHeader(value) {
  if (value == null) return 0;
  const trimmed = String(value).trim();
  if (!trimmed) return 0;
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds > 0) return Math.ceil(asSeconds);
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const delta = Math.ceil((asDate - Date.now()) / 1000);
    return delta > 0 ? delta : 0;
  }
  return 0;
}

// Browser helper: turns any failed fetch Response into a calm plain-English
// error string, including non-JSON HTTP 429 responses returned by Vercel's edge
// firewall before the route handler ever runs.
export async function readApiError(response, fallback) {
  const data = await response.json().catch(() => ({}));
  const serverMessage = typeof data?.error === 'string' && data.error.trim()
    ? plainRunError(data.error.trim())
    : '';
  if (serverMessage) return serverMessage;
  if (response?.status === 429) {
    const retryAfter = parseRetryAfterHeader(response.headers?.get?.('retry-after'));
    return rateLimitMessage({ retryAfter });
  }
  return fallback;
}

const sharedLimiters = new Map();

function limiterFor(routeKey) {
  let limiter = sharedLimiters.get(routeKey);
  if (!limiter) {
    const policy = routeKey === 'evals-calls' ? EVALS_CALL_POLICY : RATE_LIMITS[routeKey];
    if (!policy) throw new Error(`Unknown rate limit policy: ${routeKey}`);
    limiter = createRouteLimiter(policy);
    sharedLimiters.set(routeKey, limiter);
  }
  return limiter;
}

export function resetAllRateLimiters() {
  for (const limiter of sharedLimiters.values()) limiter.reset();
}

// Enforce rate limits on a Next.js Pages API route. Writes standard rate-limit
// headers on every call; when limited, responds with HTTP 429 + Retry-After and
// returns false so the caller can return immediately.
export function enforceRateLimit(req, res, routeKey, { units = 1 } = {}) {
  const result = limiterFor(routeKey)(clientIp(req), units);
  if (result.limit > 0) {
    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(result.resetSeconds));
  }
  if (result.ok) return true;

  res.setHeader('Retry-After', String(result.retryAfter));
  res.setHeader('Cache-Control', 'no-store');
  res.status(429).json({
    error: rateLimitMessage(result),
    code: result.scope === 'global' ? 'busy' : 'rate_limited',
    retryAfter: result.retryAfter,
  });
  return false;
}

// Build the matching Vercel Pro WAF custom rate-limiting rules directly from
// RATE_LIMITS so edge rules and server constants stay in one place.
// Pass `{ action: 'log' }` to observe real traffic in Vercel Firewall before
// enforcing HTTP 429 blocks.
export function buildVercelFirewallRules({ action = 'rate_limit' } = {}) {
  const rateLimitAction = action === 'log' ? 'log' : 'rate_limit';
  const rules = [];

  const makeRule = ({ id, name, description, conditions, limit, windowSec }) => ({
    id,
    name,
    description,
    active: true,
    conditionGroup: [{ conditions }],
    action: {
      mitigate: {
        action: 'rate_limit',
        rateLimit: {
          algo: 'fixed_window',
          window: windowSec,
          limit,
          keys: ['ip'],
          action: rateLimitAction,
        },
        actionDuration: null,
        redirect: null,
      },
    },
  });

  for (const policy of Object.values(RATE_LIMITS)) {
    const conditions = [
      policy.path
        ? { type: 'path', op: 'eq', value: policy.path }
        : { type: 'path', op: 'pre', value: policy.pathPrefix },
    ];
    if (policy.method) {
      conditions.push({ type: 'method', op: 'eq', value: policy.method });
    }

    if (policy.burst) {
      rules.push(makeRule({
        id: `chatprob_${policy.id}_burst`,
        name: `ChatProb ${policy.label} burst`,
        description: `Allow ${policy.burst.limit} requests per ${policy.burst.windowSec}s per IP on ${policy.path || policy.pathPrefix}`,
        conditions,
        limit: policy.burst.limit,
        windowSec: policy.burst.windowSec,
      }));
    }

    if (policy.sustained) {
      rules.push(makeRule({
        id: `chatprob_${policy.id}_sustained`,
        name: `ChatProb ${policy.label} sustained`,
        description: `Allow ${policy.sustained.limit} requests per ${policy.sustained.windowSec}s per IP on ${policy.path || policy.pathPrefix}`,
        conditions,
        limit: policy.sustained.limit,
        windowSec: policy.sustained.windowSec,
      }));
    }
  }

  rules.push(makeRule({
    id: 'chatprob_api_backstop',
    name: 'ChatProb API burst backstop',
    description: `Allow ${EDGE_API_BACKSTOP.burst.limit} requests per ${EDGE_API_BACKSTOP.burst.windowSec}s per IP across all /api/ routes`,
    conditions: [{ type: 'path', op: 'pre', value: EDGE_API_BACKSTOP.pathPrefix }],
    limit: EDGE_API_BACKSTOP.burst.limit,
    windowSec: EDGE_API_BACKSTOP.burst.windowSec,
  }));

  return rules;
}
