// Server-side tools for the Agent tab.
// Every schema shown to the model and every implementation executed by our
// server lives here — single source of truth, zero client-supplied tools,
// and a safe recursive-descent arithmetic evaluator (never eval/Function).

import { AGENT_ACCOUNTS, AGENT_ORDERS, AGENT_RMA_LOG, AGENT_POLICIES, findAgentOrder } from './agentData.js';
import { getWeather } from './weather.js';
import { placeMismatch } from './place.js';

export const AGENT_TOOL_DOCS = [
  {
    name: 'lookup_account',
    summary: 'Find a customer account, plan, recent order IDs, and recent billing events by name, email, or account ID.',
    params: 'query (string)',
    kind: 'read',
  },
  {
    name: 'lookup_order',
    summary: 'Inspect one order by order ID: delivery dates, status, carrier, items, quantities, and unit prices.',
    params: 'order_id (string)',
    kind: 'read',
  },
  {
    name: 'check_rma_log',
    summary: 'Check plant return history for a part ID: 30-day return count, known defect batches, stock, and remake lead days.',
    params: 'part_id (string)',
    kind: 'read',
  },
  {
    name: 'lookup_policy',
    summary: 'Read the exact company rule for refund, replacement, duplicate_charge, or shipping_delay.',
    params: 'topic (enum)',
    kind: 'read',
  },
  {
    name: 'calculate',
    summary: 'Work out an arithmetic expression (+, -, *, /, parentheses) so totals never rely on the model’s own math.',
    params: 'expression (string)',
    kind: 'compute',
  },
  {
    name: 'get_weather',
    summary: 'Fetch live weather for a city using the server weather integration (or report honestly if no weather key is configured).',
    params: 'location (string)',
    kind: 'live',
  },
];

export const AGENT_TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'lookup_account',
      description:
        'Look up a customer account by name, email address, or account ID (for example "Maya Chen", "Devon Ortiz", "Beacon Plant Ops", or "ACCT-1042"). Returns plan, tenure, recent order IDs, and recent billing events.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Customer name, email address, or account ID.',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookup_order',
      description:
        'Look up one hardware order by order ID (for example "ORD-7712" or "ORD-7801"). Returns dates, shipping status, carrier, items with part IDs, quantities, and unit prices.',
      parameters: {
        type: 'object',
        properties: {
          order_id: {
            type: 'string',
            description: 'Exact order identifier such as ORD-7712.',
          },
        },
        required: ['order_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_rma_log',
      description:
        'Check plant return and defect records for a specific part ID (for example "PART-CLIP-4" or "PART-SEAL-9"). Returns 30-day return count, defect batch info, stock availability, and remake lead time.',
      parameters: {
        type: 'object',
        properties: {
          part_id: {
            type: 'string',
            description: 'Part identifier such as PART-CLIP-4.',
          },
        },
        required: ['part_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookup_policy',
      description:
        'Read the official company policy rules for a given topic. Valid topics: refund, replacement, duplicate_charge, shipping_delay.',
      parameters: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            enum: ['refund', 'replacement', 'duplicate_charge', 'shipping_delay'],
            description: 'Policy topic to retrieve.',
          },
        },
        required: ['topic'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description:
        'Compute an exact arithmetic expression using +, -, *, /, and parentheses. Use this for order totals, refund amounts, tax sums, or comparisons instead of estimating in text.',
      parameters: {
        type: 'object',
        properties: {
          expression: {
            type: 'string',
            description: 'Arithmetic expression such as "(12 * 22) + (6 * 20)" or "49.00 + 4.04".',
          },
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description:
        'Get the current live weather conditions for one real city (for example "Denver"). Only pass a city name that appears in the task or in an earlier tool result, never a company name, a customer name, or a guess. If you do not know the city yet, look it up first and call this tool in a later step.',
      parameters: {
        type: 'object',
        properties: {
          location: {
            type: 'string',
            description: 'A real city name, or city and region, such as "Denver" or "Denver, Colorado".',
          },
        },
        required: ['location'],
      },
    },
  },
];

// Safe arithmetic parser: supports numbers, +, -, *, /, unary +/-, and parentheses.
// Never uses eval or new Function.
export function evaluateExpression(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'expression must be a string' };
  }
  const source = raw.trim();
  if (!source || source.length > 200) {
    return { ok: false, error: 'expression must be between 1 and 200 characters' };
  }
  if (/[^0-9+\-*/().\s]/.test(source)) {
    return { ok: false, error: 'expression may contain only numbers, spaces, parentheses, and + - * /' };
  }

  let index = 0;
  const peek = () => {
    while (index < source.length && /\s/.test(source[index])) index += 1;
    return source[index] ?? null;
  };

  const parseNumber = () => {
    peek();
    const start = index;
    let sawDot = false;
    while (index < source.length) {
      const ch = source[index];
      if (ch >= '0' && ch <= '9') {
        index += 1;
      } else if (ch === '.' && !sawDot) {
        sawDot = true;
        index += 1;
      } else {
        break;
      }
    }
    const slice = source.slice(start, index);
    if (!slice || slice === '.') {
      throw new Error('Expected a number');
    }
    const num = Number(slice);
    if (!Number.isFinite(num)) {
      throw new Error('Number out of range');
    }
    return num;
  };

  let parseAddSub;
  const parsePrimary = () => {
    const ch = peek();
    if (ch === '+') {
      index += 1;
      return parsePrimary();
    }
    if (ch === '-') {
      index += 1;
      return -parsePrimary();
    }
    if (ch === '(') {
      index += 1;
      const val = parseAddSub();
      if (peek() !== ')') throw new Error('Missing closing parenthesis');
      index += 1;
      return val;
    }
    return parseNumber();
  };

  const parseMulDiv = () => {
    let left = parsePrimary();
    for (;;) {
      const ch = peek();
      if (ch === '*') {
        index += 1;
        left *= parsePrimary();
      } else if (ch === '/') {
        index += 1;
        const right = parsePrimary();
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        break;
      }
    }
    return left;
  };

  parseAddSub = () => {
    let left = parseMulDiv();
    for (;;) {
      const ch = peek();
      if (ch === '+') {
        index += 1;
        left += parseMulDiv();
      } else if (ch === '-') {
        index += 1;
        left -= parseMulDiv();
      } else {
        break;
      }
    }
    return left;
  };

  try {
    const value = parseAddSub();
    if (peek() !== null) {
      return { ok: false, error: `Unexpected character "${source[index]}"` };
    }
    if (!Number.isFinite(value)) {
      return { ok: false, error: 'Result was not a finite number' };
    }
    const rounded = Math.round(value * 100) / 100;
    return { ok: true, expression: source, result: value, rounded };
  } catch (error) {
    return { ok: false, error: error.message || 'Invalid arithmetic expression' };
  }
}

export function parseToolArguments(raw) {
  if (raw == null || raw === '') return { ok: true, value: {} };
  if (typeof raw === 'object' && !Array.isArray(raw)) return { ok: true, value: raw };
  if (typeof raw !== 'string') return { ok: false, error: 'Tool arguments were not valid JSON.' };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Tool arguments must be a JSON object.' };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: 'Tool arguments could not be parsed as JSON.' };
  }
}

function cleanString(value, limit = 160) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > limit) return null;
  return trimmed;
}

export async function executeAgentTool(name, rawArgs, { weatherFn = getWeather, signal = null } = {}) {
  const startedAt = Date.now();
  const done = (ok, payload) => ({
    ok,
    durationMs: Date.now() - startedAt,
    result: payload,
  });

  const parsed = parseToolArguments(rawArgs);
  if (!parsed.ok) return done(false, { error: parsed.error });
  const args = parsed.value;

  if (name === 'lookup_account') {
    const query = cleanString(args.query);
    if (!query) return done(false, { error: 'query is required (name, email, or account ID).' });
    const needle = query.toLowerCase();
    const match = AGENT_ACCOUNTS.find((acct) => (
      acct.accountId.toLowerCase() === needle ||
      acct.email.toLowerCase() === needle ||
      (needle.length >= 3 && acct.name.toLowerCase().includes(needle)) ||
      needle.includes(acct.name.toLowerCase())
    ));
    if (!match) {
      return done(false, {
        error: `No account matched "${query}".`,
        knownAccountsHint: AGENT_ACCOUNTS.map((a) => `${a.name} (${a.accountId})`),
      });
    }
    return done(true, match);
  }

  if (name === 'lookup_order') {
    const orderId = cleanString(args.order_id, 64);
    if (!orderId) return done(false, { error: 'order_id is required (for example ORD-7712).' });
    const order = findAgentOrder(orderId.toUpperCase());
    if (!order) {
      return done(false, {
        error: `No order found for "${orderId}".`,
        knownOrdersHint: AGENT_ORDERS.map((o) => o.orderId),
      });
    }
    return done(true, order);
  }

  if (name === 'check_rma_log') {
    const partId = cleanString(args.part_id, 64);
    if (!partId) return done(false, { error: 'part_id is required (for example PART-CLIP-4).' });
    const needle = partId.toUpperCase();
    const record = Object.hasOwn(AGENT_RMA_LOG, needle) ? AGENT_RMA_LOG[needle] : null;
    if (!record) {
      return done(false, {
        error: `No returns log entry found for part "${partId}".`,
        knownPartsHint: Object.keys(AGENT_RMA_LOG),
      });
    }
    return done(true, record);
  }

  if (name === 'lookup_policy') {
    const topic = cleanString(args.topic, 64)?.toLowerCase();
    if (!topic || !Object.hasOwn(AGENT_POLICIES, topic)) {
      return done(false, {
        error: `Unknown policy topic "${args.topic ?? ''}".`,
        validTopics: Object.keys(AGENT_POLICIES),
      });
    }
    return done(true, AGENT_POLICIES[topic]);
  }

  if (name === 'calculate') {
    const evaluated = evaluateExpression(args.expression);
    if (!evaluated.ok) return done(false, { error: evaluated.error });
    return done(true, {
      expression: evaluated.expression,
      result: evaluated.result,
      rounded: evaluated.rounded,
    });
  }

  if (name === 'get_weather') {
    const location = cleanString(args.location, 120);
    if (!location) return done(false, { error: 'location is required.' });
    try {
      const weather = await weatherFn(location, { signal });
      // The weather service matches names loosely. The model is told which
      // place it asked for and, when a different one answered, that it did.
      const matched = placeMismatch(location, weather);
      return done(true, {
        requested_location: location,
        ...weather,
        ...(matched
          ? { match_warning: `You asked for "${location}". The weather service answered for ${matched}. If that is not the place you meant, this reading is for somewhere else: do not report it as the weather in "${location}".` }
          : {}),
        observed: 'Right now, at the time of this call. This reading says nothing about the weather on any earlier date.',
      });
    } catch (error) {
      const raw = String(error?.message || '');
      const isAuth = /Weather API returned (?:401|403)\b|API key (?:is invalid|has been disabled|not provided)/i.test(raw);
      return done(false, {
        error: isAuth
          ? 'The weather service rejected our server’s API key.'
          : (raw || 'Weather lookup failed.'),
      });
    }
  }

  return done(false, {
    error: `Unknown tool "${name || '(unnamed)'}". This server only provides: ${AGENT_TOOL_DOCS.map((t) => t.name).join(', ')}.`,
  });
}
