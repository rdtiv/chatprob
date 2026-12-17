import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  createPromptHandler,
  formatLogprobTokens,
  sanitizeOpenAIError,
} from '../pages/api/prompt.js';

function createMockRes() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.chunks = [];
  res.jsonBody = null;
  res.writableEnded = false;
  res.destroyed = false;
  res.setHeader = (k, v) => {
    res.headers[k.toLowerCase()] = v;
  };
  res.flushHeaders = () => {};
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.jsonBody = body;
    res.writableEnded = true;
    return res;
  };
  res.write = (chunk) => {
    res.chunks.push(String(chunk));
    return true;
  };
  res.end = () => {
    res.writableEnded = true;
    return res;
  };
  return res;
}

function parseNdjson(res) {
  return res.chunks
    .join('')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function* fakeStream(chunks) {
  for (const chunk of chunks) {
    yield chunk;
  }
}

const silentLogger = { error() {} };
const allowRateLimit = () => true;

test('pages/api/prompt handler returns 503 without throwing when OPENAI_API_KEY is unset', async () => {
  const handler = createPromptHandler({ env: {}, rateLimit: allowRateLimit, logger: silentLogger });
  const req = { method: 'POST', body: { userPrompt: 'The best pizza topping is' } };
  const res = createMockRes();
  await handler(req, res);
  assert.equal(res.statusCode, 503);
  assert.match(res.jsonBody.error, /OPENAI_API_KEY/);
});

test('pages/api/prompt rejects non-POST methods and invalid request bodies', async () => {
  const handler = createPromptHandler({
    env: { OPENAI_API_KEY: 'test-key' },
    rateLimit: allowRateLimit,
    logger: silentLogger,
    createClient: () => {
      throw new Error('should not be called');
    },
  });

  const getRes = createMockRes();
  await handler({ method: 'GET', body: {} }, getRes);
  assert.equal(getRes.statusCode, 405);
  assert.equal(getRes.headers.allow, 'POST');

  const badRes = createMockRes();
  await handler({ method: 'POST', body: { userPrompt: '   ' } }, badRes);
  assert.equal(badRes.statusCode, 400);
});

test('sanitizeOpenAIError never echoes upstream credentials, org ids, or raw provider messages', () => {
  const rawSecret = new Error('401 Incorrect API key provided: sk-proj-SECRET12345 for org-abc999');
  rawSecret.status = 401;
  const authMsg = sanitizeOpenAIError(rawSecret);
  assert.equal(authMsg.includes('sk-proj'), false);
  assert.equal(authMsg.includes('org-abc999'), false);
  assert.match(authMsg, /API key was rejected/i);

  const rateErr = new Error('Rate limit exceeded for org-abc999');
  rateErr.status = 429;
  assert.match(sanitizeOpenAIError(rateErr), /rate-limiting/i);

  const timeoutErr = new Error('Request timed out');
  timeoutErr.name = 'APIConnectionTimeoutError';
  assert.match(sanitizeOpenAIError(timeoutErr), /timed out/i);

  const serverErr = new Error('Internal gateway fault at https://internal.corp/v1');
  serverErr.status = 502;
  const msg502 = sanitizeOpenAIError(serverErr);
  assert.equal(msg502.includes('internal.corp'), false);
  assert.match(msg502, /Error communicating with OpenAI/i);
});

test('formatLogprobTokens merges the sampled token into top_logprobs when outside top-5', () => {
  const tokens = formatLogprobTokens([
    {
      token: 'anchovies',
      logprob: -4.2,
      top_logprobs: [
        { token: 'pepperoni', logprob: -0.7 },
        { token: 'cheese', logprob: -1.1 },
      ],
    },
  ]);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].token, 'anchovies');
  assert.equal(tokens[0].top_logprobs.pepperoni, -0.7);
  assert.equal(tokens[0].top_logprobs.anchovies, -4.2);
});

test('createPromptHandler streams exact meta requests, forwards baseURL, and isolates lane errors', async () => {
  const receivedClientOpts = [];
  const receivedBodies = [];
  const logged = [];

  const handler = createPromptHandler({
    env: {
      OPENAI_API_KEY: 'test-key',
      OPENAI_BASE_URL: 'https://proxy.example/v1',
    },
    rateLimit: allowRateLimit,
    logger: { error: (...args) => logged.push(args) },
    createClient: (opts) => {
      receivedClientOpts.push(opts);
      return {
        chat: {
          completions: {
            create: async (body) => {
              receivedBodies.push(body);
              const isRight = body.messages.some((m) => m.role === 'system');
              if (isRight) {
                const err = new Error('Upstream failure sk-live-secret-token');
                err.status = 502;
                throw err;
              }
              return fakeStream([
                {
                  choices: [
                    {
                      index: 0,
                      delta: { content: 'Pepperoni' },
                      logprobs: {
                        content: [
                          {
                            token: 'Pepperoni',
                            logprob: -0.5,
                            top_logprobs: [{ token: 'Pepperoni', logprob: -0.5 }],
                          },
                        ],
                      },
                    },
                  ],
                },
                {
                  choices: [],
                  usage: { prompt_tokens: 15, completion_tokens: 8 },
                },
              ]);
            },
          },
        },
      };
    },
  });

  const req = {
    method: 'POST',
    body: {
      userPrompt: 'The best pizza topping is',
      leftSystem: '',
      rightSystem: 'Speak like Gordon Ramsay.',
      temperature: 1.0,
    },
  };
  const res = createMockRes();
  await handler(req, res);

  assert.equal(receivedClientOpts.length, 1);
  assert.equal(receivedClientOpts[0].baseURL, 'https://proxy.example/v1');

  const events = parseNdjson(res);
  const meta = events.find((e) => e.type === 'meta');
  assert.ok(meta);
  assert.deepEqual(receivedBodies[0], meta.requests.left);
  assert.deepEqual(receivedBodies[1], meta.requests.right);
  assert.equal(meta.requests.left.stream, true);
  assert.deepEqual(meta.requests.left.stream_options, { include_usage: true });

  const leftDone = events.find((e) => e.type === 'lane_done' && e.lane === 'left');
  assert.ok(leftDone);
  assert.equal(leftDone.error, undefined);
  assert.equal(leftDone.usage.prompt_tokens, 15);

  const rightDone = events.find((e) => e.type === 'lane_done' && e.lane === 'right');
  assert.ok(rightDone);
  assert.ok(rightDone.error);
  assert.equal(rightDone.error.includes('sk-live'), false);
  assert.match(rightDone.error, /Error communicating with OpenAI/i);
  assert.equal(logged.length, 1);

  assert.ok(events.some((e) => e.type === 'done'));
});

test('createPromptHandler aborts upstream requests when client disconnects', async () => {
  const capturedSignals = [];

  const handler = createPromptHandler({
    env: { OPENAI_API_KEY: 'test-key' },
    rateLimit: allowRateLimit,
    logger: silentLogger,
    createClient: () => ({
      chat: {
        completions: {
          create: async (_body, { signal }) => {
            capturedSignals.push(signal);
            return new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                const err = new Error('aborted');
                err.name = 'AbortError';
                reject(err);
              });
            });
          },
        },
      },
    }),
  });

  const req = {
    method: 'POST',
    body: { userPrompt: 'Hello', leftSystem: '', rightSystem: 'Be concise.' },
  };
  const res = createMockRes();

  const runPromise = handler(req, res);
  await new Promise((r) => setTimeout(r, 15));
  res.emit('close');
  await runPromise;

  assert.equal(capturedSignals.length, 2);
  assert.equal(capturedSignals.every((s) => s.aborted), true);
  assert.equal(res.writableEnded, true);
});
